"""
Reverse Sync Engine
===================
Polls Zoho Books for payment updates on invoices we've created,
then writes the latest collection data back to HubSpot:

  - `zb_pct_collected`  — % of SO total that has been paid
  - `zb_unpaid_amount`  — SO total minus sum of payments
  - `zb_is_overdue`     — true if any unpaid invoice is past due
  - `zb_next_due_date`  — earliest unpaid invoice due date
  - `zb_milestone_stage`— advances to FULLY_COLLECTED when 100 % paid
  - `zb_sync_error`     — cleared on success
"""

import logging
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend.models import DealSyncState, InvoiceCache, SyncStatus
from backend.clients.hubspot import HubSpotClient
from backend.clients.zoho import ZohoBooksClient

logger = logging.getLogger(__name__)


def refresh_invoice_status(
    db: Session,
    zb: ZohoBooksClient,
    inv: InvoiceCache,
) -> bool:
    """
    Fetch the latest invoice state from Zoho Books and update our cache.
    Returns True if the invoice changed.
    """
    try:
        data = zb.get_invoice(inv.zoho_invoice_id, deal_id=inv.hubspot_deal_id)
    except Exception as e:
        logger.warning("Failed to fetch invoice %s: %s", inv.zoho_invoice_id, e)
        return False

    new_status = data.get("status", inv.status)
    new_balance = float(data.get("balance", inv.balance_due or 0))
    new_total = float(data.get("total", inv.total or 0))
    payment_made = data.get("payment_made", 0)

    changed = False
    if new_status != inv.status:
        inv.status = new_status
        changed = True
    if abs(new_balance - (inv.balance_due or 0)) > 0.01:
        inv.balance_due = new_balance
        changed = True
    if abs(new_total - (inv.total or 0)) > 0.01:
        inv.total = new_total
        changed = True
    if new_status == "paid" and not inv.paid_at:
        inv.paid_at = datetime.now(timezone.utc)
        changed = True

    if changed:
        inv.updated_at = datetime.now(timezone.utc)
        db.commit()
        logger.info(
            "Invoice %s updated: status=%s, balance=%.2f, total=%.2f",
            inv.zoho_invoice_id, new_status, new_balance, new_total,
        )

    return changed


def compute_deal_collection_summary(
    invoices: list[InvoiceCache],
    so_total: float,
) -> dict:
    """
    Compute aggregated collection metrics from invoice cache rows.
    """
    total_invoiced = sum(inv.total or 0 for inv in invoices)
    total_paid = sum((inv.total or 0) - (inv.balance_due or 0) for inv in invoices)
    total_unpaid = so_total - total_paid

    pct_collected = round((total_paid / so_total) * 100, 2) if so_total else 0
    pct_invoiced = round((total_invoiced / so_total) * 100, 2) if so_total else 0

    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    unpaid_invoices = [inv for inv in invoices if (inv.balance_due or 0) > 0.01]

    is_overdue = any(
        inv.due_date and inv.due_date < today
        for inv in unpaid_invoices
    )

    next_due_date = None
    if unpaid_invoices:
        due_dates = [inv.due_date for inv in unpaid_invoices if inv.due_date]
        if due_dates:
            next_due_date = min(due_dates)

    fully_collected = pct_collected >= 99.99 and len(unpaid_invoices) == 0

    return {
        "pct_collected": pct_collected,
        "pct_invoiced": pct_invoiced,
        "unpaid_amount": round(max(total_unpaid, 0), 2),
        "uninvoiced_amount": round(max(so_total - total_invoiced, 0), 2),
        "is_overdue": is_overdue,
        "next_due_date": next_due_date,
        "fully_collected": fully_collected,
    }


