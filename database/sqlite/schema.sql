-- Pharmacy Batch & Expiry Management System
-- SQLite Schema with equivalent tables, constraints, indexes, views, and triggers

PRAGMA foreign_keys = ON;

-- 1. Master Tables
CREATE TABLE IF NOT EXISTS category (
  category_id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS medicine (
  medicine_id INTEGER PRIMARY KEY AUTOINCREMENT,
  medicine_name TEXT NOT NULL,
  generic_name TEXT,
  dosage_form TEXT,
  strength TEXT,
  category_id INTEGER NOT NULL REFERENCES category(category_id),
  manufacturer TEXT,
  reorder_level INTEGER DEFAULT 10 NOT NULL CHECK (reorder_level >= 0)
);

CREATE TABLE IF NOT EXISTS supplier (
  supplier_id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_name TEXT NOT NULL UNIQUE,
  contact_person TEXT,
  phone TEXT,
  email TEXT UNIQUE,
  address TEXT
);

CREATE TABLE IF NOT EXISTS medicine_batch (
  batch_id INTEGER PRIMARY KEY AUTOINCREMENT,
  medicine_id INTEGER NOT NULL REFERENCES medicine(medicine_id),
  batch_number TEXT NOT NULL,
  manufacture_date TEXT,
  expiry_date TEXT NOT NULL,
  selling_price REAL NOT NULL CHECK (selling_price >= 0),
  quantity_available INTEGER DEFAULT 0 NOT NULL CHECK (quantity_available >= 0),
  CONSTRAINT uq_medicine_batch UNIQUE (medicine_id, batch_number),
  CONSTRAINT chk_batch_dates CHECK (manufacture_date IS NULL OR expiry_date > manufacture_date)
);

CREATE TABLE IF NOT EXISTS purchase (
  purchase_id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL REFERENCES supplier(supplier_id),
  purchase_date TEXT DEFAULT (DATE('now')) NOT NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  total_amount REAL DEFAULT 0 NOT NULL CHECK (total_amount >= 0)
);

CREATE TABLE IF NOT EXISTS purchase_item (
  purchase_item_id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchase(purchase_id),
  batch_id INTEGER NOT NULL REFERENCES medicine_batch(batch_id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  subtotal REAL NOT NULL CHECK (subtotal = ROUND(quantity * unit_price, 2)),
  CONSTRAINT uq_purchase_batch UNIQUE (purchase_id, batch_id)
);

CREATE TABLE IF NOT EXISTS customer (
  customer_id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_name TEXT NOT NULL,
  phone TEXT UNIQUE,
  email TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS sale (
  sale_id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER REFERENCES customer(customer_id),
  sale_date TEXT DEFAULT (DATE('now')) NOT NULL,
  payment_method TEXT DEFAULT 'CASH' NOT NULL CHECK (payment_method IN ('CASH','CARD','UPI','OTHER')),
  total_amount REAL DEFAULT 0 NOT NULL CHECK (total_amount >= 0)
);

CREATE TABLE IF NOT EXISTS sale_item (
  sale_item_id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sale(sale_id),
  batch_id INTEGER NOT NULL REFERENCES medicine_batch(batch_id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  subtotal REAL NOT NULL CHECK (subtotal = ROUND(quantity * unit_price, 2)),
  CONSTRAINT uq_sale_batch UNIQUE (sale_id, batch_id)
);

CREATE TABLE IF NOT EXISTS alert (
  alert_id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES medicine_batch(batch_id),
  alert_type TEXT NOT NULL CHECK (alert_type IN ('EXPIRING_SOON','EXPIRED')),
  alert_date TEXT DEFAULT (DATE('now')) NOT NULL,
  message TEXT,
  status TEXT DEFAULT 'ACTIVE' NOT NULL CHECK (status IN ('ACTIVE','RESOLVED'))
);

-- 2. Indexes
CREATE INDEX IF NOT EXISTS idx_batch_expiry ON medicine_batch(expiry_date);
CREATE INDEX IF NOT EXISTS idx_batch_medicine ON medicine_batch(medicine_id);
CREATE INDEX IF NOT EXISTS idx_purchase_supplier ON purchase(supplier_id);
CREATE INDEX IF NOT EXISTS idx_sale_customer ON sale(customer_id);

-- 3. Views
CREATE VIEW IF NOT EXISTS vw_current_inventory AS
SELECT m.medicine_id, m.medicine_name, m.manufacturer, m.reorder_level,
       b.batch_id, b.batch_number, b.expiry_date, b.selling_price, b.quantity_available
FROM medicine m
JOIN medicine_batch b ON b.medicine_id = m.medicine_id;

CREATE VIEW IF NOT EXISTS vw_near_expiry_batches AS
SELECT b.batch_id, m.medicine_name, b.batch_number, b.expiry_date, b.quantity_available
FROM medicine_batch b
JOIN medicine m ON m.medicine_id = b.medicine_id
WHERE b.expiry_date BETWEEN DATE('now') AND DATE('now', '+30 days')
  AND b.quantity_available > 0;

CREATE VIEW IF NOT EXISTS vw_expired_batches AS
SELECT b.batch_id, m.medicine_name, b.batch_number, b.expiry_date, b.quantity_available
FROM medicine_batch b
JOIN medicine m ON m.medicine_id = b.medicine_id
WHERE b.expiry_date < DATE('now')
  AND b.quantity_available > 0;

CREATE VIEW IF NOT EXISTS vw_low_stock_medicines AS
SELECT m.medicine_id, m.medicine_name, m.reorder_level,
       COALESCE(SUM(b.quantity_available), 0) AS total_stock
FROM medicine m
LEFT JOIN medicine_batch b ON b.medicine_id = m.medicine_id
GROUP BY m.medicine_id, m.medicine_name, m.reorder_level
HAVING COALESCE(SUM(b.quantity_available), 0) < m.reorder_level;

-- 4. Triggers

-- Trigger 4.1: Purchase stock sync (INSERT)
CREATE TRIGGER IF NOT EXISTS trg_purchase_stock_insert
AFTER INSERT ON purchase_item
FOR EACH ROW
BEGIN
  UPDATE medicine_batch
  SET quantity_available = quantity_available + NEW.quantity
  WHERE batch_id = NEW.batch_id;
END;

-- Trigger 4.2: Purchase stock sync (DELETE integrity check & deduct)
CREATE TRIGGER IF NOT EXISTS trg_purchase_stock_delete_check
BEFORE DELETE ON purchase_item
FOR EACH ROW
BEGIN
  SELECT CASE
    WHEN (SELECT quantity_available FROM medicine_batch WHERE batch_id = OLD.batch_id) < OLD.quantity
    THEN RAISE(ABORT, 'Purchase line cannot be deleted because some received stock has already been consumed')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_purchase_stock_delete
AFTER DELETE ON purchase_item
FOR EACH ROW
BEGIN
  UPDATE medicine_batch
  SET quantity_available = quantity_available - OLD.quantity
  WHERE batch_id = OLD.batch_id;
END;

-- Trigger 4.3: Purchase stock sync (UPDATE)
CREATE TRIGGER IF NOT EXISTS trg_purchase_stock_update_check
BEFORE UPDATE ON purchase_item
FOR EACH ROW
BEGIN
  SELECT CASE
    WHEN OLD.batch_id = NEW.batch_id AND ((SELECT quantity_available FROM medicine_batch WHERE batch_id = NEW.batch_id) + NEW.quantity - OLD.quantity) < 0
    THEN RAISE(ABORT, 'Purchase quantity cannot be reduced below stock already consumed')
    WHEN OLD.batch_id != NEW.batch_id AND (SELECT quantity_available FROM medicine_batch WHERE batch_id = OLD.batch_id) < OLD.quantity
    THEN RAISE(ABORT, 'Purchase batch cannot be changed because some received stock has already been consumed')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_purchase_stock_update
AFTER UPDATE ON purchase_item
FOR EACH ROW
BEGIN
  UPDATE medicine_batch
  SET quantity_available = quantity_available - OLD.quantity
  WHERE batch_id = OLD.batch_id;

  UPDATE medicine_batch
  SET quantity_available = quantity_available + NEW.quantity
  WHERE batch_id = NEW.batch_id;
END;

-- Trigger 4.4: Purchase header total synchronization
CREATE TRIGGER IF NOT EXISTS trg_purchase_total_insert
AFTER INSERT ON purchase_item
FOR EACH ROW
BEGIN
  UPDATE purchase SET total_amount = total_amount + NEW.subtotal WHERE purchase_id = NEW.purchase_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_purchase_total_delete
AFTER DELETE ON purchase_item
FOR EACH ROW
BEGIN
  UPDATE purchase SET total_amount = total_amount - OLD.subtotal WHERE purchase_id = OLD.purchase_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_purchase_total_update
AFTER UPDATE ON purchase_item
FOR EACH ROW
BEGIN
  UPDATE purchase SET total_amount = total_amount - OLD.subtotal + NEW.subtotal WHERE purchase_id = NEW.purchase_id;
END;

-- Trigger 4.5: Sale stock and expiry integrity (INSERT)
CREATE TRIGGER IF NOT EXISTS trg_sale_stock_insert_check
BEFORE INSERT ON sale_item
FOR EACH ROW
BEGIN
  SELECT CASE
    WHEN (SELECT expiry_date FROM medicine_batch WHERE batch_id = NEW.batch_id) < DATE('now')
    THEN RAISE(ABORT, 'Expired batch cannot be sold')
    WHEN (SELECT quantity_available FROM medicine_batch WHERE batch_id = NEW.batch_id) < NEW.quantity
    THEN RAISE(ABORT, 'Insufficient stock')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_sale_stock_insert
AFTER INSERT ON sale_item
FOR EACH ROW
BEGIN
  UPDATE medicine_batch
  SET quantity_available = quantity_available - NEW.quantity
  WHERE batch_id = NEW.batch_id;
END;

-- Trigger 4.6: Sale stock sync (DELETE)
CREATE TRIGGER IF NOT EXISTS trg_sale_stock_delete
AFTER DELETE ON sale_item
FOR EACH ROW
BEGIN
  UPDATE medicine_batch
  SET quantity_available = quantity_available + OLD.quantity
  WHERE batch_id = OLD.batch_id;
END;

-- Trigger 4.7: Sale stock sync (UPDATE)
CREATE TRIGGER IF NOT EXISTS trg_sale_stock_update_check
BEFORE UPDATE ON sale_item
FOR EACH ROW
BEGIN
  SELECT CASE
    WHEN (SELECT expiry_date FROM medicine_batch WHERE batch_id = NEW.batch_id) < DATE('now')
    THEN RAISE(ABORT, 'Expired batch cannot be sold')
    WHEN OLD.batch_id = NEW.batch_id AND ((SELECT quantity_available FROM medicine_batch WHERE batch_id = NEW.batch_id) + OLD.quantity) < NEW.quantity
    THEN RAISE(ABORT, 'Insufficient stock')
    WHEN OLD.batch_id != NEW.batch_id AND (SELECT quantity_available FROM medicine_batch WHERE batch_id = NEW.batch_id) < NEW.quantity
    THEN RAISE(ABORT, 'Insufficient stock')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_sale_stock_update
AFTER UPDATE ON sale_item
FOR EACH ROW
BEGIN
  UPDATE medicine_batch
  SET quantity_available = quantity_available + OLD.quantity
  WHERE batch_id = OLD.batch_id;

  UPDATE medicine_batch
  SET quantity_available = quantity_available - NEW.quantity
  WHERE batch_id = NEW.batch_id;
END;

-- Trigger 4.8: Sale header total synchronization
CREATE TRIGGER IF NOT EXISTS trg_sale_total_insert
AFTER INSERT ON sale_item
FOR EACH ROW
BEGIN
  UPDATE sale SET total_amount = total_amount + NEW.subtotal WHERE sale_id = NEW.sale_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_sale_total_delete
AFTER DELETE ON sale_item
FOR EACH ROW
BEGIN
  UPDATE sale SET total_amount = total_amount - OLD.subtotal WHERE sale_id = OLD.sale_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_sale_total_update
AFTER UPDATE ON sale_item
FOR EACH ROW
BEGIN
  UPDATE sale SET total_amount = total_amount - OLD.subtotal + NEW.subtotal WHERE sale_id = NEW.sale_id;
END;
