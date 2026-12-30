-- ====================================================================
-- MedLedger Phase 2: Supplier to Shop Report (SQLite)
-- ====================================================================

PRAGMA foreign_keys = ON;

-- 1. View: v_supplier_report
-- Aggregates purchases, quantities, amounts billed, payments made, and balances
-- per supplier and per store.
CREATE VIEW IF NOT EXISTS v_supplier_report AS
SELECT
  s.supplier_id,
  s.supplier_name,
  s.contact_person,
  s.phone AS supplier_phone,
  s.email AS supplier_email,
  COALESCE(p.store_id, 1) AS store_id,
  COALESCE(st.store_name, 'MedLedger Central Pharmacy') AS store_name,
  COUNT(DISTINCT p.purchase_id) AS total_purchases,
  COALESCE(SUM(pq.total_qty), 0) AS total_quantity,
  ROUND(COALESCE(SUM(p.total_amount), 0), 2) AS total_billed,
  ROUND(COALESCE(SUM(ps.paid_amount), 0), 2) AS amount_paid,
  ROUND(COALESCE(SUM(ps.outstanding_amount), 0), 2) AS outstanding_balance,
  MAX(p.purchase_date) AS last_delivery_date
FROM supplier s
JOIN purchase p ON p.supplier_id = s.supplier_id
LEFT JOIN stores st ON st.store_id = p.store_id
LEFT JOIN (
  SELECT purchase_id, SUM(quantity) AS total_qty
  FROM purchase_item
  GROUP BY purchase_id
) pq ON pq.purchase_id = p.purchase_id
LEFT JOIN v_purchase_payment_summary ps ON ps.purchase_id = p.purchase_id
GROUP BY s.supplier_id, s.supplier_name, s.contact_person, s.phone, s.email, COALESCE(p.store_id, 1), COALESCE(st.store_name, 'MedLedger Central Pharmacy');

-- 2. View: v_supplier_purchase_detail
-- Detail view for drill-down to individual purchase receipts
CREATE VIEW IF NOT EXISTS v_supplier_purchase_detail AS
SELECT
  p.purchase_id,
  p.invoice_number,
  p.purchase_date,
  p.supplier_id,
  s.supplier_name,
  p.store_id,
  st.store_name,
  p.shopkeeper_id,
  sk.name AS shopkeeper_name,
  pi.purchase_item_id,
  pi.batch_id,
  b.batch_number,
  m.medicine_id,
  m.medicine_name,
  pi.quantity,
  pi.unit_price,
  pi.subtotal,
  p.total_amount AS invoice_total,
  COALESCE(ps.paid_amount, 0) AS paid_amount,
  COALESCE(ps.outstanding_amount, p.total_amount) AS outstanding_amount,
  COALESCE(ps.payment_status, 'DUE') AS payment_status
FROM purchase p
JOIN supplier s ON s.supplier_id = p.supplier_id
JOIN purchase_item pi ON pi.purchase_id = p.purchase_id
JOIN medicine_batch b ON b.batch_id = pi.batch_id
JOIN medicine m ON m.medicine_id = b.medicine_id
LEFT JOIN stores st ON st.store_id = p.store_id
LEFT JOIN shopkeepers sk ON sk.shopkeeper_id = p.shopkeeper_id
LEFT JOIN v_purchase_payment_summary ps ON ps.purchase_id = p.purchase_id;
