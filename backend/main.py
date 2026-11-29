"""
FastAPI application entry point.

Endpoints
---------
- GET  /health                   → Liveness probe
- POST /setup/hubspot-properties → Idempotently create custom Deal fields
- GET  /api/logs                 → Paginated integration log viewer
- POST /api/sync/forward         → Trigger forward sync (Closed Won → Zoho)
- POST /api/sync/reverse         → Trigger reverse sync (Payments → HubSpot)
- GET  /api/sync/status          → Current sync state for all deals
- GET  /api/deals/{deal_id}      → Single deal sync state + invoices
"""

import logging
import os
from pathlib import Path as FilePath
from typing import Optional

from fastapi import FastAPI, Depends, Query, Path, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.auth import authenticate_user, create_access_token, require_auth
from backend.database import create_all_tables, get_db, SessionLocal
from backend.models import IntegrationLog, DealSyncState, InvoiceCache
from backend.clients.hubspot import HubSpotClient
from backend.clients.zoho import ZohoBooksClient
from backend.sync.forward_sync import run_forward_sync
from backend.sync.reverse_sync import run_reverse_sync
from backend.sync.scheduler import start_scheduler, stop_scheduler
from backend.seed_data import seed_database

# ── Logging ───────────────────────────────────────────────────

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s │ %(name)-28s │ %(levelname)-5s │ %(message)s",
)
logger = logging.getLogger(__name__)

# ── App ───────────────────────────────────────────────────────