def reverse_sync_deal(
    db: Session,
    hs: HubSpotClient,
    zb: ZohoBooksClient,
    state: DealSyncState,
) -> dict:
    """
    Reverse-sync a single deal: refresh all its invoices from Zoho,
    compute collection summary, write to HubSpot.
    """
    deal_id = state.hubspot_deal_id
    invoices = db.query(InvoiceCache).filter_by(hubspot_deal_id=deal_id).all()

    if not invoices:
        return {"deal_id": deal_id, "action": "skip", "reason": "no invoices"}

    # Refresh each invoice from Zoho
    any_changed = False
    for inv in invoices:
        if refresh_invoice_status(db, zb, inv):
            any_changed = True

    # Re-query after refresh
    invoices = db.query(InvoiceCache).filter_by(hubspot_deal_id=deal_id).all()
    so_total = state.amount or 0

    # Compute aggregated metrics
    summary = compute_deal_collection_summary(invoices, so_total)

    # Determine milestone stage
    if summary["fully_collected"]:
        milestone_stage = "FULLY_COLLECTED"
        if state.status != SyncStatus.FULLY_COLLECTED:
            state.status = SyncStatus.FULLY_COLLECTED
            state.updated_at = datetime.now(timezone.utc)
            state.error_message = None
            db.commit()
    else:
        # Keep the current stage from forward sync
        milestone_stage = {
            SyncStatus.FINAL_INVOICED: "FINAL_INVOICED",
            SyncStatus.PROGRESS_INVOICED: "PROGRESS_INVOICED",
            SyncStatus.DEPOSIT_INVOICED: "DEPOSIT_INVOICED",
            SyncStatus.SO_CREATED: "NOT_STARTED",
        }.get(state.status, state.status.value)

    # Write to HubSpot (only if values actually changed)
    hs_values = {
        "zb_pct_collected": str(summary["pct_collected"]),
        "zb_pct_invoiced": str(summary["pct_invoiced"]),
        "zb_unpaid_amount": str(summary["unpaid_amount"]),
        "zb_uninvoiced_amount": str(summary["uninvoiced_amount"]),
        "zb_is_overdue": "true" if summary["is_overdue"] else "false",
        "zb_milestone_stage": milestone_stage,
        "zb_sync_error": "",  # clear on success
    }
    if summary["next_due_date"]:
        hs_values["zb_next_due_date"] = summary["next_due_date"]

    result = hs.update_deal_if_changed(deal_id, hs_values)

    action = "updated" if result else "no_change"
    logger.info(
        "Reverse sync deal %s: %s (collected=%.1f%%, unpaid=%.2f, overdue=%s)",
        deal_id, action, summary["pct_collected"],
        summary["unpaid_amount"], summary["is_overdue"],
    )

    return {
        "deal_id": deal_id,
        "action": action,
        "summary": summary,
    }


def run_reverse_sync(hs: HubSpotClient, zb: ZohoBooksClient) -> dict:
    """
    Full reverse sync cycle: for every deal with invoices,
    refresh from Zoho and write collection data back to HubSpot.

    Returns a summary dict.
    """
    result = {
        "deals_checked": 0,
        "deals_updated": 0,
        "deals_completed": 0,
        "errors": 0,
        "details": [],
    }

    db = SessionLocal()
    try:
        # Find all deals that have invoices but aren't fully collected
        active_states = db.query(DealSyncState).filter(
            DealSyncState.status.in_([
                SyncStatus.SO_CREATED,
                SyncStatus.DEPOSIT_INVOICED,
                SyncStatus.PROGRESS_INVOICED,
                SyncStatus.FINAL_INVOICED,
            ])
        ).all()

        result["deals_checked"] = len(active_states)
        logger.info("Reverse sync: checking %d active deal(s)", len(active_states))

        for state in active_states:
            try:
                detail = reverse_sync_deal(db, hs, zb, state)
                result["details"].append(detail)

                if detail["action"] == "updated":
                    result["deals_updated"] += 1
                if detail.get("summary", {}).get("fully_collected"):
                    result["deals_completed"] += 1

            except Exception as e:
                state.error_message = str(e)[:500]
                state.updated_at = datetime.now(timezone.utc)
                db.commit()

                # Also write the error to HubSpot
                try:
                    hs.update_deal_if_changed(state.hubspot_deal_id, {
                        "zb_sync_error": str(e)[:200],
                    })
                except Exception:
                    pass

                result["errors"] += 1
                result["details"].append({
                    "deal_id": state.hubspot_deal_id,
                    "action": "error",
                    "error": str(e)[:200],
                })
                logger.error("Reverse sync error for deal %s: %s", state.hubspot_deal_id, e)

    finally:
        db.close()

    logger.info(
        "Reverse sync complete: %d checked, %d updated, %d completed, %d errors",
        result["deals_checked"], result["deals_updated"],
        result["deals_completed"], result["errors"],
    )
    return result
