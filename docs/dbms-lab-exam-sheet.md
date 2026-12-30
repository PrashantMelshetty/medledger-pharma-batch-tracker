# DBMS Lab Exam Answer Sheet — MedLedger

> **Exam-ready reference** covering Title, Objectives, ER Diagram (Mermaid + hand-drawable ASCII), Relations/Tables, Methodology, Results & Analysis, and Outcome.

---

## 1. Title of the Project

**MedLedger — Pharmacy Batch, Expiry & Safety Alert Management System**

---

## 2. Objectives

1. **Design a 3NF Normalized Relational Database** to manage pharmacy master data (categories, medicines, suppliers, customers) separately from batch-level inventory and transaction ledgers.
2. **Enforce Batch-Level Traceability** by tracking `batch_number`, `manufacture_date`, `expiry_date`, `selling_price`, and `quantity_available` per lot rather than storing a single aggregate stock count.
3. **Implement FEFO (First Expired, First Out) Dispensing** using explicit database transactions and row-level locking (`SELECT ... FOR UPDATE`) so earliest-expiring valid stock is always allocated first.
4. **Guarantee Database-Level Integrity** using primary keys, foreign keys, `UNIQUE` and `CHECK` constraints, and PL/SQL triggers that block expired sales, negative stock, and inconsistent ledger totals.
5. **Automate Expiry Monitoring & Safety Recall Alerts** via stored procedures/functions, reporting views, and an idempotent delivery ledger (`notice_delivery`) for supplier-to-shop and shop-to-customer alerts.
6. **Validate Contact Data at Both UI and Database Layers** for Indian mobile numbers (`+91XXXXXXXXXX`) and email addresses, logging legacy anomalies into `data_quality_issues` without losing transaction history.

---

## 3. ER Diagram

### A. Mermaid ER Diagram (Digital / Print)

```mermaid
erDiagram
  CATEGORY ||--o{ MEDICINE : classifies
  MEDICINE ||--o{ MEDICINE_BATCH : has
  SUPPLIER ||--o{ PURCHASE : supplies
  PURCHASE ||--|{ PURCHASE_ITEM : contains
  MEDICINE_BATCH ||--o{ PURCHASE_ITEM : received_as
  CUSTOMER ||--o{ SALE : makes
  SALE ||--|{ SALE_ITEM : contains
  MEDICINE_BATCH ||--o{ SALE_ITEM : sold_from
  MEDICINE_BATCH ||--o{ ALERT : raises
  MEDICINE_BATCH ||--o{ SAFETY_NOTICE : triggers
  SUPPLIER ||--o{ SAFETY_NOTICE : issues
  SAFETY_NOTICE ||--o{ NOTICE_DELIVERY : dispatches
```

### B. Hand-Drawable ER Diagram (For Paper Answer Sheet)

```text
+------------+     1:N     +------------+     1:N     +------------------+
|  CATEGORY  |------------<|  MEDICINE  |------------<|  MEDICINE_BATCH  |
+------------+             +------------+             +------------------+
  * category_id (PK)         * medicine_id (PK)         * batch_id (PK)
  * category_name            * medicine_name            * medicine_id (FK)
  * description              * category_id (FK)         * batch_number
                             * reorder_level            * expiry_date
                                                        * quantity_available
                                                              |   |   |
          +---------------------------------------------------+   |   +-------------------+
          | (1:N)                                           (1:N) |                 (1:N) |
          v                                                       v                       v
+-----------------+     1:N     +------------+          +--------------+          +---------------+
|  PURCHASE_ITEM  |>------------|  PURCHASE  |          |  SALE_ITEM   |          |     ALERT     |
+-----------------+             +------------+          +--------------+          +---------------+
  * purchase_item_id (PK)         * purchase_id (PK)      * sale_item_id (PK)       * alert_id (PK)
  * purchase_id (FK)              * supplier_id (FK)      * sale_id (FK)            * batch_id (FK)
  * batch_id (FK)                 * invoice_number        * batch_id (FK)           * alert_type
  * quantity, subtotal            * total_amount          * quantity, subtotal      * status
                                        ^                       ^
                                  (1:N) |                 (1:N) |
                                +------------+          +------------+
                                |  SUPPLIER  |          |    SALE    |<----(1:N)---- CUSTOMER
                                +------------+          +------------+              (customer_id PK,
                                  * supplier_id (PK)      * sale_id (PK)             name, phone, email)
                                  * supplier_name         * customer_id (FK)
                                  * phone, email          * total_amount
```

### Relationship Cardinalities
- **CATEGORY → MEDICINE (1 : N):** One category classifies many medicines.
- **MEDICINE → MEDICINE_BATCH (1 : N):** One medicine has many received batches with distinct expiry dates.
- **SUPPLIER → PURCHASE (1 : N):** One supplier fulfills many purchase invoices.
- **PURCHASE ↔ MEDICINE_BATCH (M : N via `PURCHASE_ITEM`):** Resolved using associative entity `PURCHASE_ITEM`.
- **CUSTOMER → SALE (1 : N):** One customer can make many purchases (nullable for walk-in customers).
- **SALE ↔ MEDICINE_BATCH (M : N via `SALE_ITEM`):** Resolved using associative entity `SALE_ITEM` to preserve exact batch allocation.
- **MEDICINE_BATCH → ALERT (1 : N):** One batch can raise expiry/expired alerts.

