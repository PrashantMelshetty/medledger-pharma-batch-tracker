-- ====================================================================
-- MedLedger Phase 5: Safety and Pharmacy Features (SQLite)
-- ====================================================================

PRAGMA foreign_keys = ON;

-- 1. Extend medicine table with salt, scheduled flag, and schedule type
-- Note: sqlite-db.js loader checks and adds columns safely before running this script.

-- 2. Seed salts and scheduled classifications for existing medicines
UPDATE medicine SET salt = 'Paracetamol', is_scheduled = 0, schedule_type = 'OTC' WHERE medicine_id = 1;
UPDATE medicine SET salt = 'Amoxicillin', is_scheduled = 1, schedule_type = 'SCHEDULE_H' WHERE medicine_id = 2;
UPDATE medicine SET salt = 'Cetirizine', is_scheduled = 0, schedule_type = 'OTC' WHERE medicine_id = 3;
UPDATE medicine SET salt = 'Insulin Glargine', is_scheduled = 1, schedule_type = 'SCHEDULE_G' WHERE medicine_id = 4;
UPDATE medicine SET salt = 'Pantoprazole', is_scheduled = 0, schedule_type = 'OTC' WHERE medicine_id = 5;

-- 3. Seed alternative brand medicines sharing the same active salts for substitute recommendations
INSERT OR IGNORE INTO medicine (medicine_id, medicine_name, generic_name, dosage_form, strength, category_id, manufacturer, reorder_level, gst_percent, salt, is_scheduled, schedule_type)
VALUES
  (6, 'Dolo 500mg', 'Paracetamol', 'Tablet', '500mg', 1, 'Micro Labs', 20, 12.0, 'Paracetamol', 0, 'OTC'),
  (7, 'Crocin Advance', 'Paracetamol', 'Tablet', '500mg', 1, 'GSK Healthcare', 25, 12.0, 'Paracetamol', 0, 'OTC'),
  (8, 'Mox 250mg', 'Amoxicillin', 'Capsule', '250mg', 2, 'Sun Pharma', 15, 12.0, 'Amoxicillin', 1, 'SCHEDULE_H'),
  (9, 'Alatrol 10mg', 'Cetirizine', 'Tablet', '10mg', 3, 'Square Pharma', 20, 12.0, 'Cetirizine', 0, 'OTC'),
  (10, 'Pan 40mg', 'Pantoprazole', 'Tablet', '40mg', 5, 'Alkem Labs', 30, 12.0, 'Pantoprazole', 0, 'OTC');

-- Seed batches for the alternative medicines so substitutes have real available stock
INSERT OR IGNORE INTO medicine_batch (batch_id, medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available, status)
VALUES
  (11, 6, 'DLO-X1', '2026-01-10', '2027-12-31', 2.20, 80, 'ACTIVE'),
  (12, 7, 'CRC-A1', '2026-02-15', '2028-02-15', 2.50, 60, 'ACTIVE'),
  (13, 8, 'MOX-S1', '2026-03-01', '2027-09-30', 11.50, 40, 'ACTIVE'),
  (14, 9, 'ALT-C1', '2026-01-20', '2028-01-20', 3.20, 75, 'ACTIVE'),
  (15, 10, 'PAN-K1', '2026-02-01', '2027-11-30', 10.00, 50, 'ACTIVE');

-- Link batches to central store receipts for pricing integrity
INSERT OR IGNORE INTO purchase (purchase_id, supplier_id, purchase_date, invoice_number, total_amount, store_id, shopkeeper_id)
VALUES (101, 1, '2026-11-01', 'INV-ALT-101', 176.0, 1, 1);

INSERT OR IGNORE INTO purchase_item (purchase_item_id, purchase_id, batch_id, quantity, unit_price, subtotal)
VALUES (101, 101, 11, 80, 1.40, 112.0);

-- 4. View: v_drug_substitutes
-- Suggests in-stock alternative medicines that share the identical salt/composition
DROP VIEW IF EXISTS v_drug_substitutes;
CREATE VIEW v_drug_substitutes AS
SELECT
  m.medicine_id,
  m.medicine_name,
  m.salt,
  sub.medicine_id AS substitute_medicine_id,
  sub.medicine_name AS substitute_name,
  sub.generic_name AS substitute_generic,
  sub.dosage_form AS substitute_dosage,
  sub.strength AS substitute_strength,
  sub.is_scheduled AS substitute_is_scheduled,
  sub.schedule_type AS substitute_schedule_type,
  cat.category_name,
  COALESCE(stk.available_stock, 0) AS available_stock,
  COALESCE(stk.selling_price, 0) AS selling_price
FROM medicine m
JOIN medicine sub ON sub.salt = m.salt AND sub.medicine_id != m.medicine_id
JOIN category cat ON cat.category_id = sub.category_id
LEFT JOIN (
  SELECT
    medicine_id,
    SUM(quantity_available) AS available_stock,
    MIN(selling_price) AS selling_price
  FROM medicine_batch
  WHERE quantity_available > 0
    AND expiry_date >= DATE('now')
    AND (status IS NULL OR status = 'ACTIVE')
  GROUP BY medicine_id
) stk ON stk.medicine_id = sub.medicine_id
WHERE m.salt IS NOT NULL;

-- 5. View: v_gst_invoice_lines
-- Detailed GST line-item breakdowns including batch, expiry, HSN/category, GST split
DROP VIEW IF EXISTS v_gst_invoice_lines;
CREATE VIEW v_gst_invoice_lines AS
SELECT
  si.sale_item_id,
  si.sale_id,
  s.sale_date,
  s.store_id,
  st.store_name,
  st.address AS store_address,
  st.gstin AS store_gstin,
  s.shopkeeper_id,
  sk.name AS shopkeeper_name,
  s.customer_id,
  COALESCE(c.customer_name, 'Walk-in Customer') AS customer_name,
  c.phone AS customer_phone,
  c.email AS customer_email,
  s.doctor_name,
  s.prescription_number,
  m.medicine_id,
  m.medicine_name,
  m.generic_name,
  m.dosage_form,
  m.strength,
  m.is_scheduled,
  m.schedule_type,
  b.batch_id,
  b.batch_number,
  b.expiry_date,
  si.quantity,
  si.unit_price,
  si.subtotal AS line_total,
  COALESCE(m.gst_percent, 12.0) AS gst_percent,
  ROUND(si.subtotal / (1.0 + (COALESCE(m.gst_percent, 12.0) / 100.0)), 2) AS taxable_amount,
  ROUND((si.subtotal - (si.subtotal / (1.0 + (COALESCE(m.gst_percent, 12.0) / 100.0)))) / 2.0, 2) AS cgst_amount,
  ROUND((si.subtotal - (si.subtotal / (1.0 + (COALESCE(m.gst_percent, 12.0) / 100.0)))) / 2.0, 2) AS sgst_amount,
  ROUND(si.subtotal - (si.subtotal / (1.0 + (COALESCE(m.gst_percent, 12.0) / 100.0))), 2) AS total_gst_amount
FROM sale_item si
JOIN sale s ON s.sale_id = si.sale_id
JOIN medicine_batch b ON b.batch_id = si.batch_id
JOIN medicine m ON m.medicine_id = b.medicine_id
LEFT JOIN customer c ON c.customer_id = s.customer_id
LEFT JOIN stores st ON st.store_id = s.store_id
LEFT JOIN shopkeepers sk ON sk.shopkeeper_id = s.shopkeeper_id;
