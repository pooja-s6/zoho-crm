"""
Forward Sync Engine
===================
Polls HubSpot for deals in "Closed Won" stage and drives each through the
full lifecycle:

  1. PENDING          → match / create Zoho Books customer
  2. CUSTOMER_MATCHED → create Sales Order in Zoho Books
  3. SO_CREATED       → create 50 % Deposit Invoice
  4. DEPOSIT_INVOICED → create 30 % Progress Invoice
  5. PROGRESS_INVOICED→ create 20 % Final Invoice
  6. FINAL_INVOICED   → (reverse sync takes over)

Each transition is **idempotent** (guarded by `idempotency_keys`).
"""

import json
import logging
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend.models import (
    DealSyncState, CustomerMapping, InvoiceCache,
    SyncStatus, IntegrationLog,
)
from backend.clients.hubspot import HubSpotClient
from backend.clients.zoho import ZohoBooksClient, ZohoPermanentError, ZohoTransientError
from backend.sync.milestone_invoicing import create_milestone_invoices

logger = logging.getLogger(__name__)


# ─────────────── 1. Discover Closed-Won Deals ────────────────

def discover_closed_won_deals(hs: HubSpotClient) -> list[dict]:
    """
    Search HubSpot for deals in stage 'closedwon' that we haven't
    processed yet (no zb_so_id set).
    """
    filter_groups = [
        {
            "filters": [
                {
                    "propertyName": "dealstage",
                    "operator": "EQ",
                    "value": "closedwon",
                },
            ]
        }
    ]
    properties = [
        "dealname", "amount", "dealstage", "pipeline",
        "hubspot_owner_id", "closedate",
        "zb_so_id", "zb_milestone_stage",
    ]
    deals = hs.search_deals(filter_groups, properties=properties, limit=100)
    # Only return deals that haven't been synced yet
    return [d for d in deals if not d.get("properties", {}).get("zb_so_id")]


# ─────────────── 2. Ensure Deal Sync State Row ───────────────

def ensure_deal_sync_state(db: Session, deal: dict) -> DealSyncState:
    """Create or return the sync-state row for a HubSpot deal."""
    deal_id = deal["id"]
    props = deal.get("properties", {})

    state = db.query(DealSyncState).filter_by(hubspot_deal_id=deal_id).first()
    if state:
        return state

    state = DealSyncState(
        hubspot_deal_id=deal_id,
        deal_name=props.get("dealname", ""),
        amount=float(props.get("amount", 0) or 0),
        currency="AED",
        status=SyncStatus.PENDING,
    )
    db.add(state)
    db.commit()
    db.refresh(state)
    logger.info("Created sync state for deal %s (%s)", deal_id, state.deal_name)
    return state


# ─────────────── 3. Match or Create Zoho Contact ─────────────

