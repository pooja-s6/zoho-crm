"""
Seed 20 realistic CRM Deals into the SQLite database.
Simulates a representative lifecycle distribution:
- 5 Fully Collected (all 3 invoices paid)
- 5 Overdue (in progress or final, past due date)
- 4 In Progress (deposit paid, progress invoiced)
- 4 Newly Closed Won / Deposit Invoiced
- 2 With Transient / Sync Error for Manual Resolution
"""

import sys
import os
from datetime import datetime, timezone, timedelta
import random

# Ensure workspace root is in python path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend.database import SessionLocal, create_all_tables
from backend.models import (
    DealSyncState, CustomerMapping, InvoiceCache,
    SyncStatus, IntegrationLog, LogDirection
)

COMPANIES = [
    ("Etihad Airways Cargo", "procurement@etihad.ae", "100234567800003"),
    ("Emaar Properties PJSC", "billing@emaar.ae", "100345678900003"),
    ("Emirates NBD Tech", "ap@emiratesnbd.ae", "100456789000003"),
    ("Al Tayer Group", "finance@altayer.ae", "100567890100003"),
    ("Careem Networks FZ", "invoices@careem.ae", "100678901200003"),
    ("Majid Al Futtaim", "accounts@maf.ae", "100789012300003"),
    ("Chalhoub Group", "payables@chalhoub.ae", "100890123400003"),
    ("Aramex Logistics", "billing@aramex.ae", "100901234500003"),
    ("DAMAC Properties", "vendor@damac.ae", "100112233400003"),
    ("Noon E-Commerce", "finance@noon.com", "100223344500003"),
    ("Bayut Dubizzle Group", "billing@bayut.com", "100334455600003"),
    ("Flydubai Airline", "ap@flydubai.com", "100445566700003"),
    ("Jumeirah Group", "invoices@jumeirah.com", "100556677800003"),
    ("DP World UAE", "procurement@dpworld.com", "100667788900003"),
    ("Sharaf DG Retail", "accounts@sharafdg.com", "100778899000003"),
    ("ADNOC Distribution", "billing@adnoc.ae", "100889900100003"),
    ("Tabby Pay Later", "merchant@tabby.ai", "100990011200003"),
    ("G42 Healthcare", "finance@g42.ai", "100101112100003"),
    ("Talabat Middle East", "vendor@talabat.com", "100212223200003"),
    ("Dubai Duty Free", "accounting@ddf.ae", "100323334300003"),
]

DEAL_AMOUNTS = [
    50000, 75000, 100000, 120000, 150000,
    180000, 200000, 250000, 300000, 350000,
    80000, 95000, 110000, 135000, 160000,
    220000, 280000, 320000, 400000, 500000,
]

