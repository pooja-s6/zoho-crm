"""
Resilient Zoho Books API client.

Features
--------
- Auto-refreshes OAuth access tokens 5 minutes before expiry.
- Targets https://www.zohoapis.{REGION}/books/v3 with organization_id.
- Handles HTTP 429 rate limits with exponential back-off (3 retries).
- Distinguishes transient (429/5xx/timeout) vs. permanent (4xx) errors.
- Logs every API call to `integration_logs` with deal_id context.
"""

import time
import json
import logging
from datetime import datetime, timezone, timedelta
from typing import Any, Optional

import httpx

from backend.config import settings
from backend.database import SessionLocal
from backend.models import OAuthToken, IntegrationLog, IdempotencyKey

logger = logging.getLogger(__name__)

# ─────────────────────── Exceptions ───────────────────────────

class ZohoTransientError(Exception):
    """429, 5xx, or network timeout — safe to retry."""
    def __init__(self, status: int, body: str):
        self.status = status
        self.body = body
        super().__init__(f"Zoho transient error {status}: {body[:200]}")


class ZohoPermanentError(Exception):
    """4xx (not 429) — do NOT retry."""
    def __init__(self, status: int, body: str):
        self.status = status
        self.body = body
        super().__init__(f"Zoho permanent error {status}: {body[:200]}")


# ─────────────────────── Client ───────────────────────────────

