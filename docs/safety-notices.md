# Safety Notice & Alert Chain (Supplier → Shopkeeper → Customer)

## Overview

The **Safety Notice & Alert Chain** is a mission-critical pharmacovigilance feature built into MedLedger. It enables real-time, multi-channel (Email & SMS) communication across three distinct tiers:

1. **Supplier → Shopkeeper(s)**: Suppliers or manufacturers issue safety notices (Recalls, Quality Discrepancies, Packaging/Misplacement Errors, Expiry Warnings) for specific batches. Notices automatically dispatch to all retail stores and dispensary shopkeepers that received units of that batch.
2. **Shopkeeper → Customers**: Dispensary staff review active safety notices and forward targeted, compliance-safe alerts to every customer who purchased medication from the affected batch with one click.
3. **Shopkeeper → Supplier**: Pharmacists can acknowledge receipt, submit regulatory status updates (e.g., "quarantined 24 units in red bin"), and report compliance back to the distributor.
4. **Expiry Warning Automation**: Proactively alerts customers whose dispensed medication is near expiry or expired, supported by both manual triggers and an automated daily cron job.

```mermaid
sequenceDiagram
    autonumber
    actor Supplier as Medicine Supplier / QA
    actor Shopkeeper as Pharmacy Shopkeeper
    actor Customer as Dispensary Customer
    participant API as MedLedger Backend
    participant DB as SQLite / Oracle DB
    participant Notifier as Notifier Engine (Dry-Run / Live)

    Supplier->>API: POST /api/safety-notices (Batch ID, Notice Type, Severity)
    API->>DB: INSERT into safety_notice
    alt Severity = CRITICAL / HIGH & Type = RECALL
        API->>DB: UPDATE medicine_batch SET status = 'RECALLED'
    end
    API->>DB: INSERT into notifications (Bell icon internal alert)
    API->>DB: INSERT into audit_log
    API->>DB: Query stores & shopkeepers who received batch
    API->>Notifier: Dispatch Email & SMS to shopkeepers
    Notifier-->>DB: INSERT notice_delivery (QUEUED -> SENT)
    
    Shopkeeper->>API: GET /api/safety-notices/:id/affected-customers
    API->>DB: SELECT from v_recall_customers
    API-->>Shopkeeper: List of customers with purchase quantities & contact info
    
    Shopkeeper->>API: POST /api/safety-notices/:id/notify-customers
    API->>Notifier: Dispatch targeted SMS & Email with pharmacy callback instructions
    Notifier-->>DB: INSERT notice_delivery for each customer (checking opt-outs)
    Notifier->>Customer: Delivers SMS & Email alert
    
    Shopkeeper->>API: POST /api/safety-notices/:id/acknowledge
    API->>DB: UPDATE safety_notice SET status = 'ACKNOWLEDGED'
    API->>Notifier: Send acknowledgement email to supplier
```

---

## Database Architecture

### 1. `safety_notice` Table
Stores notices raised by suppliers or quality assurance auditors.

| Column | Type | Constraints / Description |
|---|---|---|
| `notice_id` | INTEGER / NUMBER | Primary Key (Auto-increment / Identity) |
| `batch_id` | INTEGER / NUMBER | FK → `medicine_batch(batch_id)` |
| `supplier_id` | INTEGER / NUMBER | FK → `supplier(supplier_id)` |
| `notice_type` | VARCHAR(30) | `CHECK IN ('RECALL','QUALITY_ISSUE','MISPLACED_OR_MISLABELLED','EXPIRY_WARNING')` |
| `severity` | VARCHAR(20) | `CHECK IN ('LOW','MEDIUM','HIGH','CRITICAL')` |
| `title` | VARCHAR(255) | Summary headline |
| `message` | TEXT / CLOB | Detailed advisory text |
| `action_required` | TEXT / CLOB | Action required by dispensary staff |
| `created_by` | VARCHAR(100) | Originator identifier (e.g. distributor QA) |
| `created_at` | TIMESTAMP | Creation timestamp |
| `status` | VARCHAR(20) | `CHECK IN ('OPEN','ACKNOWLEDGED','CLOSED')` |

### 2. `notice_delivery` Table
Tracks every individual outbound transmission across all channels.

