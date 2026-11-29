"""
Lightweight HMAC-SHA256 signed session token authentication.
Zero external dependencies — uses Python's standard library.
"""

import base64
import hashlib
import hmac
import json
import os
import time
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "complyance@admin.com")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "admin123")
AUTH_SECRET = os.getenv("AUTH_SECRET", "complyance-zoho-crm-session-secret-2026")
TOKEN_TTL_SECONDS = 60 * 60 * 24  # 24 hours

_bearer = HTTPBearer(auto_error=False)


def create_access_token(email: str) -> str:
    """Create a signed, expiring session token."""
    payload = {
        "sub": email,
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii")
    sig = hmac.new(AUTH_SECRET.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_access_token(token: str) -> Optional[str]:
    """Verify signature and expiry; return email if valid, else None."""
    try:
        b64, sig = token.split(".", 1)
        expected = hmac.new(AUTH_SECRET.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        payload = json.loads(base64.urlsafe_b64decode(b64.encode("ascii")).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
        return payload.get("sub")
    except Exception:
        return None


def authenticate_user(email: str, password: str) -> bool:
    """Constant-time credential check."""
    email_ok = hmac.compare_digest(email.strip().lower(), ADMIN_EMAIL.lower())
    pass_ok = hmac.compare_digest(password, ADMIN_PASSWORD)
    return email_ok and pass_ok


def require_auth(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> str:
    """FastAPI dependency that enforces a valid Bearer session token."""
    if not creds or not creds.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    email = verify_access_token(creds.credentials)
    if not email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token",
        )
    return email
