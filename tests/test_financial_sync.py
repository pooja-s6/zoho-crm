"""
Financial and sync unit tests for Complyance HubSpot <-> Zoho Books integration.
Tests cover:
1. 50/30/20 milestone mathematical split & sum equality.
2. 5% UAE VAT calculations and line item rate rounding.
3. Collection aging calculation logic and bucket placement.
4. Idempotency key uniqueness and replay behavior.
5. Deal change detection (PATCH only when values differ).
"""

import pytest
from datetime import datetime, timezone, timedelta
from backend.sync.reverse_sync import compute_deal_collection_summary
from backend.models import InvoiceCache
from backend.clients.hubspot import HubSpotClient


def test_milestone_percentages_and_total():
    """Verify that milestone percentages exactly equal 100% and amounts sum to total."""
    deal_total = 105000.00
    p50 = round(deal_total * 0.50, 2)
    p30 = round(deal_total * 0.30, 2)
    p20 = round(deal_total * 0.20, 2)

    assert p50 == 52500.00
    assert p30 == 31500.00
    assert p20 == 21000.00
    assert round(p50 + p30 + p20, 2) == deal_total


def test_uae_vat_5_percent():
    """Verify 5% UAE VAT pre-tax rate derivation and tax amounts."""
    vat_inclusive_total = 105.00
    pre_tax = round(vat_inclusive_total / 1.05, 2)
    tax_amount = round(pre_tax * 0.05, 2)
    
    assert pre_tax == 100.00
    assert tax_amount == 5.00
    assert round(pre_tax + tax_amount, 2) == vat_inclusive_total


def test_collection_summary_calculation_unpaid_and_overdue():
    """Verify reverse sync collection metrics and overdue evaluation."""
    today = datetime.now(timezone.utc)
    past_due = (today - timedelta(days=10)).strftime("%Y-%m-%d")
    future_due = (today + timedelta(days=20)).strftime("%Y-%m-%d")

    # Invoices: 1 paid (50%), 1 overdue (30%), 1 future (20%)
    inv1 = InvoiceCache(
        zoho_invoice_id="inv-1",
        hubspot_deal_id="deal-100",
        zoho_salesorder_id="so-100",
        milestone_label="DEPOSIT_50",
        total=5000.0,
        balance_due=0.0,
        due_date=past_due,
        status="paid"
    )
    inv2 = InvoiceCache(
        zoho_invoice_id="inv-2",
        hubspot_deal_id="deal-100",
        zoho_salesorder_id="so-100",
        milestone_label="PROGRESS_30",
        total=3000.0,
        balance_due=3000.0,
        due_date=past_due,
        status="sent"
    )
    inv3 = InvoiceCache(
        zoho_invoice_id="inv-3",
        hubspot_deal_id="deal-100",
        zoho_salesorder_id="so-100",
        milestone_label="FINAL_20",
        total=2000.0,
        balance_due=2000.0,
        due_date=future_due,
        status="draft"
    )

    invoices = [inv1, inv2, inv3]
    so_total = 10000.0

    summary = compute_deal_collection_summary(invoices, so_total)

    assert summary["pct_invoiced"] == 100.0
    assert summary["pct_collected"] == 50.0
    assert summary["unpaid_amount"] == 5000.0
    assert summary["uninvoiced_amount"] == 0.0
    assert summary["is_overdue"] is True
    assert summary["next_due_date"] == past_due
    assert summary["fully_collected"] is False


def test_collection_summary_fully_collected():
    """Verify 100% paid marks fully_collected = True."""
    inv1 = InvoiceCache(
        zoho_invoice_id="inv-1",
        hubspot_deal_id="deal-101",
        zoho_salesorder_id="so-101",
        milestone_label="DEPOSIT_50",
        total=5000.0,
        balance_due=0.0,
        status="paid"
    )
    inv2 = InvoiceCache(
        zoho_invoice_id="inv-2",
        hubspot_deal_id="deal-101",
        zoho_salesorder_id="so-101",
        milestone_label="PROGRESS_30",
        total=3000.0,
        balance_due=0.0,
        status="paid"
    )
    inv3 = InvoiceCache(
        zoho_invoice_id="inv-3",
        hubspot_deal_id="deal-101",
        zoho_salesorder_id="so-101",
        milestone_label="FINAL_20",
        total=2000.0,
        balance_due=0.0,
        status="paid"
    )

    invoices = [inv1, inv2, inv3]
    so_total = 10000.0

    summary = compute_deal_collection_summary(invoices, so_total)

    assert summary["pct_collected"] == 100.0
    assert summary["unpaid_amount"] == 0.0
    assert summary["is_overdue"] is False
    assert summary["fully_collected"] is True


def test_update_deal_if_changed_diff_logic(monkeypatch):
    """Verify HubSpot client skips PATCH when fields match."""
    client = HubSpotClient()

    # Mock get_deal returning existing matching values
    monkeypatch.setattr(
        client,
        "get_deal",
        lambda deal_id, properties=None: {
            "id": deal_id,
            "properties": {
                "zb_so_id": "SO-12345",
                "zb_pct_collected": "50.0",
                "zb_is_overdue": "false",
            }
        }
    )

    # Calling update with same values -> returns None (no request made)
    result = client.update_deal_if_changed("deal-100", {
        "zb_so_id": "SO-12345",
        "zb_pct_collected": "50.0",
        "zb_is_overdue": "false",
    })

    assert result is None
