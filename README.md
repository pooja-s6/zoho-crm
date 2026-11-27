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
- **Idempotent** — every write carries a unique key; replays are safe.
- **Resilient** — exponential back-off on 429 / 5xx, automatic OAuth token refresh.
- **Auditable** — every API call is logged with request / response / duration / deal context.
- **Minimal API surface** — HubSpot is only `PATCH`ed when an owned value actually changes.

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

# Run the server
uvicorn backend.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### Verify

| Endpoint | Purpose |
|----------|---------|
| `GET  /health` | Liveness probe — returns `{"status": "ok"}` |
| `POST /setup/hubspot-properties` | Idempotently creates the 10 custom deal fields |
| `GET  /api/logs` | Paginated integration log viewer |

---

## API Call Metrics

> [!NOTE]
> These metrics will be populated after seeding 20 test deals in Milestone 6.

| Metric | Value |
|--------|-------|
| Deals seeded | _TBD_ |
| Total API calls (forward sync) | _TBD_ |
| Total API calls (reverse sync) | _TBD_ |
| Avg calls per deal (end-to-end) | _TBD_ |
| Duplicate / idempotent replays | _TBD_ |
| Rate-limit retries triggered | _TBD_ |

---

## Edge-Case Architecture Answers

> [!NOTE]
> Detailed answers will be finalized after Milestone 6.

1. **What happens if a deal is re-opened after Closed Won?** — _TBD_
2. **What if the Zoho contact already exists with a different TRN?** — _TBD_
3. **How are partial payments handled across milestones?** — _TBD_
4. **What if a Sales Order total changes after invoices are created?** — _TBD_
5. **How does the system recover from a mid-sync crash?** — _TBD_
6. **What is the token refresh race-condition strategy?** — _TBD_
7. **How are currency mismatches (non-AED deals) handled?** — _TBD_

---

## License

Private — Complyance © 2026. All rights reserved.
