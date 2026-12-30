-- Deterministic Sample Data for SQLite

-- 1. Categories
INSERT OR IGNORE INTO category (category_name, description) VALUES ('Analgesic','Pain and fever relief');
INSERT OR IGNORE INTO category (category_name, description) VALUES ('Antibiotic','Bacterial infection treatment');
INSERT OR IGNORE INTO category (category_name, description) VALUES ('Antihistamine','Allergy relief');
INSERT OR IGNORE INTO category (category_name, description) VALUES ('Hormone','Hormonal medicines');
INSERT OR IGNORE INTO category (category_name, description) VALUES ('Gastro','Digestive medicines');

-- 2. Medicines
INSERT OR IGNORE INTO medicine (medicine_name, generic_name, dosage_form, strength, category_id, manufacturer, reorder_level)
SELECT 'Paracetamol 500mg','Paracetamol','Tablet','500mg',category_id,'Cipla',100 FROM category WHERE category_name='Analgesic';

INSERT OR IGNORE INTO medicine (medicine_name, generic_name, dosage_form, strength, category_id, manufacturer, reorder_level)
SELECT 'Amoxicillin 250mg','Amoxicillin','Capsule','250mg',category_id,'Sun Pharma',60 FROM category WHERE category_name='Antibiotic';

INSERT OR IGNORE INTO medicine (medicine_name, generic_name, dosage_form, strength, category_id, manufacturer, reorder_level)
SELECT 'Cetirizine 10mg','Cetirizine','Tablet','10mg',category_id,'Dr Reddy''s',80 FROM category WHERE category_name='Antihistamine';

INSERT OR IGNORE INTO medicine (medicine_name, generic_name, dosage_form, strength, category_id, manufacturer, reorder_level)
SELECT 'Insulin Glargine','Insulin Glargine','Injection','100IU/ml',category_id,'Biocon',70 FROM category WHERE category_name='Hormone';

INSERT OR IGNORE INTO medicine (medicine_name, generic_name, dosage_form, strength, category_id, manufacturer, reorder_level)
SELECT 'Pantoprazole 40mg','Pantoprazole','Tablet','40mg',category_id,'Cipla',50 FROM category WHERE category_name='Gastro';

-- 3. Suppliers
INSERT OR IGNORE INTO supplier (supplier_name, contact_person, phone, email) VALUES ('MedLine Distributors','Anita Rao','9876543210','anita@medline.example');
INSERT OR IGNORE INTO supplier (supplier_name, contact_person, phone, email) VALUES ('HealthCore Pharma','Vikram Shah','9123456780','vikram@healthcore.example');
INSERT OR IGNORE INTO supplier (supplier_name, contact_person, phone, email) VALUES ('Sunrise Wholesale','Priya Nair','9988776655','priya@sunrise.example');
INSERT OR IGNORE INTO supplier (supplier_name, contact_person, phone, email) VALUES ('CarePlus Agencies','Arun Menon','9000011111','arun@careplus.example');
INSERT OR IGNORE INTO supplier (supplier_name, contact_person, phone, email) VALUES ('Metro Medisales','Sara Joseph','9000022222','sara@metro.example');

