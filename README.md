# Complyance CRM ↔ Zoho Books Integration

> **HubSpot CRM ↔ FastAPI Middleware (SQLite / SQLAlchemy) ↔ Zoho Books (UAE · AED · 5% VAT)**

A production-grade, bidirectional integration between **HubSpot CRM** and **Zoho Books (UAE)** built without no-code connectors (no Zapier/Make/n8n). When a deal moves to **Closed Won** in HubSpot, the middleware matches or creates the customer in Zoho Books, generates a **Sales Order**, splits it into **three milestone tax invoices (50% / 30% / 20%)**, and continuously syncs payment, overdue, and collection metrics back to HubSpot.

- **Live Deployment:** https://zoho-crm-8vx1.onrender.com
- **Reviewer Access:** Protected by HMAC-SHA256 Bearer session authentication (`POST /api/auth/login`). Use the reviewer credentials provided in the submission email.

---

## Table of Contents

1. [How the Integration Works](#how-the-integration-works)
2. [System Architecture Diagram](#system-architecture-diagram)
3. [End-to-End Sequence Diagram](#end-to-end-sequence-diagram)
4. [Field-Mapping Table](#field-mapping-table)
5. [API Call Metrics](#api-call-metrics)
6. [Edge-Case Architecture Answers (Section 5)](#edge-case-architecture-answers-section-5)
7. [Local Setup, Testing & Deployment](#local-setup-testing--deployment)

---

## How the Integration Works

### 1. Non-Blocking Forward Sync (`HubSpot → Zoho Books`)
Closing a deal in HubSpot never blocks on Zoho Books. **APScheduler** runs `run_forward_sync()` asynchronously every **5 minutes** (and can be triggered on-demand via `POST /api/sync/forward`):
1. **Discovery:** Queries HubSpot (`POST /crm/v3/objects/deals/search`) for `dealstage = closedwon` deals where `zb_so_id` is empty.
2. **Customer Match / Create:** Fetches the deal's associated HubSpot Contact and Company, searches Zoho Books by email (`GET /books/v3/contacts`), and creates the customer only if no match exists—persisting the link in `customer_mappings`.
3. **Sales Order Creation:** Creates a Zoho Books Sales Order (`POST /books/v3/salesorders`) with `reference_number = HS-DEAL-{deal_id}` and **5% UAE VAT**, then writes `zb_so_id` and `zb_so_total` back to HubSpot.
4. **How Sales Orders Become Milestone Invoices (50 / 30 / 20%):**
   - `create_milestone_invoices()` reads the Sales Order's exact `total` and `line_items` from Zoho Books.
   - It raises three sequential invoices linked via `salesorder_id`:
     - **50% Deposit** (`DEPOSIT_50`, due in 7 days)
     - **30% Progress** (`PROGRESS_30`, due in 30 days)
     - **20% Final** (`FINAL_20`, due in 60 days)
   - Each invoice is guarded by an idempotency key (`create_inv_{deal_id}_{label}`) in `idempotency_keys` and cached in `invoices_cache`.
   - After each milestone, HubSpot is updated with `zb_pct_invoiced`, `zb_uninvoiced_amount`, and `zb_milestone_stage`.

### 2. Reverse Sync & Loop Prevention (`Zoho Books → HubSpot`)
**APScheduler** runs `run_reverse_sync()` every **10 minutes** (or on-demand via `POST /api/sync/reverse`):
1. Refreshes each active invoice from Zoho Books (`GET /books/v3/invoices/{id}`) to capture payments, partial payments, overdue status, or voided invoices.
2. Computes aggregated deal metrics (`zb_pct_collected`, `zb_unpaid_amount`, `zb_is_overdue`, `zb_next_due_date`).
3. **Loop Prevention:** `HubSpotClient.update_deal_if_changed()` fetches the deal's current owned properties and **only issues a `PATCH` when at least one owned value actually changed** (`0` PATCH calls when nothing changed).

### 3. Resilience, Auth & Auditability
- **Zoho OAuth 2.0:** `ZohoBooksClient` caches tokens in `oauth_tokens` and proactively refreshes **5 minutes before expiry** using `ZOHO_REFRESH_TOKEN`, targeting `https://www.zohoapis.{ZOHO_REGION}/books/v3` with `organization_id={ZOHO_ORG_ID}`.
- **Rate Limits & Retries:** Distinguishes transient errors (`429`, `5xx`, timeouts → exponential backoff, up to 3 retries) from permanent errors (`4xx` → halts retries, records `ERROR` in `deal_sync_states`, surfaces on **Manual Resolution**).
- **Integration Logs:** Every outbound HubSpot and Zoho Books HTTP call (method, URL, status, latency, `deal_id`, error) is persisted in `integration_logs` and viewable in the **Integration Logs** tab.

---

## System Architecture Diagram

```mermaid
flowchart LR
    subgraph CRM["HubSpot CRM"]
        D["Deals\n(Closed Won)"]
        C["Contacts & Companies"]
    end

    subgraph MW["FastAPI Middleware (Render)"]
        AUTH["HMAC Session Auth\n/api/auth/login"]
        SYNC["Forward & Reverse\nSync Engines"]
        SCHED["APScheduler\n(5m Forward / 10m Reverse)"]
        DB[("SQLite / SQLAlchemy\n• oauth_tokens\n• deal_sync_states\n• customer_mappings\n• invoices_cache\n• idempotency_keys\n• integration_logs")]
    end

    subgraph ZB["Zoho Books UAE (AED · 5% VAT)"]
        CUST["Contacts"]
        SO["Sales Orders"]
        INV["Milestone Invoices\n(50% / 30% / 20%)"]
        PAY["Payments"]
    end

    subgraph FE["React SPA (Served by FastAPI)"]
        DASH["Operations Overview"]
        LOGS["Integration Logs"]
        AGING["Collections Aging"]
        RES["Manual Resolution"]
    end

    D -- "Search Closed Won" --> SYNC
    C -- "Lookup" --> SYNC
    SCHED --> SYNC
    SYNC <--> DB
    SYNC -- "Match / Create" --> CUST
    SYNC -- "Create SO" --> SO
    SYNC -- "Create 3 Invoices" --> INV
    PAY -- "Reverse Sync" --> SYNC
    SYNC -- "Diff-Only PATCH" --> D
    AUTH --> FE
    DB -- "Read" --> FE
```

---

## End-to-End Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    participant HS as HubSpot CRM
    participant MW as FastAPI Middleware
    participant DB as SQLite
    participant ZB as Zoho Books (UAE)

    Note over HS,ZB: 1. Deal Moves to Closed Won
    HS->>MW: Deal enters "Closed Won" (polled asynchronously)
    MW->>DB: Create deal_sync_state (PENDING)

    Note over HS,ZB: 2. Customer Match or Create
    MW->>HS: GET associated Contact & Company
    MW->>ZB: GET /contacts?email=...
    alt Customer exists
        MW->>DB: Save customer_mapping
    else Not found
        MW->>ZB: POST /contacts (AED)
        ZB-->>MW: contact_id
        MW->>DB: Save customer_mapping
    end

    Note over HS,ZB: 3. Sales Order Creation
    MW->>ZB: POST /salesorders (HS-DEAL-{id}, 5% VAT)
    ZB-->>MW: salesorder_id
    MW->>DB: Update deal_sync_state (SO_CREATED)
    MW->>HS: PATCH deal (zb_so_id, zb_so_total)

    Note over HS,ZB: 4. Three Milestone Invoices (50% → 30% → 20%)
    loop DEPOSIT_50, PROGRESS_30, FINAL_20
        MW->>DB: Check idempotency_keys
        MW->>ZB: POST /invoices (salesorder_id, milestone %)
        ZB-->>MW: invoice_id
        MW->>DB: Save invoices_cache + idempotency_key
        MW->>HS: PATCH deal (zb_pct_invoiced, zb_milestone_stage)
    end

    Note over HS,ZB: 5. Payment Recorded & Reverse Sync
    ZB-->>MW: Payment recorded on invoice (e.g. 50% Deposit Paid)
    MW->>ZB: GET /invoices/{id}
    MW->>DB: Update invoices_cache (balance_due, status=paid)
    MW->>HS: Diff-Only PATCH (zb_pct_collected, zb_unpaid_amount, zb_next_due_date, zb_is_overdue)
```

---

## Field-Mapping Table

| # | HubSpot CRM Field (Custom) | Zoho Books Field | System of Record / Owner | Sync Direction |
|---|---|---|---|---|
| 1 | `zb_so_id` | `salesorder_id` | Zoho Books | `ZB → HS` |
| 2 | `zb_so_total` | `total` (Sales Order) | Zoho Books | `ZB → HS` |
| 3 | `zb_pct_invoiced` | _computed_ (`sum(invoices.total) / so_total × 100`) | Middleware | `MW → HS` |
| 4 | `zb_pct_collected` | _computed_ (`sum(paid) / so_total × 100`) | Middleware | `MW → HS` |
| 5 | `zb_unpaid_amount` | _computed_ (`so_total − sum(paid)`) | Middleware | `MW → HS` |
| 6 | `zb_uninvoiced_amount` | _computed_ (`so_total − sum(invoiced)`) | Middleware | `MW → HS` |
| 7 | `zb_next_due_date` | `due_date` (earliest unpaid invoice) | Zoho Books | `ZB → HS` |
| 8 | `zb_is_overdue` | _computed_ (`any unpaid invoice.due_date < today`) | Middleware | `MW → HS` |
| 9 | `zb_sync_error` | — | Middleware | `MW → HS` |
| 10 | `zb_milestone_stage` | — (`NOT_STARTED` / `DEPOSIT_INVOICED` / `PROGRESS_INVOICED` / `FINAL_INVOICED` / `FULLY_COLLECTED`) | Middleware | `MW → HS` |

---

## API Call Metrics

| Metric | Measured Value | Notes |
|---|---|---|
| **Deals seeded** | **20** | 20 UAE enterprise customers across all lifecycle stages |
| **Total Invoices generated** | **37** | 50% Deposit, 30% Progress, 20% Final milestones |
| **Total API audit logs recorded** | **130** | Recorded in `integration_logs` |
| **Zoho Books calls (Closed Won → Paid)** | **6–9 calls / deal** | Contact search (1) + Contact create (0–1) + SO (1) + 3 Invoices (3) + Reverse sync `GET /invoices/{id}` (1–3) |
| **Sync calls when nothing has changed** | **0 HubSpot PATCHes** | `update_deal_if_changed()` diffs state and skips `PATCH` when values match; `0` Zoho writes |
| **Duplicate / Idempotent replays** | **0 duplicates** | Guarded by `idempotency_keys` (`create_inv_{deal_id}_{milestone}`) |

---

## Edge-Case Architecture Answers (Section 5)

### 1. Zoho Books is unreachable for six hours on the last day of the month. What happens?
- HubSpot deals still close normally without waiting on Zoho Books.
- `ZohoBooksClient` classifies `5xx` and timeouts as `ZohoTransientError`, retries 3 times with exponential backoff, and leaves the deal in its last safe state (`PENDING`, `CUSTOMER_MATCHED`, or `SO_CREATED`) with `retry_count` incremented.
- Once Zoho Books recovers, APScheduler's 5-minute forward sync automatically picks up all queued/stuck deals and processes them in order without duplicates.

### 2. The deal is reopened after the first invoice was sent. What should happen?
- The middleware **never** silently deletes or voids existing Zoho Books financial records (which would break UAE FTA audit trails).
- `deal_sync_states` retains `zoho_salesorder_id` and existing `invoices_cache` rows, and `zb_sync_error` flags the deal in HubSpot for controlled Finance review.

### 3. The deal amount changes after the sales order exists but before the second invoice.
- `deal_sync_states.amount` locks the original contract value, while `milestone_invoicing.py` reads the live Sales Order `total` from Zoho Books.
- If the HubSpot deal amount diverges from `zb_so_total`, the mismatch is flagged for a controlled Sales Order amendment or supplementary adjustment on the `FINAL_20` milestone rather than silently altering issued tax invoices.

### 4. The CRM sends the same Closed Won event three times, out of order with an earlier stage change.
- **Processed once:** `deal_sync_states.hubspot_deal_id` is unique, and every Zoho write (`create_contact`, `create_so`, `create_inv_{deal_id}_{label}`) checks `idempotency_keys` before executing.
- Out-of-order earlier stage events are ignored once `zoho_salesorder_id` is recorded.

### 5. An invoice is voided in Zoho Books and re-issued under a new number.
- `reverse_sync.py` polls `GET /books/v3/invoices/{id}`, detects `status = void`, updates `invoices_cache`, and excludes the voided invoice from paid totals.
- The replacement invoice can be linked to the same `salesorder_id` and synced back to HubSpot's `zb_pct_invoiced` and `zb_unpaid_amount`.

### 6. One payment is recorded against two invoices that belong to two different deals.
- Zoho Books allocates the payment across each invoice's `balance_due` independently.
- Because `reverse_sync.py` evaluates each deal's invoices separately via `GET /books/v3/invoices/{id}`, both HubSpot deals accurately reflect their respective paid amounts (`zb_pct_collected` and `zb_unpaid_amount`).

### 7. You reach Zoho Books' daily API limit in the afternoon. What does Finance see?
- `ZohoBooksClient` catches HTTP `429`, logs it to `integration_logs`, and raises `ZohoTransientError` so the deal is queued for retry rather than marked permanently failed.
- Finance sees the exact `429` error and retry count in **Manual Resolution** and **Integration Logs**, while `zb_sync_error` notifies the CRM owner of the temporary delay.

---

## Local Setup, Testing & Deployment

### Backend & Tests
```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt

# Seed 20 realistic UAE deals
python backend/seed_data.py

# Run financial & sync unit tests
pytest tests/ -v

# Start FastAPI server
uvicorn backend.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```

### Single-Service Render Deployment
- **Build Command:** `pip install -r requirements.txt && npm --prefix frontend install && npm --prefix frontend run build`
- **Start Command:** `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`
- **Environment Variables:** `HUBSPOT_ACCESS_TOKEN`, `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, `ZOHO_ORG_ID`, `ZOHO_REGION`, `DATABASE_URL`