app = FastAPI(
    title="Complyance CRM ↔ Zoho Books Integration",
    version="0.2.0",
    description="HubSpot CRM → FastAPI Middleware → Zoho Books (UAE · AED · 5% VAT)",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # tighten in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Singleton clients ────────────────────────────────────────

hubspot_client: Optional[HubSpotClient] = None
zoho_client: Optional[ZohoBooksClient] = None


@app.on_event("startup")
def on_startup():
    global hubspot_client, zoho_client
    logger.info("Creating database tables…")
    create_all_tables()

    # Auto-seed if database is empty (useful for ephemeral Render free tier)
    db = SessionLocal()
    try:
        if db.query(DealSyncState).count() == 0:
            logger.info("Database is empty — seeding 20 realistic deals…")
            db.close()
            seed_database()
        else:
            db.close()
    except Exception as e:
        logger.warning("Auto-seed check skipped: %s", e)

    logger.info("Initializing API clients…")
    hubspot_client = HubSpotClient()
    zoho_client = ZohoBooksClient()
    logger.info("Starting background scheduler…")
    start_scheduler(hubspot_client, zoho_client)
    logger.info("✅ Application started.")


@app.on_event("shutdown")
def on_shutdown():
    stop_scheduler()
    if hubspot_client:
        hubspot_client.close()
    if zoho_client:
        zoho_client.close()
    logger.info("Application shut down.")


# ── Health ────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok"}


# ── Auth ──────────────────────────────────────────────────────

class LoginRequest(BaseModel):
    email: str
    password: str


@app.post("/api/auth/login")
def login(body: LoginRequest):
    """Authenticate reviewer/admin and return a signed Bearer session token."""
    if not authenticate_user(body.email, body.password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    token = create_access_token(body.email.strip().lower())
    return {"access_token": token, "token_type": "bearer", "email": body.email.strip().lower()}


@app.get("/api/auth/me")
def get_me(user_email: str = Depends(require_auth)):
    """Verify current session token."""
    return {"email": user_email}


# ── Setup ─────────────────────────────────────────────────────

@app.post("/setup/hubspot-properties")
def setup_hubspot_properties(_user: str = Depends(require_auth)):
    """Idempotently create the 10 custom HubSpot Deal fields."""
    results = hubspot_client.ensure_custom_properties()  # type: ignore
    return {"properties": results}


# ── Sync Triggers ─────────────────────────────────────────────

@app.post("/api/sync/forward")
def trigger_forward_sync(_user: str = Depends(require_auth)):
    """
    Manually trigger a forward sync cycle:
    discover Closed Won deals → match customer → create SO → create invoices.
    """
    result = run_forward_sync(hubspot_client, zoho_client)  # type: ignore
    return result


@app.post("/api/sync/reverse")
def trigger_reverse_sync(_user: str = Depends(require_auth)):
    """
    Manually trigger a reverse sync cycle:
    refresh invoice payments from Zoho → update HubSpot collection fields.
    """
    result = run_reverse_sync(hubspot_client, zoho_client)  # type: ignore
    return result


# ── Sync Status ───────────────────────────────────────────────

@app.get("/api/sync/status")
def sync_status(
    _user: str = Depends(require_auth),
    db: Session = Depends(get_db),
    status: Optional[str] = Query(None, description="Filter by sync status"),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    """Overview of all deal sync states."""
    query = db.query(DealSyncState)
    if status:
        query = query.filter(DealSyncState.status == status)
    total = query.count()
    deals = (
        query
        .order_by(DealSyncState.updated_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "deals": [
            {
                "id": d.id,
                "hubspot_deal_id": d.hubspot_deal_id,
                "deal_name": d.deal_name,
                "amount": d.amount,
                "currency": d.currency,
                "status": d.status.value if d.status else None,
                "zoho_contact_id": d.zoho_contact_id,
                "zoho_salesorder_id": d.zoho_salesorder_id,
                "error_message": d.error_message,
                "retry_count": d.retry_count,
                "created_at": d.created_at.isoformat() if d.created_at else None,
                "updated_at": d.updated_at.isoformat() if d.updated_at else None,
            }
            for d in deals
        ],
    }


@app.get("/api/deals/{deal_id}")
def get_deal_detail(
    deal_id: str = Path(description="HubSpot deal ID"),
    _user: str = Depends(require_auth),
    db: Session = Depends(get_db),
):
    """Detailed sync state + invoices for a single deal."""
    state = db.query(DealSyncState).filter_by(hubspot_deal_id=deal_id).first()
    if not state:
        return {"error": "Deal not found", "deal_id": deal_id}

    invoices = db.query(InvoiceCache).filter_by(hubspot_deal_id=deal_id).all()

    return {
        "deal": {
            "hubspot_deal_id": state.hubspot_deal_id,
            "deal_name": state.deal_name,
            "amount": state.amount,
            "currency": state.currency,
            "status": state.status.value if state.status else None,
            "zoho_contact_id": state.zoho_contact_id,
            "zoho_salesorder_id": state.zoho_salesorder_id,
            "error_message": state.error_message,
            "retry_count": state.retry_count,
            "created_at": state.created_at.isoformat() if state.created_at else None,
            "updated_at": state.updated_at.isoformat() if state.updated_at else None,
        },
        "invoices": [
            {
                "zoho_invoice_id": inv.zoho_invoice_id,
                "milestone_label": inv.milestone_label,
                "milestone_pct": inv.milestone_pct,
                "invoice_number": inv.invoice_number,
                "total": inv.total,
                "balance_due": inv.balance_due,
                "status": inv.status,
                "due_date": inv.due_date,
                "paid_at": inv.paid_at.isoformat() if inv.paid_at else None,
            }
            for inv in invoices
        ],
    }


# ── Logs ──────────────────────────────────────────────────────

@app.get("/api/logs")
def get_logs(
    _user: str = Depends(require_auth),
    db: Session = Depends(get_db),
    service: Optional[str] = Query(None, description="Filter by service: 'zoho' or 'hubspot'"),
    deal_id: Optional[str] = Query(None, description="Filter by HubSpot deal ID"),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    """Paginated integration log viewer."""
    query = db.query(IntegrationLog)
    if service:
        query = query.filter(IntegrationLog.service == service)
    if deal_id:
        query = query.filter(IntegrationLog.deal_id == deal_id)
    total = query.count()
    logs = (
        query
        .order_by(IntegrationLog.timestamp.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "logs": [
            {
                "id": log.id,
                "timestamp": log.timestamp.isoformat() if log.timestamp else None,
                "service": log.service,
                "direction": log.direction.value if log.direction else None,
                "method": log.method,
                "url": log.url,
                "response_status": log.response_status,
                "duration_ms": log.duration_ms,
                "deal_id": log.deal_id,
                "error": log.error,
            }
            for log in logs
        ],
    }


# ── Static Frontend (Single-Service Render Deployment) ────────

FRONTEND_DIST = FilePath(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        """Serve compiled React SPA without shadowing API or docs routes."""
        if full_path.startswith(("api/", "setup/", "health", "docs", "redoc", "openapi.json")):
            raise HTTPException(status_code=404, detail="Not found")
        target = FRONTEND_DIST / full_path
        if full_path and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIST / "index.html"))