| Column | Type | Constraints / Description |
|---|---|---|
| `delivery_id` | INTEGER / NUMBER | Primary Key (Auto-increment / Identity) |
| `notice_id` | INTEGER / NUMBER | FK → `safety_notice(notice_id)` (Nullable for standalone expiry alerts) |
| `direction` | VARCHAR(30) | `CHECK IN ('SUPPLIER_TO_SHOP','SHOP_TO_CUSTOMER','SHOP_TO_SUPPLIER')` |
| `recipient_type` | VARCHAR(20) | `CHECK IN ('SHOPKEEPER','STORE','CUSTOMER','SUPPLIER')` |
| `recipient_id` | INTEGER / NUMBER | Identifier of the recipient entity |
| `channel` | VARCHAR(10) | `CHECK IN ('EMAIL','SMS')` |
| `destination` | VARCHAR(255) | Raw email address or E.164 phone number |
| `subject` | VARCHAR(255) | Subject line (or header for SMS) |
| `body` | TEXT / CLOB | Rendered message text |
| `status` | VARCHAR(20) | `CHECK IN ('QUEUED','SENT','FAILED','SKIPPED','ACKNOWLEDGED')` |
| `error_message` | VARCHAR(500) | Failure reason or opt-out reason |
| `attempts` | INTEGER | Number of retry attempts made (max 3) |
| `provider_message_id`| VARCHAR(100) | Gateway ID (e.g. `dryrun-mail-...`, Twilio SID, Fast2SMS req ID) |
| `created_at` | TIMESTAMP | Record creation time |
| `sent_at` | TIMESTAMP | Gateway delivery confirmation time |
| `acknowledged_at` | TIMESTAMP | Acknowledged time (if applicable) |

**Idempotency Key**:
```sql
UNIQUE(notice_id, direction, recipient_type, recipient_id, channel)
```
Prevents duplicate alert dispatching even if a user repeatedly clicks the send button.

### 3. Extended Profile & Preference Columns
- `stores`: Added `email VARCHAR(150)`, `phone VARCHAR(50)`
- `shopkeepers`: Added `email VARCHAR(150)`
- `customer`: Added `notify_email INTEGER DEFAULT 1`, `notify_sms INTEGER DEFAULT 1` for consent and opt-out compliance.

---

## Messaging Layer (`backend/notifier.js`)

### Zero-Config Dry-Run Mode (Default)
When `NOTIFY_MODE=dry-run` (the default setting), MedLedger simulates real-world sending without requiring third-party credentials:
- Validates phone and email syntax.
- Generates realistic simulated gateway IDs (`dryrun-mail-...` and `dryrun-sms-...`).
- Logs the formatted payload to the backend console.
- Records deliveries in `notice_delivery` with status `SENT`.
- Allows instant evaluation and UI testing out-of-the-box.

### Pluggable Providers
1. **Email**: Uses `nodemailer` over standard SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`).
2. **SMS (Twilio)**: Native REST API integration via HTTP basic authentication using `TWILIO_SID`, `TWILIO_TOKEN`, and `TWILIO_FROM`.
3. **SMS (Fast2SMS - India)**: Direct HTTP POST dispatch using Indian DLT route authorization via `FAST2SMS_KEY`.

### Normalisation & Privacy Guardrails
- **E.164 Phone Normalization**: Automatically strips non-digits and formats Indian mobile numbers to standard E.164 (`+91...`).
- **Privacy Masking**: Outbox queries return masked contact details (e.g. `p*****y@gmail.com`, `+9180****216`) to maintain customer privacy in the pharmacy UI.
- **No PII Leaks**: Customer SMS messages contain medication name, batch number, and store contact info, but never divulge sensitive health conditions or other patients' data.
- **SMS Length Compliance**: Customer SMS bodies are strictly engineered under 300 characters to fit standard multi-part SMS constraints.
- **Rate Limiting**: Sliding-window rate limiters protect all send and retry endpoints from flooding (30 requests/minute per IP).
- **Transient Failure Retries**: Outbound sends automatically retry up to 3 times with exponential backoff before failing gracefully.

---

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/notify-config` | Public notification config (`notifyMode`, `smsProvider`, `cronEnabled`) |
| `GET` | `/api/safety-notices` | List safety notices with optional `status`, `severity`, `type`, `batch_id` filters |
| `GET` | `/api/safety-notices/:id` | Notice details including supplier-to-shop deliveries |
| `POST`| `/api/safety-notices` | Raise safety notice; dispatches to all stocking stores/shops |
| `GET` | `/api/safety-notices/:id/affected-customers` | Customers who purchased from the batch (from `v_recall_customers`) |
| `POST`| `/api/safety-notices/:id/notify-customers` | One-click dispatch of safety alerts to affected customers |
| `POST`| `/api/safety-notices/:id/acknowledge` | Shopkeeper formal regulatory acknowledgement back to supplier |
| `POST`| `/api/safety-notices/:id/reply` | Shopkeeper status update message to supplier |
| `POST`| `/api/safety-notices/:id/close` | Marks notice as `CLOSED` once remediation is finalized |
| `POST`| `/api/batches/:id/expiry-alert-customers` | Dispatches expiry advisory to all customers of that batch |
| `GET` | `/api/notice-deliveries` | Outbox audit log with filters and masked contact destinations |
| `POST`| `/api/notices/deliveries/:id/retry` | Re-attempts delivery of a `FAILED` transmission |

---

## Expiry Alert Cron Automation

The background scheduler (configured via `node-cron`) can be enabled with:
```env
EXPIRY_ALERT_CRON_ENABLED=true
EXPIRY_ALERT_CRON_SCHEDULE="0 9 * * *" # Runs daily at 09:00 AM
```
The job scans for active batches with expiry dates within 30 days, resolves all customers via `v_recall_customers`, and dispatches medication expiry alerts to customers who have not opted out.
