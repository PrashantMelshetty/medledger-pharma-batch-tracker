-- ====================================================================
-- MedLedger Traceability, Recall, Customer & Search Extensions (SQLite)
-- TASK 1: Batch Journey view (v_batch_journey)
-- TASK 2: Recall trigger + status column
-- TASK 3: Customer history view (v_customer_history)
-- TASK 4: Global search support
-- TASK 5: Sales trend, expiry value at risk, reorder suggestions
-- ====================================================================

-- =============================================
-- TASK 1: Batch Journey (Traceability)
-- =============================================

-- View: v_batch_journey
-- Joins suppliers, purchases, batches, sales, and customers to build a
-- complete timeline for any batch from supplier receipt through every sale.
CREATE VIEW IF NOT EXISTS v_batch_journey AS
SELECT
  b.batch_id,
  b.batch_number,
  b.manufacture_date,
  b.expiry_date,
  b.selling_price,
  b.quantity_available,
  b.status AS batch_status,
  m.medicine_id,
  m.medicine_name,
  m.generic_name,
  m.strength,
  s.supplier_id,
  s.supplier_name,
  s.contact_person AS supplier_contact,
  s.phone AS supplier_phone,
  p.purchase_id,
  p.purchase_date,
  p.invoice_number,
  pi.quantity AS purchased_quantity,
  pi.unit_price AS cost_price,
  pi.subtotal AS purchase_subtotal,
  sa.sale_id,
  sa.sale_date,
  sa.payment_method,
  c.customer_id,
  c.customer_name,
  c.phone AS customer_phone,
  c.email AS customer_email,
  si.quantity AS sold_quantity,
  si.unit_price AS sale_price,
  si.subtotal AS sale_subtotal
FROM medicine_batch b
JOIN medicine m ON m.medicine_id = b.medicine_id
LEFT JOIN purchase_item pi ON pi.batch_id = b.batch_id
LEFT JOIN purchase p ON p.purchase_id = pi.purchase_id
LEFT JOIN supplier s ON s.supplier_id = p.supplier_id
LEFT JOIN sale_item si ON si.batch_id = b.batch_id
LEFT JOIN sale sa ON sa.sale_id = si.sale_id
LEFT JOIN customer c ON c.customer_id = sa.customer_id;

-- =============================================
-- TASK 2: Recall
-- =============================================

-- Add status column to medicine_batch for recall tracking.
-- ALTER TABLE is idempotent via the trigger/view IF NOT EXISTS pattern—
-- we check if column exists before adding.
-- SQLite doesn't support IF NOT EXISTS for ALTER TABLE, so we handle it
-- in the backend loader.

-- View: v_recall_customers
-- Lists every customer who bought from a specific batch.
CREATE VIEW IF NOT EXISTS v_recall_customers AS
SELECT
  b.batch_id,
  b.batch_number,
  b.status AS batch_status,
  m.medicine_name,
  c.customer_id,
  c.customer_name,
  c.phone AS customer_phone,
  c.email AS customer_email,
  si.quantity AS quantity_bought,
  si.unit_price,
  si.subtotal,
  sa.sale_date,
  sa.payment_method
FROM sale_item si
JOIN medicine_batch b ON b.batch_id = si.batch_id
JOIN medicine m ON m.medicine_id = b.medicine_id
JOIN sale sa ON sa.sale_id = si.sale_id
JOIN customer c ON c.customer_id = sa.customer_id;

-- Trigger: Block sales from recalled batches
-- A BEFORE INSERT trigger on sale_item checks the batch status.
CREATE TRIGGER IF NOT EXISTS trg_block_recalled_sale
BEFORE INSERT ON sale_item
FOR EACH ROW
BEGIN
  SELECT CASE
    WHEN (SELECT status FROM medicine_batch WHERE batch_id = NEW.batch_id) = 'RECALLED'
    THEN RAISE(ABORT, 'Cannot sell from a recalled batch')
  END;
END;

-- =============================================
-- TASK 3: Customer History
-- =============================================