---

## 4. Relations / Tables (Normalized to 3NF)

### Core 10 Relational Tables (`database/01_schema.sql`)

| # | Relation (Table) | Key Attributes & Constraints |
|---|---|---|
| 1 | **CATEGORY** | **`category_id` (PK)**, `category_name` (NOT NULL, UNIQUE), `description` |
| 2 | **MEDICINE** | **`medicine_id` (PK)**, `medicine_name` (NOT NULL), `generic_name`, `dosage_form`, `strength`, `category_id` (**FK** → `CATEGORY`), `manufacturer`, `reorder_level` (`CHECK >= 0`) |
| 3 | **SUPPLIER** | **`supplier_id` (PK)**, `supplier_name` (NOT NULL, UNIQUE), `contact_person`, `phone`, `email` (UNIQUE), `address` |
| 4 | **MEDICINE_BATCH** | **`batch_id` (PK)**, `medicine_id` (**FK** → `MEDICINE`), `batch_number`, `manufacture_date`, `expiry_date` (`CHECK expiry_date > manufacture_date`), `selling_price` (`CHECK >= 0`), `quantity_available` (`CHECK >= 0`), `UNIQUE(medicine_id, batch_number)` |
| 5 | **PURCHASE** | **`purchase_id` (PK)**, `supplier_id` (**FK** → `SUPPLIER`), `purchase_date`, `invoice_number` (NOT NULL, UNIQUE), `total_amount` (`CHECK >= 0`) |
| 6 | **PURCHASE_ITEM** | **`purchase_item_id` (PK)**, `purchase_id` (**FK** → `PURCHASE`), `batch_id` (**FK** → `MEDICINE_BATCH`), `quantity` (`CHECK > 0`), `unit_price` (`CHECK >= 0`), `subtotal` (`CHECK = ROUND(quantity * unit_price, 2)`), `UNIQUE(purchase_id, batch_id)` |
| 7 | **CUSTOMER** | **`customer_id` (PK)**, `customer_name` (NOT NULL), `phone` (UNIQUE), `email` (UNIQUE) |
| 8 | **SALE** | **`sale_id` (PK)**, `customer_id` (**FK** → `CUSTOMER`), `sale_date`, `payment_method` (`CHECK IN ('CASH','CARD','UPI','OTHER')`), `total_amount` (`CHECK >= 0`) |
| 9 | **SALE_ITEM** | **`sale_item_id` (PK)**, `sale_id` (**FK** → `SALE`), `batch_id` (**FK** → `MEDICINE_BATCH`), `quantity` (`CHECK > 0`), `unit_price` (`CHECK >= 0`), `subtotal` (`CHECK = ROUND(quantity * unit_price, 2)`), `UNIQUE(sale_id, batch_id)` |
| 10 | **ALERT** | **`alert_id` (PK)**, `batch_id` (**FK** → `MEDICINE_BATCH`), `alert_type` (`CHECK IN ('EXPIRING_SOON','EXPIRED')`), `alert_date`, `message`, `status` (`CHECK IN ('ACTIVE','RESOLVED')`), `resolved_at`, `resolution_note` |

### Extended Operational & Audit Tables
- **SAFETY_NOTICE** (`notice_id` PK, `batch_id` FK, `supplier_id` FK, `notice_type`, `severity`, `status`)
- **NOTICE_DELIVERY** (`delivery_id` PK, `notice_id` FK, `recipient_type`, `recipient_id`, `channel`, `status`, unique constraint preventing duplicate sends per notice/event + recipient + channel)
- **DATA_QUALITY_ISSUES** (`issue_id` PK, `table_name`, `record_id`, `column_name`, `invalid_value`, `reason`, `detected_at`)

### Normalization Proof
- **1NF:** All attributes are atomic; line items are separated into `PURCHASE_ITEM` and `SALE_ITEM`.
- **2NF:** Every table uses a single-column surrogate PK (`*_id`), so no partial key dependencies exist.
- **3NF:** Non-key attributes depend only on their table's PK (e.g., `category_name` lives in `CATEGORY`, `expiry_date` lives in `MEDICINE_BATCH`, `supplier_name` lives in `SUPPLIER`), eliminating transitive dependencies.

---

## 5. Methodology

1. **Schema & Constraint Design:**
   - Designed 10 core 3NF tables in Oracle 23ai (`database/01_schema.sql`) with secondary indexes (`idx_batch_expiry`, `idx_batch_medicine`, `idx_purchase_supplier`, `idx_sale_customer`) to optimize FEFO sorting and join queries.
   - Added a local SQLite fallback mirror (`backend/sqlite-db.js`) for portable execution without an Oracle container.