class ZohoBooksClient:
    """
    Thread-safe, session-aware Zoho Books v3 client.
    Instantiate once at app startup; call methods per-request.
    """

    MAX_RETRIES = 3
    BACKOFF_BASE = 1.0  # seconds
    TOKEN_REFRESH_BUFFER = timedelta(minutes=5)

    def __init__(self):
        self._http = httpx.Client(timeout=30.0)
        self._base_url = settings.zoho_api_base
        self._org_id = settings.ZOHO_ORG_ID
        self._access_token: Optional[str] = None
        self._token_expires_at: Optional[datetime] = None

    # ── Token management ──────────────────────────────────────

    def _token_is_valid(self) -> bool:
        if not self._access_token or not self._token_expires_at:
            return False
        return datetime.now(timezone.utc) < (self._token_expires_at - self.TOKEN_REFRESH_BUFFER)

    def _refresh_token(self) -> str:
        """Exchange refresh token for a new access token and cache it."""
        logger.info("Refreshing Zoho OAuth access token…")
        resp = self._http.post(
            settings.zoho_accounts_url,
            data={
                "refresh_token": settings.ZOHO_REFRESH_TOKEN,
                "client_id": settings.ZOHO_CLIENT_ID,
                "client_secret": settings.ZOHO_CLIENT_SECRET,
                "grant_type": "refresh_token",
            },
        )
        resp.raise_for_status()
        data = resp.json()

        access_token = data["access_token"]
        expires_in = data.get("expires_in", 3600)
        expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)

        # Persist to DB
        db = SessionLocal()
        try:
            token_row = db.query(OAuthToken).filter_by(service="zoho_books").first()
            if token_row:
                token_row.access_token = access_token
                token_row.expires_at = expires_at
                token_row.updated_at = datetime.now(timezone.utc)
            else:
                token_row = OAuthToken(
                    service="zoho_books",
                    access_token=access_token,
                    expires_at=expires_at,
                )
                db.add(token_row)
            db.commit()
        finally:
            db.close()

        self._access_token = access_token
        self._token_expires_at = expires_at
        logger.info("Zoho token refreshed, expires at %s", expires_at.isoformat())
        return access_token

    def _get_access_token(self) -> str:
        """Return a valid access token, refreshing if needed."""
        if self._token_is_valid():
            return self._access_token  # type: ignore
        return self._refresh_token()

    # ── Core request with retry & logging ─────────────────────

    def _request(
        self,
        method: str,
        endpoint: str,
        *,
        params: Optional[dict] = None,
        json_body: Optional[dict] = None,
        deal_id: Optional[str] = None,
        idempotency_key: Optional[str] = None,
    ) -> dict:
        """
        Execute an authenticated Zoho Books API call with:
        - automatic token refresh
        - exponential back-off on 429 / 5xx / timeout
        - full audit logging to integration_logs
        - idempotency-key dedup for mutating calls
        """
        url = f"{self._base_url}/{endpoint.lstrip('/')}"
        base_params = {"organization_id": self._org_id}
        if params:
            base_params.update(params)

        # Check idempotency cache
        if idempotency_key:
            db = SessionLocal()
            try:
                existing = db.query(IdempotencyKey).filter_by(key=idempotency_key).first()
                if existing and existing.response_body:
                    logger.info("Idempotency hit for key=%s", idempotency_key)
                    return json.loads(existing.response_body)
            finally:
                db.close()

        last_error: Optional[Exception] = None
        for attempt in range(self.MAX_RETRIES + 1):
            token = self._get_access_token()
            headers = {"Authorization": f"Zoho-oauthtoken {token}"}

            start = time.monotonic()
            resp = None
            error_text = None
            try:
                resp = self._http.request(
                    method,
                    url,
                    headers=headers,
                    params=base_params,
                    json=json_body,
                )
                duration_ms = (time.monotonic() - start) * 1000

                # Log to DB
                self._log_call(
                    method=method,
                    url=url,
                    request_body=json.dumps(json_body) if json_body else None,
                    response_status=resp.status_code,
                    response_body=resp.text[:4000],
                    duration_ms=duration_ms,
                    deal_id=deal_id,
                )

                # Success
                if 200 <= resp.status_code < 300:
                    result = resp.json()
                    # Save idempotency record
                    if idempotency_key:
                        self._save_idempotency(
                            idempotency_key, "zoho", url,
                            resp.status_code, json.dumps(result),
                        )
                    return result

                # Rate-limited or server error — transient
                if resp.status_code == 429 or resp.status_code >= 500:
                    last_error = ZohoTransientError(resp.status_code, resp.text)
                    wait = self.BACKOFF_BASE * (2 ** attempt)
                    logger.warning(
                        "Zoho %s (attempt %d/%d), retrying in %.1fs…",
                        resp.status_code, attempt + 1, self.MAX_RETRIES + 1, wait,
                    )
                    time.sleep(wait)
                    continue

                # Permanent client error
                raise ZohoPermanentError(resp.status_code, resp.text)

            except httpx.TimeoutException as exc:
                duration_ms = (time.monotonic() - start) * 1000
                error_text = str(exc)
                self._log_call(
                    method=method, url=url,
                    request_body=json.dumps(json_body) if json_body else None,
                    response_status=0, response_body="",
                    duration_ms=duration_ms, deal_id=deal_id,
                    error=error_text,
                )
                last_error = ZohoTransientError(0, error_text)
                wait = self.BACKOFF_BASE * (2 ** attempt)
                logger.warning("Zoho timeout (attempt %d), retrying in %.1fs…", attempt + 1, wait)
                time.sleep(wait)
                continue

        # Exhausted retries
        raise last_error  # type: ignore

    # ── Logging helpers ───────────────────────────────────────

    @staticmethod
    def _log_call(
        method: str, url: str, request_body: Optional[str],
        response_status: int, response_body: str, duration_ms: float,
        deal_id: Optional[str] = None, error: Optional[str] = None,
    ):
        db = SessionLocal()
        try:
            db.add(IntegrationLog(
                service="zoho",
                direction="OUTBOUND",
                method=method,
                url=url,
                request_body=request_body,
                response_status=response_status,
                response_body=response_body[:4000],
                duration_ms=round(duration_ms, 2),
                deal_id=deal_id,
                error=error,
            ))
            db.commit()
        finally:
            db.close()

    @staticmethod
    def _save_idempotency(key: str, service: str, endpoint: str, status: int, body: str):
        db = SessionLocal()
        try:
            db.add(IdempotencyKey(
                key=key, service=service, endpoint=endpoint,
                response_status=status, response_body=body[:4000],
            ))
            db.commit()
        except Exception:
            db.rollback()  # duplicate key — fine
        finally:
            db.close()

    # ── Public API helpers ────────────────────────────────────

    def get(self, endpoint: str, *, params: dict | None = None, deal_id: str | None = None) -> dict:
        return self._request("GET", endpoint, params=params, deal_id=deal_id)

    def post(
        self, endpoint: str, body: dict, *,
        deal_id: str | None = None, idempotency_key: str | None = None,
    ) -> dict:
        return self._request(
            "POST", endpoint, json_body=body,
            deal_id=deal_id, idempotency_key=idempotency_key,
        )

    def put(self, endpoint: str, body: dict, *, deal_id: str | None = None) -> dict:
        return self._request("PUT", endpoint, json_body=body, deal_id=deal_id)

    def delete(self, endpoint: str, *, deal_id: str | None = None) -> dict:
        return self._request("DELETE", endpoint, deal_id=deal_id)

    # ── Convenience wrappers (Milestone 3+ will expand) ──────

    def search_contacts(self, email: str, *, deal_id: str | None = None) -> list[dict]:
        """Search Zoho Books contacts by email."""
        result = self.get("contacts", params={"email": email}, deal_id=deal_id)
        return result.get("contacts", [])

    def create_contact(self, payload: dict, *, deal_id: str | None = None, idempotency_key: str | None = None) -> dict:
        result = self.post("contacts", payload, deal_id=deal_id, idempotency_key=idempotency_key)
        return result.get("contact", result)

    def create_salesorder(self, payload: dict, *, deal_id: str | None = None, idempotency_key: str | None = None) -> dict:
        result = self.post("salesorders", payload, deal_id=deal_id, idempotency_key=idempotency_key)
        return result.get("salesorder", result)

    def create_invoice(self, payload: dict, *, deal_id: str | None = None, idempotency_key: str | None = None) -> dict:
        result = self.post("invoices", payload, deal_id=deal_id, idempotency_key=idempotency_key)
        return result.get("invoice", result)

    def get_invoice(self, invoice_id: str, *, deal_id: str | None = None) -> dict:
        result = self.get(f"invoices/{invoice_id}", deal_id=deal_id)
        return result.get("invoice", result)

    def close(self):
        self._http.close()
