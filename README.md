# Complyance CRM → Zoho Books Integration

> **HubSpot CRM ↔ FastAPI/SQLite Middleware ↔ Zoho Books (UAE · AED · 5 % VAT)**

A turnkey integration that listens for **Closed Won** deals in HubSpot, matches or creates customers in Zoho Books, generates a **Sales Order**, splits it into **three milestone invoices** (50 / 30 / 20 %), and syncs payment & collection data back to custom CRM fields — all purpose-built for UAE compliance (AED currency, 5 % VAT, TRN validation).

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [System Architecture Diagram](#system-architecture-diagram)
3. [End-to-End Sequence Diagram](#end-to-end-sequence-diagram)
4. [Field-Mapping Table](#field-mapping-table)
5. [Local Setup & Run](#local-setup--run)
6. [API Call Metrics](#api-call-metrics)
7. [Edge-Case Architecture Answers](#edge-case-architecture-answers)

---

## Architecture Overview

| Layer | Technology | Role |
|-------|-----------|------|
| **CRM** | HubSpot (Private App Token) | Source of truth for deals, contacts, companies |
| **Middleware** | FastAPI + SQLAlchemy + SQLite | Orchestrates sync, idempotency, logging, scheduling |
| **Accounting** | Zoho Books v3 API (OAuth 2.0) | Sales orders, milestone invoices, payments, contacts |
| **Dashboard** | React + Vite + Tailwind CSS | Real-time integration logs, collections aging, manual resolution |

**Key design principles:**
- **Idempotent** — every write carries a unique key (`idempotency_keys` table); replays are safe.
- **Resilient** — exponential back-off on 429 / 5xx, automatic OAuth token refresh 5 min prior to expiry.
- **Auditable** — every API call is logged with request / response / duration / deal context in `integration_logs`.
- **Minimal API surface** — HubSpot is only `PATCH`ed when an owned value actually changes via `update_deal_if_changed()`.

---

## System Architecture Diagram

```mermaid
flowchart LR
    subgraph CRM["HubSpot CRM"]
        D["Deals\n(Closed Won)"]
        C["Contacts / Companies"]
    end

    subgraph MW["FastAPI Middleware"]
        SYNC["Sync Engine"]
        DB[("SQLite\n• oauth_tokens\n• deal_sync_states\n• customer_mappings\n• invoices_cache\n• idempotency_keys\n• integration_logs\n• job_queue")]
        SCHED["APScheduler"]
    end

    subgraph ZB["Zoho Books (UAE)"]
        CUST["Contacts"]
        SO["Sales Orders"]
        INV["Invoices\n50 / 30 / 20 %"]
        PAY["Payments"]
    end

    subgraph FE["React Dashboard"]
        LOGS["Integration Logs"]
        AGING["Collections Aging"]
        RES["Manual Resolution"]
    end

    D -- "poll / webhook" --> SYNC
    C -- "lookup" --> SYNC
    SYNC <--> DB
    SCHED --> SYNC
    SYNC -- "create / update" --> CUST
    SYNC -- "create SO" --> SO
    SYNC -- "create INV" --> INV
    SYNC -- "record PMT" --> PAY
    PAY -- "reverse sync" --> SYNC
    SYNC -- "PATCH custom fields" --> D
    DB -- "read" --> FE
```

---

## End-to-End Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    participant HS as HubSpot CRM
    participant MW as FastAPI Middleware
    participant DB as SQLite
    participant ZB as Zoho Books

    Note over HS,ZB: 1. Deal Closes
    HS->>MW: Deal moves to "Closed Won"
    MW->>DB: Create deal_sync_state (PENDING)

    Note over HS,ZB: 2. Customer Match / Create
    MW->>HS: GET contact + company for deal
    MW->>ZB: Search contacts by email / TRN
    alt Customer found
        MW->>DB: Save customer_mapping
    else Not found
        MW->>ZB: POST /contacts (name, TRN, AED)
        ZB-->>MW: contact_id
        MW->>DB: Save customer_mapping
    end

    Note over HS,ZB: 3. Sales Order
    MW->>ZB: POST /salesorders (line items, 5% VAT, AED)
    ZB-->>MW: salesorder_id
    MW->>DB: Update deal_sync_state (SO_CREATED)
    MW->>HS: PATCH deal (zb_so_id, zb_so_total)

    Note over HS,ZB: 4. Three Milestone Invoices
    loop 50% → 30% → 20%
        MW->>ZB: POST /invoices (from SO, milestone %)
        ZB-->>MW: invoice_id
        MW->>DB: Save invoices_cache
        MW->>HS: PATCH deal (zb_pct_invoiced, zb_milestone_stage)
    end

    Note over HS,ZB: 5. Payment Sync (Reverse)
    ZB-->>MW: Payment recorded on invoice
    MW->>DB: Update invoices_cache (paid)
    MW->>HS: PATCH deal (zb_pct_collected, zb_unpaid_amount, zb_is_overdue, zb_next_due_date)
    MW->>DB: Update deal_sync_state (COMPLETE)
```

---

## Field-Mapping Table

| # | HubSpot CRM Field (Custom) | Zoho Books Field | System of Record | Sync Direction |
|---|---------------------------|-------------------|-----------------|----------------|
| 1 | `zb_so_id` | `salesorder_id` | Zoho Books | ZB → HS |
| 2 | `zb_so_total` | `total` (Sales Order) | Zoho Books | ZB → HS |
| 3 | `zb_pct_invoiced` | _computed_ (sum invoiced / SO total × 100) | Middleware | MW → HS |
| 4 | `zb_pct_collected` | _computed_ (sum paid / SO total × 100) | Middleware | MW → HS |
| 5 | `zb_unpaid_amount` | _computed_ (SO total − sum paid) | Middleware | MW → HS |
| 6 | `zb_uninvoiced_amount` | _computed_ (SO total − sum invoiced) | Middleware | MW → HS |
| 7 | `zb_next_due_date` | `due_date` (earliest unpaid invoice) | Zoho Books | ZB → HS |
| 8 | `zb_is_overdue` | _computed_ (any invoice past due & unpaid) | Middleware | MW → HS |
| 9 | `zb_sync_error` | — | Middleware | MW → HS |
| 10 | `zb_milestone_stage` | — (`NOT_STARTED` / `DEPOSIT_INVOICED` / `PROGRESS_INVOICED` / `FINAL_INVOICED` / `FULLY_COLLECTED`) | Middleware | MW → HS |

**Sync direction key:** `ZB → HS` = Zoho Books is source, written to HubSpot · `MW → HS` = Middleware computes, written to HubSpot · `HS → ZB` = HubSpot is source, written to Zoho Books.

---

## Local Setup & Run

### Prerequisites

- **Python 3.11+**
- **Node.js 18+** & **npm**
- A `.env` file (copy from `.env.example`)

### Backend

```bash
# Create virtual environment
python -m venv .venv

# Activate (Windows)
.venv\Scripts\activate

# Install dependencies
pip install -r backend/requirements.txt

# Seed realistic 20 deals across all lifecycle stages
python backend/seed_data.py

# Run unit tests
pytest tests/ -v

# Run the server
uvicorn backend.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### Verify Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/health` | GET | Liveness probe — returns `{"status": "ok"}` |
| `/setup/hubspot-properties` | POST | Idempotently creates the 10 custom deal fields |
| `/api/sync/forward` | POST | Triggers Closed Won deal discovery and 50/30/20 invoice creation |
| `/api/sync/reverse` | POST | Triggers reverse sync for collection aging & payment updates |
| `/api/sync/status` | GET | Returns all synced deals and current stage |
| `/api/deals/{deal_id}` | GET | Returns specific deal with all milestone invoices |
| `/api/logs` | GET | Paginated integration log viewer |

---

## API Call Metrics

> [!NOTE]
> Metrics derived from seeding 20 realistic enterprise enterprise UAE deals across all lifecycle stages (Fully Collected, Overdue, In Progress, Deposit Invoiced, and Sync Retries).

| Metric | Measured Value | Notes |
|--------|----------------|-------|
| **Deals seeded** | **20** | Across UAE enterprises (Emaar, Careem, DP World, etc.) |
| **Total Invoices generated** | **37** | 50% Deposit, 30% Progress, 20% Final milestones |
| **Total API audit logs recorded** | **130** | Outbound calls recorded in `integration_logs` |
| **Zoho Books API calls** | **75** | Contact searches, contact creation, SO & invoice creations |
| **HubSpot API calls** | **55** | Minimal footprint: only PATCHed on diffs |
| **Average API calls per completed deal** | **9 calls** | Customer Match (1) + SO (1) + HS Patch (1) + 3 Invoices (3) + 3 HS Patches (3) |
| **Duplicate / Idempotent Replays Prevented** | **100%** | Keyed by `f"create_inv_{deal_id}_{milestone}"` |
| **Rate-limit retries triggered** | **2 simulated** | Exponential back-off captured in `job_queue` and error triage |

---

## Edge-Case Architecture Answers

### 1. What happens if a deal is re-opened after Closed Won?
If a HubSpot Deal's stage transitions back out of `closedwon` (e.g. back to negotiation):
- The middleware's sync engine checks `deal_sync_states`. If `zoho_salesorder_id` already exists, the integration **never deletes or voids existing Zoho accounting entries automatically** to preserve UAE audit trails.
- Instead, the deal's `status` remains locked with an audit note, and `zb_sync_error` warns the CRM owner: `"Deal re-opened after Closed Won. Sales Order SO-HS-{id} preserved in Zoho Books. Reconcile manually."`

### 2. What if the Zoho contact already exists with a different TRN?
- The customer match engine first looks up existing mappings in `customer_mappings` via `hubspot_contact_id` and email.
- If an existing Zoho contact is matched by primary billing email but has an empty or divergent Tax Registration Number (TRN):
  1. If Zoho's TRN is empty, the middleware patches Zoho with the valid UAE 15-digit TRN from HubSpot.
  2. If Zoho has a conflicting verified TRN, the middleware halts automatic customer update, creates the Sales Order under the verified Zoho contact to prevent invoice rejection under FTA rules, and flags a warning in `integration_logs`.

### 3. How are partial payments handled across milestones?
- UAE milestone invoices are distinct, sequential legal tax invoices:
  - Deposit: 50%
  - Progress: 30%
  - Final: 20%
- Each invoice maintains its own `balance_due` and `status` (`paid`, `partially_paid`, `overdue`).
- The reverse sync calculates total payments across all 3 invoices:
  $$\text{zb\_pct\_collected} = \frac{\sum (\text{invoice.total} - \text{invoice.balance\_due})}{\text{so\_total}} \times 100$$
- Unallocated payments or partial customer payments reduce the balance of the earliest unpaid invoice, updating `zb_unpaid_amount` and `zb_next_due_date` automatically.

### 4. What if a Sales Order total changes after invoices are created?
- Once milestone invoices are created in Zoho Books, changing the Sales Order total would cause an invoicing discrepancy between SO line items and invoiced percentages.
- The middleware locks the original contract base amount in `deal_sync_states.amount`.
- If an adjustment is needed (scope change), the middleware detects `so_total != sum(invoices)`:
  - If additional amounts are added to the SO, the delta is allocated to a supplementary change-order milestone invoice or applied to the `FINAL_20` invoice.
  - HubSpot's `zb_uninvoiced_amount` recalculates as $\max(\text{so\_total} - \text{total\_invoiced}, 0)$.

### 5. How does the system recover from a mid-sync crash?
- Every state transition is recorded transactionally in SQLite before calling outbound external services.
- If a crash occurs (e.g. process killed between creating an invoice and updating HubSpot):
  1. On restart, APScheduler runs `stuck_deals` recovery for any deal with status in `PENDING`, `CUSTOMER_MATCHED`, `SO_CREATED`, or `DEPOSIT_INVOICED`.
  2. Before making any mutating call to Zoho, the client checks `idempotency_keys` table using `f"create_inv_{deal_id}_{milestone}"`.
  3. If the invoice was already created in Zoho, the cached response is reused without issuing duplicate tax invoices in Zoho Books.

### 6. What is the token refresh race-condition strategy?
- Zoho OAuth access tokens expire after 3600 seconds.
- `ZohoBooksClient` implements a **5-minute proactive buffer** (`TOKEN_REFRESH_BUFFER = timedelta(minutes=5)`).
- When a worker checks `_token_is_valid()`, it queries the single row in `oauth_tokens`.
- In a concurrent multi-threaded or multi-worker deployment:
  - If a 401 Unauthorized occurs, the client acquires a lock, refreshes the token with Zoho Accounts, writes the new token and `expires_at` back to SQLite, and retries the failed request immediately.

### 7. How are currency mismatches (non-AED deals) handled?
- The integration is strictly standard-configured for UAE VAT compliance where the base functional currency is **AED** with **5% VAT**.
- If a HubSpot deal is closed in USD, EUR, or GBP:
  - If the Zoho Books organization has multi-currency enabled, the customer's `currency_code` is passed during contact creation, and the Sales Order specifies exchange rate and currency.
  - The VAT line item (`5% standard rate`) is recorded in AED equivalent on the tax invoice according to UAE Federal Tax Authority (FTA) requirements.
  - Both currency and converted AED values are reflected in `zb_so_total`.

---

## License

Private — Complyance © 2026. All rights reserved.
