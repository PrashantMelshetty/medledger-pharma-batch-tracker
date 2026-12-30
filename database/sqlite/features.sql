-- ====================================================================
-- MedLedger Feature Extensions (SQLite)
-- Feature 1: Audit Log Table, Triggers, and Activity View
-- ====================================================================

-- 1. Audit Log Table
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  record_id INTEGER NOT NULL,
  old_value TEXT,
  new_value TEXT,
  changed_at TEXT DEFAULT (DATETIME('now')) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_table_action ON audit_log(table_name, action);
CREATE INDEX IF NOT EXISTS idx_audit_changed_at ON audit_log(changed_at DESC);

-- 2. Audit Triggers on medicine_batch (Batches & Stock)
CREATE TRIGGER IF NOT EXISTS trg_audit_batch_insert
AFTER INSERT ON medicine_batch
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'medicine_batch',
    'INSERT',
    NEW.batch_id,
    NULL,
    json_object(
      'batch_number', NEW.batch_number,
      'quantity_available', NEW.quantity_available,
      'selling_price', NEW.selling_price,
      'expiry_date', NEW.expiry_date
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_batch_update
AFTER UPDATE ON medicine_batch
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'medicine_batch',
    'UPDATE',
    NEW.batch_id,
    json_object(
      'batch_number', OLD.batch_number,
      'quantity_available', OLD.quantity_available,
      'selling_price', OLD.selling_price,
      'expiry_date', OLD.expiry_date
    ),
    json_object(
      'batch_number', NEW.batch_number,
      'quantity_available', NEW.quantity_available,
      'selling_price', NEW.selling_price,
      'expiry_date', NEW.expiry_date
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_batch_delete
AFTER DELETE ON medicine_batch
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'medicine_batch',
    'DELETE',
    OLD.batch_id,
    json_object(
      'batch_number', OLD.batch_number,
      'quantity_available', OLD.quantity_available,
      'selling_price', OLD.selling_price,
      'expiry_date', OLD.expiry_date
    ),
    NULL
  );
END;

-- 3. Audit Triggers on sale (Sales)
CREATE TRIGGER IF NOT EXISTS trg_audit_sale_insert
AFTER INSERT ON sale
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'sale',
    'INSERT',
    NEW.sale_id,
    NULL,
    json_object(
      'customer_id', NEW.customer_id,
      'payment_method', NEW.payment_method,
      'total_amount', NEW.total_amount,
      'sale_date', NEW.sale_date
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_sale_update
AFTER UPDATE ON sale
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'sale',
    'UPDATE',
    NEW.sale_id,
    json_object(
      'customer_id', OLD.customer_id,
      'payment_method', OLD.payment_method,
      'total_amount', OLD.total_amount,
      'sale_date', OLD.sale_date
    ),
    json_object(
      'customer_id', NEW.customer_id,
      'payment_method', NEW.payment_method,
      'total_amount', NEW.total_amount,
      'sale_date', NEW.sale_date
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_sale_delete
AFTER DELETE ON sale
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'sale',
    'DELETE',
    OLD.sale_id,
    json_object(
      'customer_id', OLD.customer_id,
      'payment_method', OLD.payment_method,
      'total_amount', OLD.total_amount,
      'sale_date', OLD.sale_date
    ),
    NULL
  );
END;

-- 4. Audit Triggers on purchase (Purchases)
CREATE TRIGGER IF NOT EXISTS trg_audit_purchase_insert
AFTER INSERT ON purchase
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'purchase',
    'INSERT',
    NEW.purchase_id,
    NULL,
    json_object(
      'supplier_id', NEW.supplier_id,
      'invoice_number', NEW.invoice_number,
      'total_amount', NEW.total_amount,
      'purchase_date', NEW.purchase_date
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_purchase_update
AFTER UPDATE ON purchase
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'purchase',
    'UPDATE',
    NEW.purchase_id,
    json_object(
      'supplier_id', OLD.supplier_id,
      'invoice_number', OLD.invoice_number,
      'total_amount', OLD.total_amount,
      'purchase_date', OLD.purchase_date
    ),
    json_object(
      'supplier_id', NEW.supplier_id,
      'invoice_number', NEW.invoice_number,
      'total_amount', NEW.total_amount,
      'purchase_date', NEW.purchase_date
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_purchase_delete
AFTER DELETE ON purchase
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
  VALUES (
    'purchase',
    'DELETE',
    OLD.purchase_id,
    json_object(
      'supplier_id', OLD.supplier_id,
      'invoice_number', OLD.invoice_number,
      'total_amount', OLD.total_amount,
      'purchase_date', OLD.purchase_date
    ),
    NULL
  );
END;

-- 5. Audit Activity Reporting View
CREATE VIEW IF NOT EXISTS vw_audit_activity AS
SELECT
  a.id,
  a.table_name,
  a.action,
  a.record_id,
  a.old_value,
  a.new_value,
  a.changed_at,
  CASE a.table_name
    WHEN 'medicine_batch' THEN 'Stock & Batches'
    WHEN 'sale' THEN 'Sales Ledger'
    WHEN 'purchase' THEN 'Purchase Receipts'
    ELSE a.table_name
  END AS entity_name
FROM audit_log a
ORDER BY a.id DESC;