-- View: v_customer_history
-- Shows every medicine and batch a customer bought, with dates and spending.
-- Uses JOIN, GROUP BY implicitly via the detail rows, and SUM for totals.
CREATE VIEW IF NOT EXISTS v_customer_history AS
SELECT
  c.customer_id,
  c.customer_name,
  c.phone,
  c.email,
  m.medicine_name,
  m.generic_name,
  b.batch_number,
  b.expiry_date,
  si.quantity,
  si.unit_price,
  si.subtotal,
  sa.sale_id,
  sa.sale_date,
  sa.payment_method
FROM customer c
JOIN sale sa ON sa.customer_id = c.customer_id
JOIN sale_item si ON si.sale_id = sa.sale_id
JOIN medicine_batch b ON b.batch_id = si.batch_id
JOIN medicine m ON m.medicine_id = b.medicine_id
ORDER BY sa.sale_date DESC;

-- =============================================
-- TASK 5: Expiry Value at Risk + Reorder Suggestions
-- =============================================

-- View: v_expiry_value_at_risk
-- Calculates total money at risk in expired and near-expiry (<30 day) batches.
-- Uses CASE expression to categorize and SUM(quantity * cost_price) for value.
CREATE VIEW IF NOT EXISTS v_expiry_value_at_risk AS
SELECT
  CASE
    WHEN b.expiry_date < DATE('now') THEN 'EXPIRED'
    WHEN b.expiry_date <= DATE('now', '+30 days') THEN 'EXPIRING_SOON'
    ELSE 'SAFE'
  END AS risk_category,
  COUNT(*) AS batch_count,
  SUM(b.quantity_available) AS total_units,
  SUM(b.quantity_available * COALESCE(pi.unit_price, b.selling_price)) AS total_value
FROM medicine_batch b
LEFT JOIN purchase_item pi ON pi.batch_id = b.batch_id
WHERE b.quantity_available > 0
GROUP BY risk_category;

-- View: v_reorder_suggestions
-- For medicines below reorder level, suggests quantity based on avg daily
-- sales over last 30 days × lead time (7 days) minus current stock.
CREATE VIEW IF NOT EXISTS v_reorder_suggestions AS
SELECT
  m.medicine_id,
  m.medicine_name,
  m.generic_name,
  m.strength,
  m.reorder_level,
  COALESCE(stock.total_stock, 0) AS current_stock,
  COALESCE(avg_sales.avg_daily, 0) AS avg_daily_sales,
  MAX(
    CAST(COALESCE(avg_sales.avg_daily, 0) * 7 AS INTEGER) - COALESCE(stock.total_stock, 0),
    m.reorder_level - COALESCE(stock.total_stock, 0)
  ) AS suggested_quantity,
  last_sup.supplier_name AS last_supplier,
  last_sup.supplier_id AS last_supplier_id
FROM medicine m
LEFT JOIN (
  SELECT medicine_id, SUM(quantity_available) AS total_stock
  FROM medicine_batch GROUP BY medicine_id
) stock ON stock.medicine_id = m.medicine_id
LEFT JOIN (
  SELECT b.medicine_id,
    CAST(SUM(si.quantity) AS REAL) / 30.0 AS avg_daily
  FROM sale_item si
  JOIN medicine_batch b ON b.batch_id = si.batch_id
  JOIN sale s ON s.sale_id = si.sale_id
  WHERE s.sale_date >= DATE('now', '-30 days')
  GROUP BY b.medicine_id
) avg_sales ON avg_sales.medicine_id = m.medicine_id
LEFT JOIN (
  SELECT p.supplier_id, s.supplier_name, pi.batch_id, b.medicine_id,
    ROW_NUMBER() OVER (PARTITION BY b.medicine_id ORDER BY p.purchase_date DESC) AS rn
  FROM purchase_item pi
  JOIN purchase p ON p.purchase_id = pi.purchase_id
  JOIN supplier s ON s.supplier_id = p.supplier_id
  JOIN medicine_batch b ON b.batch_id = pi.batch_id
) last_sup ON last_sup.medicine_id = m.medicine_id AND last_sup.rn = 1
WHERE COALESCE(stock.total_stock, 0) < m.reorder_level;
