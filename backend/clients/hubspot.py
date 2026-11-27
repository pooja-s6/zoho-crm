"""
Resilient HubSpot CRM API client.

Features
--------
- Authenticates via HUBSPOT_ACCESS_TOKEN (Private App token).
- Logs every HTTP call to `integration_logs` with deal_id context.
- `ensure_custom_properties()` idempotently creates the 10 custom Deal fields.
- `update_deal_if_changed()` only PATCHes when an owned value actually differs.
"""

import time
import json
import logging
from typing import Any, Optional

import httpx

from backend.config import settings
from backend.database import SessionLocal
from backend.models import IntegrationLog

logger = logging.getLogger(__name__)

BASE_URL = "https://api.hubapi.com"

# The 10 custom Deal properties this integration owns
CUSTOM_PROPERTIES: list[dict[str, Any]] = [
    {"name": "zb_so_id",             "label": "Zoho SO ID",              "type": "string",  "fieldType": "text",    "groupName": "dealinformation", "description": "Zoho Books Sales Order ID"},
    {"name": "zb_so_total",          "label": "Zoho SO Total",           "type": "number",  "fieldType": "number",  "groupName": "dealinformation", "description": "Total value of the Zoho Books Sales Order (AED)"},
    {"name": "zb_pct_invoiced",      "label": "% Invoiced",             "type": "number",  "fieldType": "number",  "groupName": "dealinformation", "description": "Percentage of SO total that has been invoiced"},
    {"name": "zb_pct_collected",     "label": "% Collected",            "type": "number",  "fieldType": "number",  "groupName": "dealinformation", "description": "Percentage of SO total that has been collected"},
    {"name": "zb_unpaid_amount",     "label": "Unpaid Amount",          "type": "number",  "fieldType": "number",  "groupName": "dealinformation", "description": "SO total minus sum of payments received (AED)"},
    {"name": "zb_uninvoiced_amount", "label": "Uninvoiced Amount",      "type": "number",  "fieldType": "number",  "groupName": "dealinformation", "description": "SO total minus sum of invoices raised (AED)"},
    {"name": "zb_next_due_date",     "label": "Next Due Date",          "type": "date",    "fieldType": "date",    "groupName": "dealinformation", "description": "Due date of the earliest unpaid invoice"},
    {"name": "zb_is_overdue",        "label": "Is Overdue",             "type": "enumeration", "fieldType": "booleancheckbox", "groupName": "dealinformation", "description": "True if any invoice is past due and unpaid",
     "options": [{"label": "Yes", "value": "true", "displayOrder": 0}, {"label": "No", "value": "false", "displayOrder": 1}]},
    {"name": "zb_sync_error",        "label": "Sync Error",             "type": "string",  "fieldType": "text",    "groupName": "dealinformation", "description": "Last sync error message (blank = healthy)"},
    {"name": "zb_milestone_stage",   "label": "Milestone Stage",        "type": "enumeration", "fieldType": "select", "groupName": "dealinformation", "description": "Current milestone billing stage",
     "options": [
         {"label": "Not Started",        "value": "NOT_STARTED",        "displayOrder": 0},
         {"label": "Deposit Invoiced",   "value": "DEPOSIT_INVOICED",   "displayOrder": 1},
         {"label": "Progress Invoiced",  "value": "PROGRESS_INVOICED",  "displayOrder": 2},
         {"label": "Final Invoiced",     "value": "FINAL_INVOICED",     "displayOrder": 3},
         {"label": "Fully Collected",    "value": "FULLY_COLLECTED",    "displayOrder": 4},
     ]},
]


