-- ====================================================================
-- MedLedger Phase 1: Stores, Shopkeepers, and Payments (SQLite)
-- ====================================================================

PRAGMA foreign_keys = ON;

-- 1. Stores Table
CREATE TABLE IF NOT EXISTS stores (
  store_id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_name TEXT NOT NULL,
  address TEXT,
  gstin TEXT UNIQUE
);

-- 2. Shopkeepers Table
CREATE TABLE IF NOT EXISTS shopkeepers (
  shopkeeper_id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'PHARMACIST')),
  store_id INTEGER NOT NULL REFERENCES stores(store_id)
);

-- 3. Supplier Payments (Payments made to suppliers for purchase receipts)
CREATE TABLE IF NOT EXISTS supplier_payments (
  payment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchase(purchase_id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount > 0),
  payment_date TEXT DEFAULT (DATE('now')) NOT NULL,
  payment_mode TEXT NOT NULL CHECK (payment_mode IN ('CASH', 'BANK_TRANSFER', 'UPI', 'CHEQUE')),
  notes TEXT
);

-- 4. Customer Payments (Payments received from customers for sales)
CREATE TABLE IF NOT EXISTS customer_payments (
  payment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sale(sale_id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount > 0),
  payment_date TEXT DEFAULT (DATE('now')) NOT NULL,
  payment_mode TEXT NOT NULL CHECK (payment_mode IN ('CASH', 'CARD', 'UPI', 'OTHER')),
  notes TEXT
);

-- 5. Seed Stores (2 stores)
INSERT OR IGNORE INTO stores (store_id, store_name, address, gstin) VALUES
(1, 'MedLedger Central Pharmacy', '12 Hospital Road, MG Circle, Bengaluru - 560001', '29AABCU9603R1ZM'),
(2, 'MedLedger Express Care', '45 North Extension, Indiranagar, Bengaluru - 560038', '29AABCU9603R2ZN');

-- 6. Seed Shopkeepers (3 shopkeepers across the 2 stores)
INSERT OR IGNORE INTO shopkeepers (shopkeeper_id, name, phone, role, store_id) VALUES
(1, 'Rajesh Sharma', '9845012345', 'OWNER', 1),
(2, 'Pooja Verma', '9845067890', 'PHARMACIST', 1),
(3, 'Karthik Rao', '9845098765', 'PHARMACIST', 2);

-- 7. Backfill existing purchases and sales with store_id and shopkeeper_id
UPDATE purchase SET store_id = 1, shopkeeper_id = 1 WHERE store_id IS NULL AND purchase_id % 2 = 1;
UPDATE purchase SET store_id = 2, shopkeeper_id = 3 WHERE store_id IS NULL;

UPDATE sale SET store_id = 1, shopkeeper_id = 2 WHERE store_id IS NULL AND sale_id % 2 = 1;
UPDATE sale SET store_id = 2, shopkeeper_id = 3 WHERE store_id IS NULL;

-- 8. Backfill gst_percent on medicine
UPDATE medicine SET gst_percent = 5.0 WHERE gst_percent IS NULL AND category_id = (SELECT category_id FROM category WHERE category_name = 'Hormone');
UPDATE medicine SET gst_percent = 12.0 WHERE gst_percent IS NULL;

-- 9. Views for Payment Summaries
CREATE VIEW IF NOT EXISTS v_purchase_payment_summary AS
SELECT
  p.purchase_id,
  COALESCE(SUM(sp.amount), 0) AS paid_amount,
  ROUND(p.total_amount - COALESCE(SUM(sp.amount), 0), 2) AS outstanding_amount,
  CASE
    WHEN COALESCE(SUM(sp.amount), 0) >= p.total_amount AND p.total_amount > 0 THEN 'PAID'
    WHEN COALESCE(SUM(sp.amount), 0) > 0 THEN 'PARTIAL'
    ELSE 'DUE'
  END AS payment_status
FROM purchase p
LEFT JOIN supplier_payments sp ON sp.purchase_id = p.purchase_id
GROUP BY p.purchase_id;

CREATE VIEW IF NOT EXISTS v_sale_payment_summary AS
SELECT
  s.sale_id,
  COALESCE(SUM(cp.amount), 0) AS paid_amount,
  ROUND(s.total_amount - COALESCE(SUM(cp.amount), 0), 2) AS outstanding_amount,
  CASE
    WHEN COALESCE(SUM(cp.amount), 0) >= s.total_amount AND s.total_amount > 0 THEN 'PAID'
    WHEN COALESCE(SUM(cp.amount), 0) > 0 THEN 'PARTIAL'
    ELSE 'DUE'
  END AS payment_status
FROM sale s
LEFT JOIN customer_payments cp ON cp.sale_id = s.sale_id
GROUP BY s.sale_id;

-- 10. Seed Initial Payments for existing purchases and sales
INSERT OR IGNORE INTO supplier_payments (payment_id, purchase_id, amount, payment_date, payment_mode, notes)
VALUES (1, 1, 600, DATE('now', '-24 days'), 'BANK_TRANSFER', 'Full settlement on delivery');

INSERT OR IGNORE INTO supplier_payments (payment_id, purchase_id, amount, payment_date, payment_mode, notes)
VALUES (2, 2, 200, DATE('now', '-17 days'), 'UPI', 'Part payment on invoice');

INSERT OR IGNORE INTO supplier_payments (payment_id, purchase_id, amount, payment_date, payment_mode, notes)
VALUES (3, 4, 15000, DATE('now', '-10 days'), 'BANK_TRANSFER', 'Advance paid');

INSERT OR IGNORE INTO supplier_payments (payment_id, purchase_id, amount, payment_date, payment_mode, notes)
VALUES (4, 5, 450, DATE('now', '-7 days'), 'CHEQUE', 'Cheque cleared');

INSERT OR IGNORE INTO customer_payments (payment_id, sale_id, amount, payment_date, payment_mode, notes)
VALUES (1, 1, 40, DATE('now', '-2 days'), 'CASH', 'Cash counter receipt');

INSERT OR IGNORE INTO customer_payments (payment_id, sale_id, amount, payment_date, payment_mode, notes)
VALUES (2, 2, 30, DATE('now', '-1 days'), 'UPI', 'UPI transaction');