-- 4. Medicine Batches (initial quantity_available is 0; purchase triggers increment stock)
INSERT OR IGNORE INTO medicine_batch (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
SELECT medicine_id, 'PCM-A1', DATE('now', '-300 days'), DATE('now', '+240 days'), 2.00, 0 FROM medicine WHERE medicine_name='Paracetamol 500mg';

INSERT OR IGNORE INTO medicine_batch (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
SELECT medicine_id, 'PCM-A2', DATE('now', '-250 days'), DATE('now', '+10 days'), 2.00, 0 FROM medicine WHERE medicine_name='Paracetamol 500mg';

INSERT OR IGNORE INTO medicine_batch (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
SELECT medicine_id, 'AMX-B1', DATE('now', '-400 days'), DATE('now', '-15 days'), 4.50, 0 FROM medicine WHERE medicine_name='Amoxicillin 250mg';

INSERT OR IGNORE INTO medicine_batch (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
SELECT medicine_id, 'AMX-B2', DATE('now', '-120 days'), DATE('now', '+120 days'), 4.75, 0 FROM medicine WHERE medicine_name='Amoxicillin 250mg';

INSERT OR IGNORE INTO medicine_batch (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
SELECT medicine_id, 'CTZ-C1', DATE('now', '-100 days'), DATE('now', '+200 days'), 3.00, 0 FROM medicine WHERE medicine_name='Cetirizine 10mg';

INSERT OR IGNORE INTO medicine_batch (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
SELECT medicine_id, 'INS-D1', DATE('now', '-90 days'), DATE('now', '+25 days'), 420.00, 0 FROM medicine WHERE medicine_name='Insulin Glargine';

INSERT OR IGNORE INTO medicine_batch (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
SELECT medicine_id, 'PAN-E1', DATE('now', '-200 days'), DATE('now', '+55 days'), 6.00, 0 FROM medicine WHERE medicine_name='Pantoprazole 40mg';

-- 5. Customers
INSERT OR IGNORE INTO customer (customer_name, phone) VALUES ('Walk-in Customer','0000000000');
INSERT OR IGNORE INTO customer (customer_name, phone) VALUES ('City Clinic','9876500001');
INSERT OR IGNORE INTO customer (customer_name, phone) VALUES ('Anna Mathew','9876500002');
INSERT OR IGNORE INTO customer (customer_name, phone) VALUES ('Rahul Nair','9876500003');
INSERT OR IGNORE INTO customer (customer_name, phone) VALUES ('Meera Thomas','9876500004');

-- 6. Purchases (Triggers will update batch stock and purchase total_amount)
INSERT OR IGNORE INTO purchase (supplier_id, purchase_date, invoice_number, total_amount)
SELECT supplier_id, DATE('now', '-25 days'), 'INV-1001', 0 FROM supplier WHERE supplier_name='MedLine Distributors';

INSERT OR IGNORE INTO purchase_item (purchase_id, batch_id, quantity, unit_price, subtotal)
SELECT p.purchase_id, b.batch_id, 500, 1.20, 600
FROM purchase p CROSS JOIN medicine_batch b WHERE p.invoice_number='INV-1001' AND b.batch_number='PCM-A1';

INSERT OR IGNORE INTO purchase (supplier_id, purchase_date, invoice_number, total_amount)
SELECT supplier_id, DATE('now', '-18 days'), 'INV-1002', 0 FROM supplier WHERE supplier_name='MedLine Distributors';

INSERT OR IGNORE INTO purchase_item (purchase_id, batch_id, quantity, unit_price, subtotal)
SELECT p.purchase_id, b.batch_id, 300, 1.15, 345
FROM purchase p CROSS JOIN medicine_batch b WHERE p.invoice_number='INV-1002' AND b.batch_number='PCM-A2';

INSERT OR IGNORE INTO purchase (supplier_id, purchase_date, invoice_number, total_amount)
SELECT supplier_id, DATE('now', '-16 days'), 'INV-1003', 0 FROM supplier WHERE supplier_name='HealthCore Pharma';

INSERT OR IGNORE INTO purchase_item (purchase_id, batch_id, quantity, unit_price, subtotal)
SELECT p.purchase_id, b.batch_id, 200, 2.50, 500
FROM purchase p CROSS JOIN medicine_batch b WHERE p.invoice_number='INV-1003' AND b.batch_number='AMX-B1';

INSERT OR IGNORE INTO purchase (supplier_id, purchase_date, invoice_number, total_amount)
SELECT supplier_id, DATE('now', '-12 days'), 'INV-1004', 0 FROM supplier WHERE supplier_name='HealthCore Pharma';

INSERT OR IGNORE INTO purchase_item (purchase_id, batch_id, quantity, unit_price, subtotal)
SELECT p.purchase_id, b.batch_id, 60, 350.00, 21000
FROM purchase p CROSS JOIN medicine_batch b WHERE p.invoice_number='INV-1004' AND b.batch_number='INS-D1';

INSERT OR IGNORE INTO purchase (supplier_id, purchase_date, invoice_number, total_amount)
SELECT supplier_id, DATE('now', '-8 days'), 'INV-1005', 0 FROM supplier WHERE supplier_name='Sunrise Wholesale';

INSERT OR IGNORE INTO purchase_item (purchase_id, batch_id, quantity, unit_price, subtotal)
SELECT p.purchase_id, b.batch_id, 250, 1.80, 450
FROM purchase p CROSS JOIN medicine_batch b WHERE p.invoice_number='INV-1005' AND b.batch_number='CTZ-C1';

INSERT OR IGNORE INTO purchase (supplier_id, purchase_date, invoice_number, total_amount)
SELECT supplier_id, DATE('now', '-6 days'), 'INV-1006', 0 FROM supplier WHERE supplier_name='CarePlus Agencies';

INSERT OR IGNORE INTO purchase_item (purchase_id, batch_id, quantity, unit_price, subtotal)
SELECT p.purchase_id, b.batch_id, 120, 3.20, 384
FROM purchase p CROSS JOIN medicine_batch b WHERE p.invoice_number='INV-1006' AND b.batch_number='AMX-B2';

INSERT OR IGNORE INTO purchase (supplier_id, purchase_date, invoice_number, total_amount)
SELECT supplier_id, DATE('now', '-4 days'), 'INV-1007', 0 FROM supplier WHERE supplier_name='Metro Medisales';

INSERT OR IGNORE INTO purchase_item (purchase_id, batch_id, quantity, unit_price, subtotal)
SELECT p.purchase_id, b.batch_id, 30, 4.00, 120
FROM purchase p CROSS JOIN medicine_batch b WHERE p.invoice_number='INV-1007' AND b.batch_number='PAN-E1';

-- 7. Sales (Triggers deduct stock and update sale total_amount)
INSERT OR IGNORE INTO sale (customer_id, sale_date, payment_method, total_amount)
SELECT customer_id, DATE('now', '-2 days'), 'CASH', 0 FROM customer WHERE customer_name='Walk-in Customer';

INSERT OR IGNORE INTO sale_item (sale_id, batch_id, quantity, unit_price, subtotal)
SELECT s.sale_id, b.batch_id, 20, 2.00, 40
FROM sale s CROSS JOIN medicine_batch b
WHERE s.payment_method='CASH' AND b.batch_number='PCM-A2'
LIMIT 1;

INSERT OR IGNORE INTO sale (customer_id, sale_date, payment_method, total_amount)
SELECT customer_id, DATE('now', '-1 days'), 'UPI', 0 FROM customer WHERE customer_name='City Clinic';

INSERT OR IGNORE INTO sale_item (sale_id, batch_id, quantity, unit_price, subtotal)
SELECT s.sale_id, b.batch_id, 10, 3.00, 30
FROM sale s CROSS JOIN medicine_batch b
WHERE s.payment_method='UPI' AND b.batch_number='CTZ-C1'
LIMIT 1;

-- 8. Alerts
INSERT OR IGNORE INTO alert (batch_id, alert_type, message, status)
SELECT batch_id, 'EXPIRED', 'Batch has expired', 'ACTIVE'
FROM medicine_batch WHERE batch_number='AMX-B1';

INSERT OR IGNORE INTO alert (batch_id, alert_type, message, status)
SELECT batch_id, 'EXPIRING_SOON', 'Batch expires within 30 days', 'ACTIVE'
FROM medicine_batch WHERE batch_number='PCM-A2';

INSERT OR IGNORE INTO alert (batch_id, alert_type, message, status)
SELECT batch_id, 'EXPIRING_SOON', 'Batch expires within 30 days', 'ACTIVE'
FROM medicine_batch WHERE batch_number='INS-D1';
