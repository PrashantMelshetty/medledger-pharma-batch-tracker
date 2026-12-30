# MedLedger — Pharmacy Batch & Expiry Management

MedLedger is a DBMS microproject for pharmacy inventory operations. It receives supplier stock batch-by-batch, records sales using FEFO (First Expired, First Out), blocks expired/insufficient stock, tracks expiry risk, and exposes normalized relational data (SQLite by default for local runs, or Oracle Database 23ai Free when configured) through an Express API and React dashboard.

## Stack

- SQLite (`node:sqlite`, default local mode — `DB_MODE=sqlite`) / Oracle Database 23ai Free (`DB_MODE=oracle`)
- Node.js + Express
- React + TypeScript + Vite

## Database concepts demonstrated

- 10 normalized relational tables (up to 3NF)
- Primary, foreign, unique, not-null and check constraints
- 4 reporting views
- 4 integrity/stock triggers
- Stored procedure with cursor/loop/conditional logic
- Stored function with aggregate query
- JOIN, GROUP BY, HAVING, nested queries and aggregate functions
- Explicit transactions with COMMIT/ROLLBACK
- `SELECT ... FOR UPDATE` concurrency control during FEFO allocation
- Secondary indexes for common relationships/reports
- CRUD for medicine and supplier master data
- Immutable purchase/sale history through the normal UI, preserving auditability

## 1. Database Setup (SQLite Default or Oracle 23ai via Docker)

By default, the backend uses **SQLite** (`DB_MODE=sqlite` in `backend/db.js`) and automatically initializes `database/sqlite/pharma.db` from `database/sqlite/*.sql`, so you can skip Docker and go straight to **2. Start the API**.

To run against **Oracle Database 23ai Free** instead, set `DB_MODE=oracle` in `backend/.env` and start Oracle from the project root:

```bash
docker compose up -d
docker compose ps
```

Wait until Oracle reports healthy. Open SQL*Plus:

```bash
docker compose exec oracle sqlplus pharma/pharma_pwd@//localhost:1521/FREEPDB1
```

Install/reset the entire database with one command:

```sql
@/opt/pharma/database/run_all.sql
```

`run_all.sql` stops on SQL errors and executes the schema in the correct dependency order, so there is no manual script-order risk.

For optional verification after installation:

```bash
docker compose exec oracle sqlplus pharma/pharma_pwd@//localhost:1521/FREEPDB1
```

```sql
@/opt/pharma/database/07_validation.sql
EXIT;
```

## 2. Start the API

```bash
cd backend
cp .env.example .env
npm install
npm run dev
```

API: `http://localhost:5001/api`

Health check:

```bash
curl http://localhost:5001/api/health
```

Expected:

```json
{"ok":true}
```

## 3. Start the frontend

In another terminal:

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

Open the Vite URL, normally `http://localhost:5173`.

Before submission/demo, verify a clean production build:

```bash
npm run build
```

## Main workflows

- Add, edit and safely delete unused medicines.
- Add, edit and safely delete unused suppliers.
- Receive stock against a supplier invoice and new/existing batch.
- Record a sale using earliest-expiring eligible stock across one or multiple batches.
- Identify repeat customers by unique phone/email when provided; anonymous walk-ins reuse the walk-in record.
- Review inventory, purchases, sales and exact sale batch allocations.
- Generate, review and resolve expiry alerts.
- Review low-stock, expired and near-expiry reports.
- **Safety Notice & Alert Chain (Supplier → Shopkeeper → Customer)**:
  - Multi-tier alert network for batch recalls, quality defects, mislabelling, and expiry warnings.
  - Forward safety notices directly to affected customers (`v_recall_customers`) via SMS and Email.
  - Shopkeeper regulatory acknowledgement and replies to suppliers.
  - Automated or manual expiry alert dispatches to patients.
  - Full outbox audit ledger with recipient contact masking and retry capability.

## Safety Notice & Alert Chain Configuration (Dry-Run & Live)

By default, MedLedger runs in **Zero-Config Dry-Run Mode** (`NOTIFY_MODE=dry-run`), which requires no external API keys or email credentials:
- Simulated messages are marked `SENT` with unique mock tracking IDs (`dryrun-mail-...`, `dryrun-sms-...`).
- Payloads are logged to the backend terminal and viewable under **Safety Notices → Outbox / History**.

### Live Provider Setup (Optional)
To send real emails and SMS text messages, update `backend/.env`:

```env
NOTIFY_MODE=live

# Email (SMTP / Gmail / SendGrid / Amazon SES)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
MAIL_FROM="MedLedger Pharmacy Safety <safety@yourpharmacy.com>"

# SMS Provider ('twilio' or 'fast2sms')
SMS_PROVIDER=twilio
TWILIO_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_TOKEN=your_auth_token_here
TWILIO_FROM=+1234567890

# Or Fast2SMS (India DLT route)
# SMS_PROVIDER=fast2sms
# FAST2SMS_KEY=your_fast2sms_api_key

# Daily Automated Expiry Alert Job (Cron)
EXPIRY_ALERT_CRON_ENABLED=true
EXPIRY_ALERT_CRON_SCHEDULE="0 9 * * *"
```

### Step-by-Step Demo Flow
1. **View Seed Notices**: Go to **Safety Notices** in the sidebar. Notice #1 is a pre-seeded Class I Recall on Batch 5 (`CTZ-C1`).
2. **Raise Notice**: Click the **Raise Notice (Supplier)** tab, choose a batch, set severity to `CRITICAL`, and click **Raise & Dispatch Safety Notice**.
3. **Notify Customers**: Click **Forward to Customers** or open the **Notify Customers** tab. Select the notice to see patients who purchased that batch. Click **Send Alerts to Affected Customers**.
4. **Shopkeeper Acknowledgement**: Open the notice modal and click **Acknowledge Notice** to reply to the supplier with quarantine status.
5. **Inspect Outbox**: Switch to the **Outbox / History** tab to view privacy-masked destination addresses and delivery logs.

## Integrity rules

- Purchase-line INSERT/UPDATE/DELETE keeps batch stock synchronized.
- Sale-line INSERT/UPDATE/DELETE keeps batch stock synchronized.
- Expired stock cannot be sold.
- Stock cannot become negative.
- A purchase receipt cannot be reduced/deleted if doing so would invalidate stock already consumed.
- Line subtotal must equal `quantity × unit_price`.
- Purchase and sale header totals are maintained automatically by database triggers.
- Duplicate batch lines in the same purchase or sale are rejected.
- Master records referenced by transaction history cannot be deleted because foreign keys protect them.
- Purchase and sale transactions are intentionally not editable from the dashboard; transaction history is treated as an audit ledger.

## FEFO implementation

The backend opens an Oracle transaction and locks eligible batch rows with `SELECT ... FOR UPDATE`, ordered by expiry date. The FEFO planner allocates the requested quantity from the earliest-expiring valid batch first and continues across later batches only when necessary. Sale-item triggers perform a second database-level expiry/stock check and deduct inventory. Any failure rolls back the complete sale.

## Project documentation

- `docs/safety-notices.md` — Safety notice and multi-tier alert chain guide
- `docs/er-diagram.md` — relationships/schema
- `docs/normalization.md` — normalization explanation
- `docs/test-cases.md` — functional/integrity tests
- `docs/viva-guide.md` — DBMS viva preparation
- `docs/demo-flow.md` — recommended demonstration sequence
- `PROJECT_CHECKLIST.md` — final submission checklist