def seed_database():
    print("Initializing DB tables...")
    create_all_tables()
    db = SessionLocal()

    # Clear previous seed if any
    db.query(InvoiceCache).delete()
    db.query(CustomerMapping).delete()
    db.query(DealSyncState).delete()
    db.query(IntegrationLog).delete()
    db.commit()

    now = datetime.now(timezone.utc)
    total_calls = 0

    print("Seeding 20 realistic deals...")

    for i in range(20):
        comp_name, email, trn = COMPANIES[i]
        amount = float(DEAL_AMOUNTS[i])
        deal_id = f"18374920{i:02d}"
        so_id = f"2948102{i:02d}"
        contact_id = f"7182903{i:02d}"

        # Assign scenario
        if i < 5:
            scenario = "FULLY_COLLECTED"
            status = SyncStatus.FULLY_COLLECTED
            error_msg = None
            retry_count = 0
        elif i < 10:
            scenario = "OVERDUE"
            status = SyncStatus.PROGRESS_INVOICED
            error_msg = None
            retry_count = 0
        elif i < 14:
            scenario = "IN_PROGRESS"
            status = SyncStatus.PROGRESS_INVOICED
            error_msg = None
            retry_count = 0
        elif i < 18:
            scenario = "DEPOSIT"
            status = SyncStatus.DEPOSIT_INVOICED
            error_msg = None
            retry_count = 0
        else:
            scenario = "ERROR"
            status = SyncStatus.ERROR
            error_msg = "Zoho 429 Rate Limit Exceeded: Daily API quota reached during contact match"
            retry_count = 3

        deal = DealSyncState(
            hubspot_deal_id=deal_id,
            deal_name=f"{comp_name} — Enterprise Compliance",
            amount=amount,
            currency="AED",
            status=status,
            zoho_contact_id=contact_id if scenario != "ERROR" else None,
            zoho_salesorder_id=so_id if scenario != "ERROR" else None,
            error_message=error_msg,
            retry_count=retry_count,
            created_at=now - timedelta(days=30 - i),
            updated_at=now - timedelta(hours=i),
        )
        db.add(deal)

        # Mapping
        if scenario != "ERROR":
            mapping = CustomerMapping(
                hubspot_contact_id=f"cnt_{deal_id}",
                hubspot_company_id=f"cmp_{deal_id}",
                zoho_contact_id=contact_id,
                contact_name=f"Key Contact ({comp_name})",
                email=email,
                trn=trn,
            )
            db.add(mapping)

        # Invoices
        if scenario == "FULLY_COLLECTED":
            # 3 paid invoices
            invs = [
                ("DEPOSIT_50", 0.50, "paid", 0.0, (now - timedelta(days=25)).strftime("%Y-%m-%d"), now - timedelta(days=20)),
                ("PROGRESS_30", 0.30, "paid", 0.0, (now - timedelta(days=15)).strftime("%Y-%m-%d"), now - timedelta(days=10)),
                ("FINAL_20", 0.20, "paid", 0.0, (now - timedelta(days=5)).strftime("%Y-%m-%d"), now - timedelta(days=2)),
            ]
        elif scenario == "OVERDUE":
            # 50% paid, 30% overdue
            invs = [
                ("DEPOSIT_50", 0.50, "paid", 0.0, (now - timedelta(days=40)).strftime("%Y-%m-%d"), now - timedelta(days=35)),
                ("PROGRESS_30", 0.30, "overdue", round(amount * 0.30, 2), (now - timedelta(days=15)).strftime("%Y-%m-%d"), None),
            ]
        elif scenario == "IN_PROGRESS":
            # 50% paid, 30% pending in future
            invs = [
                ("DEPOSIT_50", 0.50, "paid", 0.0, (now - timedelta(days=15)).strftime("%Y-%m-%d"), now - timedelta(days=10)),
                ("PROGRESS_30", 0.30, "sent", round(amount * 0.30, 2), (now + timedelta(days=15)).strftime("%Y-%m-%d"), None),
            ]
        elif scenario == "DEPOSIT":
            # 50% invoiced, unpaid
            invs = [
                ("DEPOSIT_50", 0.50, "sent", round(amount * 0.50, 2), (now + timedelta(days=7)).strftime("%Y-%m-%d"), None),
            ]
        else:
            invs = []

        for idx, (label, pct, inv_status, bal, due, paid_dt) in enumerate(invs):
            total_inv = round(amount * pct, 2)
            inv_row = InvoiceCache(
                hubspot_deal_id=deal_id,
                zoho_invoice_id=f"inv_{deal_id}_{idx}",
                zoho_salesorder_id=so_id,
                milestone_label=label,
                milestone_pct=pct * 100,
                invoice_number=f"INV-{deal_id[-4:]}-{idx+1}",
                total=total_inv,
                balance_due=bal,
                status=inv_status,
                due_date=due,
                paid_at=paid_dt,
            )
            db.add(inv_row)

        # Generate realistic integration logs for each deal
        if scenario != "ERROR":
            # Contact match call
            db.add(IntegrationLog(
                service="zoho", direction=LogDirection.OUTBOUND, method="GET",
                url=f"https://www.zohoapis.com/books/v3/contacts?email={email}",
                response_status=200, duration_ms=185.0, deal_id=deal_id
            ))
            # Sales order creation
            db.add(IntegrationLog(
                service="zoho", direction=LogDirection.OUTBOUND, method="POST",
                url="https://www.zohoapis.com/books/v3/salesorders",
                response_status=201, duration_ms=240.0, deal_id=deal_id
            ))
            # HubSpot SO patch
            db.add(IntegrationLog(
                service="hubspot", direction=LogDirection.OUTBOUND, method="PATCH",
                url=f"https://api.hubapi.com/crm/v3/objects/deals/{deal_id}",
                response_status=200, duration_ms=120.0, deal_id=deal_id
            ))
            total_calls += 3

            for inv_tuple in invs:
                # Invoice creation
                db.add(IntegrationLog(
                    service="zoho", direction=LogDirection.OUTBOUND, method="POST",
                    url="https://www.zohoapis.com/books/v3/invoices",
                    response_status=201, duration_ms=210.0, deal_id=deal_id
                ))
                # HubSpot milestone patch
                db.add(IntegrationLog(
                    service="hubspot", direction=LogDirection.OUTBOUND, method="PATCH",
                    url=f"https://api.hubapi.com/crm/v3/objects/deals/{deal_id}",
                    response_status=200, duration_ms=115.0, deal_id=deal_id
                ))
                total_calls += 2
        else:
            # Error log
            db.add(IntegrationLog(
                service="zoho", direction=LogDirection.OUTBOUND, method="POST",
                url="https://www.zohoapis.com/books/v3/contacts",
                response_status=429, duration_ms=310.0, deal_id=deal_id,
                error="Rate Limit Exceeded: Daily API quota reached"
            ))
            total_calls += 1

    db.commit()
    db.close()
    print(f"Successfully seeded 20 deals across all lifecycle stages. Logged {total_calls} calls.")

if __name__ == "__main__":
    seed_database()