def match_or_create_customer(
    db: Session,
    hs: HubSpotClient,
    zb: ZohoBooksClient,
    state: DealSyncState,
) -> str:
    """
    Look up the HubSpot contact/company for this deal, search Zoho Books
    by email, and create if not found.  Returns the Zoho contact_id.
    """
    deal_id = state.hubspot_deal_id

    # Already mapped?
    existing = db.query(CustomerMapping).filter(
        CustomerMapping.hubspot_contact_id.isnot(None),
    ).first()
    # More precise: check by deal's associated contact
    contact_ids = hs.get_deal_associations(deal_id, "contacts")
    company_ids = hs.get_deal_associations(deal_id, "companies")

    # Check existing mapping for any associated contact
    for cid in contact_ids:
        mapping = db.query(CustomerMapping).filter_by(hubspot_contact_id=cid).first()
        if mapping:
            logger.info("Deal %s: found existing mapping → Zoho %s", deal_id, mapping.zoho_contact_id)
            return mapping.zoho_contact_id

    # Fetch contact details from HubSpot
    hs_contact = None
    email = None
    contact_name = ""
    if contact_ids:
        hs_contact = hs.get_contact(
            contact_ids[0],
            properties=["email", "firstname", "lastname", "phone", "company"],
        )
        props = hs_contact.get("properties", {})
        email = props.get("email")
        firstname = props.get("firstname", "")
        lastname = props.get("lastname", "")
        contact_name = f"{firstname} {lastname}".strip() or email or "Unknown"

    # Fetch company details
    company_name = ""
    if company_ids:
        hs_company = hs.get_company(
            company_ids[0],
            properties=["name", "domain"],
        )
        company_name = hs_company.get("properties", {}).get("name", "")

    # Search Zoho Books by email
    zoho_contact_id = None
    if email:
        matches = zb.search_contacts(email, deal_id=deal_id)
        if matches:
            zoho_contact_id = matches[0].get("contact_id")
            logger.info("Deal %s: matched Zoho contact %s by email %s", deal_id, zoho_contact_id, email)

    # Create in Zoho Books if not found
    if not zoho_contact_id:
        display_name = company_name or contact_name
        payload = {
            "contact_name": display_name,
            "company_name": company_name or contact_name,
            "contact_type": "customer",
            "currency_id": "",  # will default to org currency (AED)
            "contact_persons": [],
        }
        if email:
            payload["email"] = email
            payload["contact_persons"] = [{
                "email": email,
                "first_name": contact_name.split()[0] if contact_name else "",
                "last_name": " ".join(contact_name.split()[1:]) if contact_name else "",
                "is_primary_contact": True,
            }]

        idem_key = f"create_contact_{deal_id}_{email or deal_id}"
        result = zb.create_contact(payload, deal_id=deal_id, idempotency_key=idem_key)
        zoho_contact_id = result.get("contact_id")
        logger.info("Deal %s: created Zoho contact %s (%s)", deal_id, zoho_contact_id, display_name)

    # Save mapping
    mapping = CustomerMapping(
        hubspot_contact_id=contact_ids[0] if contact_ids else None,
        hubspot_company_id=company_ids[0] if company_ids else None,
        zoho_contact_id=zoho_contact_id,
        contact_name=contact_name,
        email=email,
    )
    db.add(mapping)
    db.commit()

    return zoho_contact_id


# ─────────────── 4. Create Sales Order ────────────────────────

def create_sales_order(
    db: Session,
    hs: HubSpotClient,
    zb: ZohoBooksClient,
    state: DealSyncState,
    zoho_contact_id: str,
) -> str:
    """
    Create a Sales Order in Zoho Books for this deal.
    Returns the salesorder_id.
    """
    deal_id = state.hubspot_deal_id
    amount = state.amount or 0.0

    # Build a single line item representing the deal total
    # 5% UAE VAT applied
    line_items = [
        {
            "name": state.deal_name or f"Deal {deal_id}",
            "description": f"HubSpot Deal #{deal_id} — {state.deal_name}",
            "rate": round(amount, 2),
            "quantity": 1,
            "tax_percentage": 5.0,  # UAE VAT
        }
    ]

    payload = {
        "customer_id": zoho_contact_id,
        "salesorder_number": f"SO-HS-{deal_id}",
        "reference_number": f"HS-DEAL-{deal_id}",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "line_items": line_items,
        "notes": f"Auto-generated from HubSpot Deal #{deal_id}",
        "is_inclusive_tax": False,
    }

    idem_key = f"create_so_{deal_id}"
    result = zb.create_salesorder(payload, deal_id=deal_id, idempotency_key=idem_key)
    so_id = result.get("salesorder_id")
    so_total = result.get("total", amount)

    # Update sync state
    state.zoho_contact_id = zoho_contact_id
    state.zoho_salesorder_id = so_id
    state.status = SyncStatus.SO_CREATED
    state.updated_at = datetime.now(timezone.utc)
    db.commit()

    # Write back to HubSpot
    hs.update_deal_if_changed(deal_id, {
        "zb_so_id": str(so_id),
        "zb_so_total": str(round(so_total, 2)),
        "zb_milestone_stage": "NOT_STARTED",
        "zb_uninvoiced_amount": str(round(so_total, 2)),
        "zb_unpaid_amount": str(round(so_total, 2)),
        "zb_pct_invoiced": "0",
        "zb_pct_collected": "0",
    })

    logger.info("Deal %s: Sales Order %s created (total=%.2f AED)", deal_id, so_id, so_total)
    return so_id


# ─────────────── 5. Main Forward Sync Orchestrator ───────────

