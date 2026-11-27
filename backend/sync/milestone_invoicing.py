"""
Milestone Invoicing — 50 / 30 / 20 % Split
===========================================
Creates three invoices from a Zoho Books Sales Order:

  1. **Deposit**  — 50 % of SO total
  2. **Progress** — 30 % of SO total
  3. **Final**    — 20 % of SO total

Each invoice is idempotent (keyed on deal_id + milestone label).
After each creation the HubSpot deal is updated with the new
`zb_pct_invoiced`, `zb_milestone_stage`, and `zb_uninvoiced_amount`.
"""

import logging
from datetime import datetime, timezone, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from backend.models import DealSyncState, InvoiceCache, SyncStatus
from backend.clients.hubspot import HubSpotClient
from backend.clients.zoho import ZohoBooksClient

logger = logging.getLogger(__name__)

# Milestone definitions: (label, percentage, days_until_due, next_status)
MILESTONES = [
    ("DEPOSIT_50",  0.50, 7,  SyncStatus.DEPOSIT_INVOICED),
    ("PROGRESS_30", 0.30, 30, SyncStatus.PROGRESS_INVOICED),
    ("FINAL_20",    0.20, 60, SyncStatus.FINAL_INVOICED),
]

# Human-readable stage values written to HubSpot
STAGE_LABELS = {
    SyncStatus.DEPOSIT_INVOICED:  "DEPOSIT_INVOICED",
    SyncStatus.PROGRESS_INVOICED: "PROGRESS_INVOICED",
    SyncStatus.FINAL_INVOICED:    "FINAL_INVOICED",
}


def create_milestone_invoices(
    db: Session,
    hs: HubSpotClient,
    zb: ZohoBooksClient,
    state: DealSyncState,
) -> None:
    """
    Create whichever milestone invoices haven't been created yet,
    advancing the deal through DEPOSIT → PROGRESS → FINAL.
    """
    deal_id = state.hubspot_deal_id
    so_id = state.zoho_salesorder_id

    if not so_id:
        logger.warning("Deal %s: no Sales Order ID, cannot create invoices.", deal_id)
        return

    # Fetch the Sales Order to get the accurate total
    so_data = zb.get(f"salesorders/{so_id}", deal_id=deal_id)
    salesorder = so_data.get("salesorder", so_data)
    so_total = float(salesorder.get("total", state.amount or 0))
    so_line_items = salesorder.get("line_items", [])
    customer_id = salesorder.get("customer_id", state.zoho_contact_id)

    # Determine which milestones are already done
    existing_invoices = db.query(InvoiceCache).filter_by(hubspot_deal_id=deal_id).all()
    existing_labels = {inv.milestone_label for inv in existing_invoices}

    total_invoiced = sum(inv.total or 0 for inv in existing_invoices)

    for label, pct, days_due, next_status in MILESTONES:
        if label in existing_labels:
            logger.info("Deal %s: milestone %s already invoiced, skipping.", deal_id, label)
            continue

        # Should we create this milestone now?
        # Deposit: always (if SO_CREATED)
        # Progress: only after Deposit exists
        # Final: only after Progress exists
        if label == "PROGRESS_30" and "DEPOSIT_50" not in existing_labels:
            break
        if label == "FINAL_20" and "PROGRESS_30" not in existing_labels:
            break

        milestone_amount = round(so_total * pct, 2)
        due_date = (datetime.now(timezone.utc) + timedelta(days=days_due)).strftime("%Y-%m-%d")

        # Build invoice line items (proportional to SO line items)
        invoice_line_items = []
        for li in so_line_items:
            invoice_line_items.append({
                "item_id": li.get("item_id", ""),
                "name": li.get("name", f"Deal {deal_id}"),
                "description": f"{label.replace('_', ' ')} — {int(pct*100)}% of {li.get('name', 'total')}",
                "rate": round(float(li.get("rate", 0)) * pct, 2),
                "quantity": li.get("quantity", 1),
                "tax_percentage": li.get("tax_percentage", 5.0),
            })

        # Fallback if no line items from SO
        if not invoice_line_items:
            invoice_line_items = [{
                "name": state.deal_name or f"Deal {deal_id}",
                "description": f"{label.replace('_', ' ')} — {int(pct*100)}% milestone",
                "rate": round(milestone_amount / 1.05, 2),  # pre-tax (5% VAT)
                "quantity": 1,
                "tax_percentage": 5.0,
            }]

        payload = {
            "customer_id": customer_id,
            "salesorder_id": so_id,
            "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "due_date": due_date,
            "reference_number": f"HS-{deal_id}-{label}",
            "line_items": invoice_line_items,
            "notes": f"Milestone invoice: {label.replace('_', ' ')} ({int(pct*100)}%) for HubSpot Deal #{deal_id}",
            "is_inclusive_tax": False,
        }

        idem_key = f"create_inv_{deal_id}_{label}"
        result = zb.create_invoice(payload, deal_id=deal_id, idempotency_key=idem_key)

        invoice_id = result.get("invoice_id")
        invoice_number = result.get("invoice_number", "")
        invoice_total = float(result.get("total", milestone_amount))

        # Cache locally
        inv_cache = InvoiceCache(
            hubspot_deal_id=deal_id,
            zoho_invoice_id=str(invoice_id),
            zoho_salesorder_id=so_id,
            milestone_label=label,
            milestone_pct=pct * 100,
            invoice_number=invoice_number,
            total=invoice_total,
            balance_due=invoice_total,
            status="draft",
            due_date=due_date,
        )
        db.add(inv_cache)
        db.commit()

        # Update totals
        total_invoiced += invoice_total
        existing_labels.add(label)

        # Advance sync state
        state.status = next_status
        state.updated_at = datetime.now(timezone.utc)
        db.commit()

        # Update HubSpot deal
        pct_invoiced = round((total_invoiced / so_total) * 100, 2) if so_total else 0
        uninvoiced = round(so_total - total_invoiced, 2)

        hs.update_deal_if_changed(deal_id, {
            "zb_pct_invoiced": str(pct_invoiced),
            "zb_uninvoiced_amount": str(max(uninvoiced, 0)),
            "zb_milestone_stage": STAGE_LABELS.get(next_status, "NOT_STARTED"),
            "zb_next_due_date": due_date,
        })

        logger.info(
            "Deal %s: created %s invoice %s (%.2f AED, due %s)",
            deal_id, label, invoice_id, invoice_total, due_date,
        )