2. **Database-Level Business Logic (Triggers, Views, Procedures, Functions):**
   - **Triggers (`database/03_triggers.sql`):**
     - `trg_purchase_stock`: Increments `medicine_batch.quantity_available` on purchase insert and prevents deleting/reducing a purchase line if stock was already sold (`-20004`, `-20005`).
     - `trg_purchase_total`: Automatically keeps `purchase.total_amount` synchronized with `purchase_item.subtotal`.
     - `trg_sale_stock`: Locks the batch (`FOR UPDATE`), rejects expired batches (`-20001`) and insufficient stock (`-20002`), and deducts `quantity_available`.
     - `trg_sale_total`: Automatically keeps `sale.total_amount` synchronized with `sale_item.subtotal`.
   - **Reporting Views (`database/05_views.sql`):**
     - `vw_current_inventory`, `vw_near_expiry_batches` (0–30 days), `vw_expired_batches`, and `vw_low_stock_medicines` (`GROUP BY` + `HAVING`).
   - **Stored Procedure & Function (`database/04_procedures_functions.sql`):**
     - `generate_expiry_alerts`: Uses an explicit cursor (`c_batches`) and `FOR` loop to resolve stale alerts and insert `EXPIRED` / `EXPIRING_SOON` alerts without duplicates.
     - `get_total_stock(p_medicine_id)`: Aggregate function returning `NVL(SUM(quantity_available), 0)`.

3. **FEFO Allocation & Transaction Management (Backend API):**
   - On `POST /api/sales`, the Express backend starts an explicit transaction, locks eligible non-expired batches ordered by `expiry_date ASC`, splits the requested quantity across earliest-expiring batches first, inserts `SALE` and `SALE_ITEM` rows, and commits atomically (or rolls back completely on any error).

4. **Data Validation & Idempotent Safety Alerts:**
   - Shared validators (`backend/validators.js` & `frontend/src/data.ts`) enforce Indian mobile numbers (`+91XXXXXXXXXX`, starting with `6–9`) and RFC-compliant emails (`<= 254` chars).
   - Migration scripts (`database/09_phone_email_validation.sql` and `sqlite-db.js`) sanitize existing data, set invalid legacy phones to `NULL`, and log them in `data_quality_issues`.
   - Real SMTP notifications (via `nodemailer`) and customer recall alerts run asynchronously after DB commit, using `notice_delivery` uniqueness checks so already-alerted customers are never messaged twice.

---

## 6. Results and Analysis

| Test / Scenario | Mechanism Verified | Observed Result |
|---|---|---|
| **FEFO Batch Allocation** | Transaction + `ORDER BY expiry_date ASC` | Earliest-expiring valid batch is consumed first; multi-batch split allocates remaining units seamlessly; insufficient stock aborts transaction cleanly. |
| **Expired Stock Protection** | `trg_sale_stock` (`BEFORE INSERT/UPDATE`) | Selling an expired batch is blocked at DB level with `ORA-20001: Expired batch cannot be sold`. |
| **Negative Stock & Ledger Integrity** | `CHECK (quantity_available >= 0)` & `trg_purchase_stock` | Attempting to sell more than available stock raises `ORA-20002`; deleting a purchase whose stock was sold raises `ORA-20004`. |
| **Automated Expiry Classification** | `generate_expiry_alerts` + `vw_near_expiry_batches` | Correctly classifies active stock into `EXPIRED` (`expiry_date < SYSDATE`) and `EXPIRING_SOON` (`<= 30 days`) and resolves cleared batches. |
| **Phone & Email Validation** | `validators.js` + SQLite/Oracle `CHECK`/triggers | Invalid phone `"8w9234242342342"` rejected with HTTP `400`; `"9876543210"` normalized to `+919876543210`. Legacy bad rows logged in `data_quality_issues`. |
| **Idempotent Customer Alerts** | `POST /api/safety-notices/:id/notify-customers` | First call dispatches to pending customers only; second call sends `0` and lists previously alerted customers in `skippedAlreadySentNames`. |
| **Automated Test Suite & Build** | `npm test` (Node test runner) & `npm run build` | **25/25 backend tests pass (0 fail)**; TypeScript + Vite production bundle compiles cleanly with 0 errors. |

### Analysis
- Separating `MEDICINE` (catalog) from `MEDICINE_BATCH` (stock lot) eliminates update/deletion anomalies and makes batch-level expiry tracking and recall traceability (`v_recall_customers`) possible in a single join path.
- Enforcing stock and subtotal rules inside database triggers guarantees data consistency even if records are modified outside the application API.
- Combining UI validation with backend/DB constraints prevents malformed contact data from entering invoices or breaking automated SMS/email alerts.

---

## 7. Outcome

Successfully designed, normalized (3NF), and implemented **MedLedger**, a full-stack Pharmacy Batch & Expiry Management System backed by relational constraints, triggers, views, stored procedures/functions, and ACID-compliant FEFO transactions. The system prevents expired or over-allocated sales, maintains an immutable purchase/sale audit ledger, validates customer and supplier contact details, and delivers idempotent expiry and safety recall notifications.