class HubSpotClient:
    """
    Thread-safe HubSpot CRM v3 client with audit logging
    and smart property management.
    """

    def __init__(self):
        self._http = httpx.Client(
            base_url=BASE_URL,
            headers={
                "Authorization": f"Bearer {settings.HUBSPOT_ACCESS_TOKEN}",
                "Content-Type": "application/json",
            },
            timeout=30.0,
        )

    # ── Core request with logging ─────────────────────────────

    def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: Optional[dict] = None,
        params: Optional[dict] = None,
        deal_id: Optional[str] = None,
    ) -> httpx.Response:
        url = path if path.startswith("http") else f"{BASE_URL}{path}"
        start = time.monotonic()
        error_text = None

        try:
            resp = self._http.request(method, url, json=json_body, params=params)
            duration_ms = (time.monotonic() - start) * 1000

            self._log_call(
                method=method,
                url=url,
                request_body=json.dumps(json_body) if json_body else None,
                response_status=resp.status_code,
                response_body=resp.text[:4000],
                duration_ms=duration_ms,
                deal_id=deal_id,
            )
            return resp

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
            raise

    # ── Logging ───────────────────────────────────────────────

    @staticmethod
    def _log_call(
        method: str, url: str, request_body: Optional[str],
        response_status: int, response_body: str, duration_ms: float,
        deal_id: Optional[str] = None, error: Optional[str] = None,
    ):
        db = SessionLocal()
        try:
            db.add(IntegrationLog(
                service="hubspot",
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

    # ── Custom property management ────────────────────────────

    def ensure_custom_properties(self) -> dict[str, str]:
        """
        Idempotently create the 10 custom Deal properties.
        Returns a dict mapping property name → 'created' | 'exists' | 'error'.
        """
        results: dict[str, str] = {}

        for prop_def in CUSTOM_PROPERTIES:
            name = prop_def["name"]
            # Check if exists
            check = self._request("GET", f"/crm/v3/properties/deals/{name}")
            if check.status_code == 200:
                results[name] = "exists"
                logger.info("HubSpot property '%s' already exists.", name)
                continue

            # Create
            resp = self._request("POST", "/crm/v3/properties/deals", json_body=prop_def)
            if resp.status_code in (200, 201):
                results[name] = "created"
                logger.info("Created HubSpot property '%s'.", name)
            elif resp.status_code == 409:
                results[name] = "exists"
                logger.info("HubSpot property '%s' already exists (409).", name)
            else:
                results[name] = f"error ({resp.status_code})"
                logger.error("Failed to create '%s': %s", name, resp.text[:200])

        return results

    # ── Deal operations ───────────────────────────────────────

    def get_deal(self, deal_id: str, properties: list[str] | None = None) -> dict:
        """Fetch a single deal by ID with optional property projection."""
        params = {}
        if properties:
            params["properties"] = ",".join(properties)
        resp = self._request("GET", f"/crm/v3/objects/deals/{deal_id}", params=params, deal_id=deal_id)
        resp.raise_for_status()
        return resp.json()

    def search_deals(self, filter_groups: list[dict], properties: list[str] | None = None, limit: int = 100) -> list[dict]:
        """Search deals using HubSpot filter syntax."""
        body: dict[str, Any] = {
            "filterGroups": filter_groups,
            "limit": min(limit, 100),
        }
        if properties:
            body["properties"] = properties
        resp = self._request("POST", "/crm/v3/objects/deals/search", json_body=body)
        resp.raise_for_status()
        return resp.json().get("results", [])

    def update_deal_if_changed(
        self,
        deal_id: str,
        new_values: dict[str, Any],
    ) -> Optional[dict]:
        """
        PATCH a deal ONLY if at least one owned value actually changed.
        Returns the updated deal dict, or None if no patch was needed.
        """
        # Fetch current values for the properties we want to update
        current = self.get_deal(deal_id, properties=list(new_values.keys()))
        current_props = current.get("properties", {})

        # Diff — only include values that actually differ
        changes: dict[str, Any] = {}
        for key, new_val in new_values.items():
            current_val = current_props.get(key)
            # Normalize: HubSpot may return None vs. "" vs. "0"
            new_str = str(new_val) if new_val is not None else ""
            cur_str = str(current_val) if current_val is not None else ""
            if new_str != cur_str:
                changes[key] = new_val

        if not changes:
            logger.info("Deal %s: no changes detected, skipping PATCH.", deal_id)
            return None

        logger.info("Deal %s: PATCHing %d changed field(s): %s", deal_id, len(changes), list(changes.keys()))
        resp = self._request(
            "PATCH",
            f"/crm/v3/objects/deals/{deal_id}",
            json_body={"properties": changes},
            deal_id=deal_id,
        )
        resp.raise_for_status()
        return resp.json()

    # ── Contact / Company lookups ─────────────────────────────

    def get_deal_associations(self, deal_id: str, to_object_type: str = "contacts") -> list[str]:
        """Get IDs of objects associated with a deal."""
        resp = self._request(
            "GET",
            f"/crm/v3/objects/deals/{deal_id}/associations/{to_object_type}",
            deal_id=deal_id,
        )
        resp.raise_for_status()
        return [r["id"] for r in resp.json().get("results", [])]

    def get_contact(self, contact_id: str, properties: list[str] | None = None) -> dict:
        params = {}
        if properties:
            params["properties"] = ",".join(properties)
        resp = self._request("GET", f"/crm/v3/objects/contacts/{contact_id}", params=params)
        resp.raise_for_status()
        return resp.json()

    def get_company(self, company_id: str, properties: list[str] | None = None) -> dict:
        params = {}
        if properties:
            params["properties"] = ",".join(properties)
        resp = self._request("GET", f"/crm/v3/objects/companies/{company_id}", params=params)
        resp.raise_for_status()
        return resp.json()

    def close(self):
        self._http.close()
