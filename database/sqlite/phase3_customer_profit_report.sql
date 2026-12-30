-- ====================================================================
-- MedLedger Phase 3: Shop to Customer Report & Profit Analysis (SQLite)
-- ====================================================================

PRAGMA foreign_keys = ON;

-- 1. View: v_customer_report
-- Aggregates sales, units, amounts billed, payments received, and outstanding credit
-- per customer and per store.
CREATE VIEW IF NOT EXISTS v_customer_report AS
SELECT
  c.customer_id,
  COALESCE(c.customer_name, 'Walk-in Customer') AS customer_name,
  c.phone AS customer_phone,
  c.email AS customer_email,
  COALESCE(s.store_id, 1) AS store_id,
  COALESCE(st.store_name, 'MedLedger Central Pharmacy') AS store_name,
  COUNT(DISTINCT s.sale_id) AS total_sales,
  COALESCE(SUM(sq.total_qty), 0) AS total_quantity,
  ROUND(COALESCE(SUM(s.total_amount), 0), 2) AS total_billed,
  ROUND(COALESCE(SUM(sp.paid_amount), 0), 2) AS amount_received,
  ROUND(COALESCE(SUM(sp.outstanding_amount), 0), 2) AS outstanding_credit,
  MAX(s.sale_date) AS last_purchase_date
FROM sale s
LEFT JOIN customer c ON c.customer_id = s.customer_id
LEFT JOIN stores st ON st.store_id = s.store_id
LEFT JOIN (
  SELECT sale_id, SUM(quantity) AS total_qty
  FROM sale_item
  GROUP BY sale_id
) sq ON sq.sale_id = s.sale_id
LEFT JOIN v_sale_payment_summary sp ON sp.sale_id = s.sale_id
GROUP BY c.customer_id, COALESCE(c.customer_name, 'Walk-in Customer'), c.phone, c.email, COALESCE(s.store_id, 1), COALESCE(st.store_name, 'MedLedger Central Pharmacy');

-- 2. View: v_customer_sale_detail
-- Detail view for drill-down to individual customer sales
CREATE VIEW IF NOT EXISTS v_customer_sale_detail AS
SELECT
  s.sale_id,
  s.sale_date,
  s.payment_method,
  s.customer_id,
  COALESCE(c.customer_name, 'Walk-in Customer') AS customer_name,
  c.phone AS customer_phone,
  s.store_id,
  st.store_name,
  s.shopkeeper_id,
  sk.name AS shopkeeper_name,
  si.sale_item_id,
  si.batch_id,
  b.batch_number,
  b.expiry_date,
  m.medicine_id,
  m.medicine_name,
  si.quantity,
  si.unit_price,
  si.subtotal,
  s.total_amount AS sale_total,
  COALESCE(sp.paid_amount, 0) AS paid_amount,
  COALESCE(sp.outstanding_amount, s.total_amount) AS outstanding_amount,
  COALESCE(sp.payment_status, 'DUE') AS payment_status
FROM sale s
LEFT JOIN customer c ON c.customer_id = s.customer_id
JOIN sale_item si ON si.sale_id = s.sale_id
JOIN medicine_batch b ON b.batch_id = si.batch_id
JOIN medicine m ON m.medicine_id = b.medicine_id
LEFT JOIN stores st ON st.store_id = s.store_id
LEFT JOIN shopkeepers sk ON sk.shopkeeper_id = s.shopkeeper_id
LEFT JOIN v_sale_payment_summary sp ON sp.sale_id = s.sale_id;

-- 3. View: v_profit_report
-- Calculates gross profit and margins per medicine and batch.
-- Cost price is derived from purchase_item.unit_price joined via batch.
CREATE VIEW IF NOT EXISTS v_profit_report AS
SELECT
  m.medicine_id,
  m.medicine_name,
  m.generic_name,
  cat.category_name,
  COALESCE(s.store_id, 1) AS store_id,
  COALESCE(st.store_name, 'MedLedger Central Pharmacy') AS store_name,
  SUM(si.quantity) AS units_sold,
  ROUND(SUM(si.subtotal), 2) AS total_revenue,
  ROUND(SUM(si.quantity * COALESCE(bc.unit_cost, b.selling_price * 0.7)), 2) AS total_cost,
  ROUND(SUM(si.subtotal) - SUM(si.quantity * COALESCE(bc.unit_cost, b.selling_price * 0.7)), 2) AS net_profit,
  CASE
    WHEN SUM(si.subtotal) > 0 THEN
      ROUND(((SUM(si.subtotal) - SUM(si.quantity * COALESCE(bc.unit_cost, b.selling_price * 0.7))) / SUM(si.subtotal)) * 100.0, 1)
    ELSE 0
  END AS profit_margin_pct,
  ROUND(SUM(si.subtotal) / SUM(si.quantity), 2) AS avg_selling_price,
  ROUND(SUM(si.quantity * COALESCE(bc.unit_cost, b.selling_price * 0.7)) / SUM(si.quantity), 2) AS avg_cost_price
FROM sale_item si
JOIN sale s ON s.sale_id = si.sale_id
JOIN medicine_batch b ON b.batch_id = si.batch_id
JOIN medicine m ON m.medicine_id = b.medicine_id
JOIN category cat ON cat.category_id = m.category_id
LEFT JOIN stores st ON st.store_id = s.store_id
LEFT JOIN (
  SELECT batch_id, ROUND(CAST(SUM(subtotal) AS REAL) / SUM(quantity), 2) AS unit_cost
  FROM purchase_item
  GROUP BY batch_id
) bc ON bc.batch_id = b.batch_id
GROUP BY m.medicine_id, m.medicine_name, m.generic_name, cat.category_name, COALESCE(s.store_id, 1), COALESCE(st.store_name, 'MedLedger Central Pharmacy');