def run_forward_sync(hs: HubSpotClient, zb: ZohoBooksClient) -> dict:
    """
    Full forward sync cycle:
    1. Discover new Closed Won deals
    2. For each: match/create customer → create SO → create 3 milestone invoices

    Returns a summary dict.
    """
    summary = {
        "discovered": 0,
        "processed": 0,
        "errors": 0,
        "details": [],
    }

    # Discover new deals
    new_deals = discover_closed_won_deals(hs)
    summary["discovered"] = len(new_deals)
    logger.info("Forward sync: discovered %d new Closed Won deal(s)", len(new_deals))

    db = SessionLocal()
    try:
        for deal in new_deals:
            deal_id = deal["id"]
            deal_name = deal.get("properties", {}).get("dealname", "?")
            detail = {"deal_id": deal_id, "deal_name": deal_name, "status": "ok", "error": None}

            try:
                # Ensure sync state row
                state = ensure_deal_sync_state(db, deal)

                # Step 1: Customer match/create
                if state.status == SyncStatus.PENDING:
                    zoho_contact_id = match_or_create_customer(db, hs, zb, state)
                    state.zoho_contact_id = zoho_contact_id
                    state.status = SyncStatus.CUSTOMER_MATCHED
                    state.updated_at = datetime.now(timezone.utc)
                    db.commit()
                else:
                    zoho_contact_id = state.zoho_contact_id

                # Step 2: Sales Order
                if state.status == SyncStatus.CUSTOMER_MATCHED:
                    create_sales_order(db, hs, zb, state, zoho_contact_id)

                # Step 3: Milestone Invoices (50/30/20)
                if state.status in (
                    SyncStatus.SO_CREATED,
                    SyncStatus.DEPOSIT_INVOICED,
                    SyncStatus.PROGRESS_INVOICED,
                ):
                    create_milestone_invoices(db, hs, zb, state)

                summary["processed"] += 1
                detail["final_status"] = state.status.value

            except ZohoPermanentError as e:
                state.status = SyncStatus.ERROR
                state.error_message = str(e)[:500]
                state.retry_count += 1
                state.updated_at = datetime.now(timezone.utc)
                db.commit()
                detail["status"] = "permanent_error"
                detail["error"] = str(e)[:200]
                summary["errors"] += 1
                logger.error("Deal %s: permanent error — %s", deal_id, e)

            except (ZohoTransientError, Exception) as e:
                state.error_message = str(e)[:500]
                state.retry_count += 1
                state.updated_at = datetime.now(timezone.utc)
                db.commit()
                detail["status"] = "transient_error"
                detail["error"] = str(e)[:200]
                summary["errors"] += 1
                logger.error("Deal %s: transient error — %s", deal_id, e)

            summary["details"].append(detail)

        # Also process any deals stuck in intermediate states from previous runs
        stuck_deals = db.query(DealSyncState).filter(
            DealSyncState.status.in_([
                SyncStatus.PENDING,
                SyncStatus.CUSTOMER_MATCHED,
                SyncStatus.SO_CREATED,
                SyncStatus.DEPOSIT_INVOICED,
                SyncStatus.PROGRESS_INVOICED,
            ]),
            DealSyncState.retry_count < 5,
        ).all()

        for state in stuck_deals:
            # Skip if we already processed this deal above
            if any(d["deal_id"] == state.hubspot_deal_id for d in summary["details"]):
                continue

            deal_id = state.hubspot_deal_id
            detail = {"deal_id": deal_id, "deal_name": state.deal_name, "status": "ok", "error": None}

            try:
                if state.status == SyncStatus.PENDING:
                    zoho_contact_id = match_or_create_customer(db, hs, zb, state)
                    state.zoho_contact_id = zoho_contact_id
                    state.status = SyncStatus.CUSTOMER_MATCHED
                    db.commit()

                if state.status == SyncStatus.CUSTOMER_MATCHED:
                    create_sales_order(db, hs, zb, state, state.zoho_contact_id)

                if state.status in (
                    SyncStatus.SO_CREATED,
                    SyncStatus.DEPOSIT_INVOICED,
                    SyncStatus.PROGRESS_INVOICED,
                ):
                    create_milestone_invoices(db, hs, zb, state)

                summary["processed"] += 1
                detail["final_status"] = state.status.value

            except Exception as e:
                state.error_message = str(e)[:500]
                state.retry_count += 1
                db.commit()
                detail["status"] = "error"
                detail["error"] = str(e)[:200]
                summary["errors"] += 1

            summary["details"].append(detail)

    finally:
        db.close()

    logger.info(
        "Forward sync complete: %d discovered, %d processed, %d errors",
        summary["discovered"], summary["processed"], summary["errors"],
    )
    return summary
