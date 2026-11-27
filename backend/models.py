"""
SQLAlchemy ORM models for the integration middleware.

Tables
------
- oauth_tokens        — Cached Zoho OAuth access tokens
- deal_sync_states    — Per-deal sync lifecycle tracking
- customer_mappings   — HubSpot contact/company ↔ Zoho Books contact
- invoices_cache      — Local mirror of Zoho milestone invoices
- idempotency_keys    — Dedup guard for every mutating API call
- integration_logs    — Full audit trail of every API request
- job_queue           — Persistent queue for APScheduler tasks
"""

from datetime import datetime, timezone
from sqlalchemy import (
    Column, Integer, String, Text, Float, Boolean, DateTime,
    Enum as SAEnum, UniqueConstraint, Index,
)
from backend.database import Base
import enum


# ───────────────────────── Enums ─────────────────────────

class SyncStatus(str, enum.Enum):
    PENDING = "PENDING"
    CUSTOMER_MATCHED = "CUSTOMER_MATCHED"
    SO_CREATED = "SO_CREATED"
    DEPOSIT_INVOICED = "DEPOSIT_INVOICED"
    PROGRESS_INVOICED = "PROGRESS_INVOICED"
    FINAL_INVOICED = "FINAL_INVOICED"
    FULLY_COLLECTED = "FULLY_COLLECTED"
    ERROR = "ERROR"


class LogDirection(str, enum.Enum):
    OUTBOUND = "OUTBOUND"
    INBOUND = "INBOUND"


class JobStatus(str, enum.Enum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


# ──────────────────── Helper ────────────────────────

def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ─────────────────── 1. oauth_tokens ─────────────────────

class OAuthToken(Base):
    __tablename__ = "oauth_tokens"

    id = Column(Integer, primary_key=True, autoincrement=True)
    service = Column(String(32), nullable=False, default="zoho_books")
    access_token = Column(Text, nullable=False)
    token_type = Column(String(32), default="Bearer")
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=_utcnow)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow)


# ─────────────────── 2. deal_sync_states ────────────────────

class DealSyncState(Base):
    __tablename__ = "deal_sync_states"

    id = Column(Integer, primary_key=True, autoincrement=True)
    hubspot_deal_id = Column(String(64), unique=True, nullable=False, index=True)
    deal_name = Column(String(255))
    amount = Column(Float)
    currency = Column(String(8), default="AED")
    status = Column(SAEnum(SyncStatus), default=SyncStatus.PENDING, nullable=False)
    zoho_contact_id = Column(String(64))
    zoho_salesorder_id = Column(String(64))
    error_message = Column(Text)
    retry_count = Column(Integer, default=0)
    created_at = Column(DateTime, default=_utcnow)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow)


# ─────────────────── 3. customer_mappings ───────────────────

class CustomerMapping(Base):
    __tablename__ = "customer_mappings"

    id = Column(Integer, primary_key=True, autoincrement=True)
    hubspot_contact_id = Column(String(64), index=True)
    hubspot_company_id = Column(String(64), index=True)
    zoho_contact_id = Column(String(64), nullable=False, index=True)
    contact_name = Column(String(255))
    email = Column(String(255))
    trn = Column(String(32))  # UAE Tax Registration Number
    created_at = Column(DateTime, default=_utcnow)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow)

    __table_args__ = (
        UniqueConstraint("hubspot_contact_id", "zoho_contact_id", name="uq_hs_zb_contact"),
    )


# ─────────────────── 4. invoices_cache ──────────────────────

class InvoiceCache(Base):
    __tablename__ = "invoices_cache"

    id = Column(Integer, primary_key=True, autoincrement=True)
    hubspot_deal_id = Column(String(64), nullable=False, index=True)
    zoho_invoice_id = Column(String(64), unique=True, nullable=False)
    zoho_salesorder_id = Column(String(64), nullable=False)
    milestone_label = Column(String(32))  # "DEPOSIT_50", "PROGRESS_30", "FINAL_20"
    milestone_pct = Column(Float)
    invoice_number = Column(String(64))
    total = Column(Float)
    balance_due = Column(Float)
    status = Column(String(32))  # draft, sent, paid, overdue, void
    due_date = Column(String(16))
    paid_at = Column(DateTime)
    created_at = Column(DateTime, default=_utcnow)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow)


# ─────────────────── 5. idempotency_keys ────────────────────

class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"

    id = Column(Integer, primary_key=True, autoincrement=True)
    key = Column(String(255), unique=True, nullable=False, index=True)
    service = Column(String(32), nullable=False)  # "zoho" | "hubspot"
    endpoint = Column(String(512))
    response_status = Column(Integer)
    response_body = Column(Text)
    created_at = Column(DateTime, default=_utcnow)


# ─────────────────── 6. integration_logs ────────────────────

class IntegrationLog(Base):
    __tablename__ = "integration_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    timestamp = Column(DateTime, default=_utcnow, index=True)
    service = Column(String(32), nullable=False)  # "zoho" | "hubspot"
    direction = Column(SAEnum(LogDirection), default=LogDirection.OUTBOUND)
    method = Column(String(8))  # GET, POST, PATCH, PUT, DELETE
    url = Column(Text)
    request_body = Column(Text)
    response_status = Column(Integer)
    response_body = Column(Text)
    duration_ms = Column(Float)
    deal_id = Column(String(64), index=True)
    error = Column(Text)

    __table_args__ = (
        Index("ix_logs_service_ts", "service", "timestamp"),
    )


# ─────────────────── 7. job_queue ───────────────────────────

class JobQueue(Base):
    __tablename__ = "job_queue"

    id = Column(Integer, primary_key=True, autoincrement=True)
    job_type = Column(String(64), nullable=False)  # e.g. "sync_deal", "reverse_sync"
    payload = Column(Text)  # JSON serialized
    status = Column(SAEnum(JobStatus), default=JobStatus.QUEUED, nullable=False)
    priority = Column(Integer, default=0)
    attempts = Column(Integer, default=0)
    max_attempts = Column(Integer, default=3)
    error_message = Column(Text)
    scheduled_at = Column(DateTime, default=_utcnow)
    started_at = Column(DateTime)
    completed_at = Column(DateTime)
    created_at = Column(DateTime, default=_utcnow)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow)
