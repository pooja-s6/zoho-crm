"""
FastAPI application entry point.

Endpoints
---------
- GET  /health                   → Liveness probe
- POST /setup/hubspot-properties → Idempotently create custom Deal fields
- GET  /api/logs                 → Paginated integration log viewer
"""

import logging
from typing import Optional

from fastapi import FastAPI, Depends, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from backend.database import create_all_tables, get_db
from backend.models import IntegrationLog
from backend.clients.hubspot import HubSpotClient
from backend.clients.zoho import ZohoBooksClient

# ── Logging ───────────────────────────────────────────────────

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s │ %(name)-28s │ %(levelname)-5s │ %(message)s",
)
logger = logging.getLogger(__name__)

# ── App ───────────────────────────────────────────────────────

app = FastAPI(
    title="Complyance CRM ↔ Zoho Books Integration",
    version="0.1.0",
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
    logger.info("Initializing API clients…")
    hubspot_client = HubSpotClient()
    zoho_client = ZohoBooksClient()
    logger.info("✅ Application started.")


@app.on_event("shutdown")
def on_shutdown():
    if hubspot_client:
        hubspot_client.close()
    if zoho_client:
        zoho_client.close()
    logger.info("Application shut down.")


# ── Health ────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok"}


# ── Setup ─────────────────────────────────────────────────────

@app.post("/setup/hubspot-properties")
def setup_hubspot_properties():
    """Idempotently create the 10 custom HubSpot Deal fields."""
    results = hubspot_client.ensure_custom_properties()  # type: ignore
    return {"properties": results}


# ── Logs ──────────────────────────────────────────────────────

@app.get("/api/logs")
def get_logs(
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
