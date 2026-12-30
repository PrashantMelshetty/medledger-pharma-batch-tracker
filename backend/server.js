import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import oracledb from 'oracledb';
import { query, withTransaction } from './db.js';
import { planFefo } from './fefo.js';
import {
  normalizePhone,
  isValidPhone,
  formatPhone,
  normalizeEmail,
  isValidEmail
} from './validators.js';
import {
  maskDestination,
  renderTemplates,
  executeDelivery,
  initExpiryAlertCron,
  isSmtpConfigured,
  renderPurchaseEmail,
  renderSaleReceiptEmail,
  renderExpirySummaryEmail,
  renderTestEmail,
  executeEmailDelivery,
  sendExpirySummaryEmail
} from './notifier.js';

const app = express();
const port = Number(process.env.PORT || 5001);
app.use(cors());
app.use(express.json({ limit: '100kb' }));

// Root welcome & health routes
app.get(['/', '/api'], (_req, res) => {
  res.json({
    name: 'MedLedger Pharmacy Management API',
    status: 'online',
    version: '1.0.0',
    frontend: 'http://localhost:5173',
    message: 'Backend API is running. Access the application UI at http://localhost:5173'
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() });
});

// In-memory sliding rate limiter for alert and dispatch endpoints
const rateLimitMap = new Map();
const rateLimit = (limit = 30, windowMs = 60000) => (req, res, next) => {
  const ip = req.ip || req.connection?.remoteAddress || 'local';
  const now = Date.now();
  const userRecord = rateLimitMap.get(ip) || [];
  const validTimestamps = userRecord.filter(t => now - t < windowMs);
  if (validTimestamps.length >= limit) {
    return res.status(429).json({ error: 'Too many requests. Please wait a moment before sending again.' });
  }
  validTimestamps.push(now);
  rateLimitMap.set(ip, validTimestamps);
  next();
};

// Initialize optional daily cron for expiry alerts
initExpiryAlertCron({ query, withTransaction, isEnabled: process.env.EXPIRY_ALERT_CRON_ENABLED === 'true' });

const rows = result => result.rows || [];
class AppError extends Error {
  constructor(message, status = 500) { super(message); this.status = status; }
}
const requiredText = (value, field, max = 150) => {
  const cleaned = String(value ?? '').trim();
  if (!cleaned) throw new AppError(`${field} is required`, 400);
  if (cleaned.length > max) throw new AppError(`${field} is too long`, 400);
  return cleaned;
};
const optionalText = (value, max = 150) => {
  const cleaned = String(value ?? '').trim();
  if (cleaned.length > max) throw new AppError('A value is too long', 400);
  return cleaned || null;
};
const optionalEmail = value => {
  const raw = optionalText(value, 254);
  if (!raw) return null;
  const normalized = normalizeEmail(raw);
  if (!normalized) throw new AppError('Enter a valid email address', 400);
  return normalized;
};
const optionalPhone = value => {
  const raw = optionalText(value, 30);
  if (!raw) return null;
  const normalized = normalizePhone(raw);
  if (!normalized) throw new AppError('Enter a valid 10-digit mobile number', 400);
  return normalized;
};
const positiveNumber = (value, field, allowZero = false) => {
  const number = Number(value);
  if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0)) {
    throw new AppError(`${field} must be ${allowZero ? 'zero or greater' : 'greater than zero'}`, 400);
  }
  return number;
};
const validDate = (value, field) => {
  const cleaned = requiredText(value, field, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned) || Number.isNaN(Date.parse(`${cleaned}T00:00:00Z`))) {
    throw new AppError(`${field} must be a valid date`, 400);
  }
  return cleaned;
};
const handleError = (res, error) => {
  console.error(error);
  if (error instanceof AppError) return res.status(error.status).json({ error: error.message });
  if (error?.errorNum === 1) return res.status(409).json({ error: 'A record with these details already exists' });
  if (error?.errorNum === 2291) return res.status(400).json({ error: 'A referenced record does not exist' });
  if (error?.errorNum === 2292) return res.status(409).json({ error: 'This record is already used by transaction history and cannot be deleted' });
  if (error?.errorNum === 2290 || (error?.errorNum >= 20000 && error?.errorNum <= 20999)) {
    return res.status(400).json({ error: String(error.message).replace(/^ORA-\d+:\s*/, '').split('\n')[0] });
  }
  return res.status(500).json({ error: 'The request could not be completed' });
};

app.get('/', (_req, res) => {
  res.json({
    name: 'MedLedger Pharmacy Management API',
    status: 'online',
    mode: 'SQLite',
    frontend: 'http://localhost:5173',
    message: 'Backend API is running successfully. Please open http://localhost:5173 in your browser to view and use the MedLedger application UI.',
    endpoints: {
      health: '/api/health',
      medicines: '/api/medicines',
      inventory: '/api/reports/inventory',
      sales: '/api/sales',
      purchases: '/api/purchases',
      notifications: '/api/notifications'
    }
  });
});

app.get('/api/health', async (_req, res) => {
  try { await query('SELECT 1 AS ok FROM dual'); res.json({ ok: true }); }
  catch (error) { handleError(res, error); }
});

app.get('/api/categories', async (_req, res) => {
  try { res.json(rows(await query('SELECT category_id, category_name FROM category ORDER BY category_name'))); }
  catch (error) { handleError(res, error); }
});

app.get('/api/medicines', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT m.medicine_id, m.medicine_name, m.generic_name, m.category_id, c.category_name,
      m.manufacturer, m.dosage_form, m.strength, m.reorder_level, m.gst_percent, m.salt, m.is_scheduled, m.schedule_type,
      NVL(SUM(b.quantity_available), 0) total_stock
      FROM medicine m JOIN category c ON c.category_id = m.category_id
      LEFT JOIN medicine_batch b ON b.medicine_id = m.medicine_id
      GROUP BY m.medicine_id, m.medicine_name, m.generic_name, m.category_id, c.category_name,
        m.manufacturer, m.dosage_form, m.strength, m.reorder_level, m.gst_percent, m.salt, m.is_scheduled, m.schedule_type
      ORDER BY m.medicine_name`)));
  } catch (error) { handleError(res, error); }
});

app.post('/api/medicines', async (req, res) => {
  try {
    await query(`INSERT INTO medicine
      (medicine_name, generic_name, category_id, manufacturer, dosage_form, strength, reorder_level, gst_percent, salt, is_scheduled, schedule_type)
      VALUES (:medicineName, :genericName, :categoryId, :manufacturer, :dosageForm, :strength, :reorderLevel, :gstPercent, :salt, :isScheduled, :scheduleType)`, {
      medicineName: requiredText(req.body.medicine_name, 'Medicine name'),
      genericName: optionalText(req.body.generic_name),
      categoryId: positiveNumber(req.body.category_id, 'Category'),
      manufacturer: optionalText(req.body.manufacturer),
      dosageForm: optionalText(req.body.dosage_form, 50),
      strength: optionalText(req.body.strength, 50),
      reorderLevel: positiveNumber(req.body.reorder_level ?? 10, 'Reorder level', true),
      gstPercent: req.body.gst_percent ? Number(req.body.gst_percent) : 12.0,
      salt: optionalText(req.body.salt, 100),
      isScheduled: req.body.is_scheduled ? 1 : 0,
      scheduleType: optionalText(req.body.schedule_type, 50) || 'OTC'
    }, { autoCommit: true });
    res.status(201).json({ message: 'Medicine added' });
  } catch (error) { handleError(res, error); }
});

app.put('/api/medicines/:id', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Medicine');
    const result = await query(`UPDATE medicine SET medicine_name=:medicineName, generic_name=:genericName,
      category_id=:categoryId, manufacturer=:manufacturer, dosage_form=:dosageForm,
      strength=:strength, reorder_level=:reorderLevel WHERE medicine_id=:id`, {
      id,
      medicineName: requiredText(req.body.medicine_name, 'Medicine name'),
      genericName: optionalText(req.body.generic_name),
      categoryId: positiveNumber(req.body.category_id, 'Category'),
      manufacturer: optionalText(req.body.manufacturer),
      dosageForm: optionalText(req.body.dosage_form, 50),
      strength: optionalText(req.body.strength, 50),
      reorderLevel: positiveNumber(req.body.reorder_level ?? 10, 'Reorder level', true)
    }, { autoCommit: true });
    if (!result.rowsAffected) throw new AppError('Medicine not found', 404);
    res.json({ message: 'Medicine updated' });
  } catch (error) { handleError(res, error); }
});

app.delete('/api/medicines/:id', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Medicine');
    const result = await query('DELETE FROM medicine WHERE medicine_id=:id', { id }, { autoCommit: true });
    if (!result.rowsAffected) throw new AppError('Medicine not found', 404);
    res.json({ message: 'Medicine deleted' });
  } catch (error) { handleError(res, error); }
});

app.get('/api/suppliers', async (_req, res) => {
  try { res.json(rows(await query('SELECT supplier_id, supplier_name, contact_person, phone, email FROM supplier ORDER BY supplier_name'))); }
  catch (error) { handleError(res, error); }
});

app.post('/api/suppliers', async (req, res) => {
  try {
    await query(`INSERT INTO supplier (supplier_name, contact_person, phone, email)
      VALUES (:supplierName, :contactPerson, :phone, :email)`, {
      supplierName: requiredText(req.body.supplier_name, 'Supplier name'),
      contactPerson: optionalText(req.body.contact_person, 100),
      phone: optionalPhone(req.body.phone),
      email: optionalEmail(req.body.email)
    }, { autoCommit: true });
    res.status(201).json({ message: 'Supplier added' });
  } catch (error) { handleError(res, error); }
});

app.put('/api/suppliers/:id', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Supplier');
    const result = await query(`UPDATE supplier SET supplier_name=:supplierName, contact_person=:contactPerson,
      phone=:phone, email=:email WHERE supplier_id=:id`, {
      id,
      supplierName: requiredText(req.body.supplier_name, 'Supplier name'),
      contactPerson: optionalText(req.body.contact_person, 100),
      phone: optionalPhone(req.body.phone),
      email: optionalEmail(req.body.email)
    }, { autoCommit: true });
    if (!result.rowsAffected) throw new AppError('Supplier not found', 404);
    res.json({ message: 'Supplier updated' });
  } catch (error) { handleError(res, error); }
});

app.delete('/api/suppliers/:id', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Supplier');
    const result = await query('DELETE FROM supplier WHERE supplier_id=:id', { id }, { autoCommit: true });
    if (!result.rowsAffected) throw new AppError('Supplier not found', 404);
    res.json({ message: 'Supplier deleted' });
  } catch (error) { handleError(res, error); }
});

app.get('/api/batches', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT b.batch_id, b.batch_number, b.manufacture_date, b.expiry_date,
      b.selling_price, b.quantity_available, b.status, m.medicine_id, m.medicine_name,
      (SELECT MAX(s.supplier_name) KEEP (DENSE_RANK LAST ORDER BY p.purchase_date)
       FROM purchase_item pi JOIN purchase p ON p.purchase_id = pi.purchase_id
       JOIN supplier s ON s.supplier_id = p.supplier_id WHERE pi.batch_id = b.batch_id) supplier_name
      FROM medicine_batch b JOIN medicine m ON m.medicine_id = b.medicine_id
      ORDER BY b.expiry_date, m.medicine_name`)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/stores', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT * FROM stores ORDER BY store_id`)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/shopkeepers', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT sk.*, st.store_name
      FROM shopkeepers sk JOIN stores st ON st.store_id = sk.store_id
      ORDER BY sk.shopkeeper_id`)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/purchases', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT p.purchase_id, p.invoice_number, p.purchase_date, s.supplier_name,
      p.store_id, st.store_name, p.shopkeeper_id, sk.name AS shopkeeper_name,
      SUM(pi.quantity) quantity, p.total_amount,
      COALESCE(ps.paid_amount, 0) AS paid_amount,
      COALESCE(ps.outstanding_amount, p.total_amount) AS outstanding_amount,
      COALESCE(ps.payment_status, 'DUE') AS payment_status
      FROM purchase p JOIN supplier s ON s.supplier_id = p.supplier_id
      JOIN purchase_item pi ON pi.purchase_id = p.purchase_id
      LEFT JOIN stores st ON st.store_id = p.store_id
      LEFT JOIN shopkeepers sk ON sk.shopkeeper_id = p.shopkeeper_id
      LEFT JOIN v_purchase_payment_summary ps ON ps.purchase_id = p.purchase_id
      GROUP BY p.purchase_id, p.invoice_number, p.purchase_date, s.supplier_name,
        p.store_id, st.store_name, p.shopkeeper_id, sk.name, p.total_amount,
        ps.paid_amount, ps.outstanding_amount, ps.payment_status
      ORDER BY p.purchase_date DESC, p.purchase_id DESC`)));
  } catch (error) { handleError(res, error); }
});

app.post('/api/purchases', async (req, res) => {
  try {
    const supplierId = positiveNumber(req.body.supplier_id, 'Supplier');
    const medicineId = positiveNumber(req.body.medicine_id, 'Medicine');
    const storeId = req.body.store_id ? positiveNumber(req.body.store_id, 'Store') : 1;
    const shopkeeperId = req.body.shopkeeper_id ? positiveNumber(req.body.shopkeeper_id, 'Shopkeeper') : 1;
    const invoiceNumber = requiredText(req.body.invoice_number, 'Invoice number', 50);
    const batchNumber = requiredText(req.body.batch_number, 'Batch number', 50);
    const manufactureDate = validDate(req.body.manufacture_date, 'Manufacture date');
    const expiryDate = validDate(req.body.expiry_date, 'Expiry date');
    if (expiryDate <= manufactureDate) throw new AppError('Expiry date must be after manufacture date', 400);
    const quantity = positiveNumber(req.body.quantity, 'Quantity');
    const unitPrice = positiveNumber(req.body.unit_price, 'Purchase price', true);
    const sellingPrice = positiveNumber(req.body.selling_price, 'Selling price', true);
    const total = quantity * unitPrice;
    const paidAmount = req.body.paid_amount != null && req.body.paid_amount !== '' ? positiveNumber(req.body.paid_amount, 'Paid amount', true) : 0;

    await withTransaction(async connection => {
      const purchase = await connection.execute(
        `INSERT INTO purchase (supplier_id, invoice_number, total_amount, store_id, shopkeeper_id)
         VALUES (:supplierId, :invoiceNumber, 0, :storeId, :shopkeeperId) RETURNING purchase_id INTO :id`,
        { supplierId, invoiceNumber, storeId, shopkeeperId, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
      const purchaseId = purchase.outBinds.id[0];
      const found = await connection.execute(
        `SELECT batch_id, TO_CHAR(manufacture_date, 'YYYY-MM-DD') manufacture_date,
          TO_CHAR(expiry_date, 'YYYY-MM-DD') expiry_date
         FROM medicine_batch WHERE medicine_id = :medicineId AND batch_number = :batchNumber FOR UPDATE`,
        { medicineId, batchNumber });
      let batchId;
      if (found.rows.length) {
        const existing = found.rows[0];
        if (existing.EXPIRY_DATE !== expiryDate || existing.MANUFACTURE_DATE !== manufactureDate) {
          throw new AppError('Existing batch dates do not match this receipt', 409);
        }
        batchId = existing.BATCH_ID;
        await connection.execute(`UPDATE medicine_batch SET selling_price = :sellingPrice
          WHERE batch_id = :batchId`, { sellingPrice, batchId });
      } else {
        const created = await connection.execute(
          `INSERT INTO medicine_batch
           (medicine_id, batch_number, manufacture_date, expiry_date, selling_price, quantity_available)
           VALUES (:medicineId, :batchNumber, TO_DATE(:manufactureDate, 'YYYY-MM-DD'),
             TO_DATE(:expiryDate, 'YYYY-MM-DD'), :sellingPrice, 0)
           RETURNING batch_id INTO :id`,
          {
            medicineId, batchNumber, manufactureDate, expiryDate, sellingPrice,
            id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
          });
        batchId = created.outBinds.id[0];
      }
      await connection.execute(`INSERT INTO purchase_item
        (purchase_id, batch_id, quantity, unit_price, subtotal)
        VALUES (:purchaseId, :batchId, :quantity, :unitPrice, :total)`,
        { purchaseId, batchId, quantity, unitPrice, total });

      if (paidAmount > 0) {
        const paymentMode = String(req.body.payment_mode || 'BANK_TRANSFER');
        await connection.execute(
          `INSERT INTO supplier_payments (purchase_id, amount, payment_mode, notes)
           VALUES (:purchaseId, :paidAmount, :paymentMode, :notes)`,
          { purchaseId, paidAmount, paymentMode, notes: 'Payment recorded with stock receipt' }
        );
      }
    });
    res.status(201).json({ message: 'Stock receipt recorded' });

    // Background: send purchase confirmation emails to store & supplier
    setImmediate(async () => {
      try {
        const purchaseRows = rows(await query(`
          SELECT p.purchase_id, p.invoice_number, p.purchase_date, p.supplier_id, p.store_id,
                 s.supplier_name, s.email AS supplier_email,
                 st.store_name, st.email AS store_email, st.phone, st.address
          FROM purchase p
          JOIN supplier s ON s.supplier_id = p.supplier_id
          JOIN stores st ON st.store_id = p.store_id
          WHERE p.invoice_number = :invoiceNumber
          ORDER BY p.purchase_id DESC LIMIT 1
        `, { invoiceNumber }));
        if (!purchaseRows.length) return;
        const purch = purchaseRows[0];
        const purchaseId = purch.PURCHASE_ID || purch.purchase_id;
        const itemRows = rows(await query(`
          SELECT pi.quantity, pi.unit_price, pi.subtotal, b.batch_number, b.expiry_date, m.medicine_name
          FROM purchase_item pi
          JOIN medicine_batch b ON b.batch_id = pi.batch_id
          JOIN medicine m ON m.medicine_id = b.medicine_id
          WHERE pi.purchase_id = :purchaseId
        `, { purchaseId }));
        const store = { store_name: purch.STORE_NAME || purch.store_name, email: purch.STORE_EMAIL || purch.store_email, phone: purch.PHONE || purch.phone, address: purch.ADDRESS || purch.address };
        const supplier = { supplier_name: purch.SUPPLIER_NAME || purch.supplier_name };
        const purchase = { invoice_number: invoiceNumber, purchase_date: (purch.PURCHASE_DATE || purch.purchase_date || new Date().toISOString()).toString().slice(0, 10) };
        const { subject, html, text } = renderPurchaseEmail({ purchase, store, supplier, items: itemRows });
        // Email to store
        if (store.email) {
          await executeEmailDelivery({ query, eventType: 'PURCHASE', eventId: purchaseId, direction: 'SUPPLIER_TO_SHOP', recipientType: 'STORE', recipientId: storeId, to: store.email, subject, html, text });
        }
        // Email to supplier
        const supEmail = purch.SUPPLIER_EMAIL || purch.supplier_email;
        if (supEmail) {
          await executeEmailDelivery({ query, eventType: 'PURCHASE', eventId: purchaseId, direction: 'SUPPLIER_TO_SHOP', recipientType: 'SUPPLIER', recipientId: supplierId, to: supEmail, subject, html, text });
        }
      } catch (bgErr) { console.error('[BG] Purchase email error:', bgErr.message); }
    });
  } catch (error) { handleError(res, error); }
});

app.post('/api/purchases/:id/payments', async (req, res) => {
  try {
    const purchaseId = Number(req.params.id);
    const amount = positiveNumber(req.body.amount, 'Payment amount');
    const paymentMode = requiredText(req.body.payment_mode || 'BANK_TRANSFER', 'Payment mode');
    const notes = optionalText(req.body.notes);
    await query(
      `INSERT INTO supplier_payments (purchase_id, amount, payment_mode, notes)
       VALUES (:purchaseId, :amount, :paymentMode, :notes)`,
      { purchaseId, amount, paymentMode, notes }
    );
    res.status(201).json({ message: 'Supplier payment recorded successfully' });
  } catch (error) { handleError(res, error); }
});

app.get('/api/sales', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT s.sale_id, s.sale_date,
      NVL(c.customer_name, 'Walk-in Customer') customer_name, c.customer_id,
      s.payment_method, s.store_id, st.store_name, s.shopkeeper_id, sk.name AS shopkeeper_name,
      s.doctor_name, s.prescription_number,
      m.medicine_name, m.salt, m.is_scheduled, m.schedule_type,
      b.batch_number, si.quantity, si.unit_price, si.subtotal, s.total_amount sale_total,
      COALESCE(ss.paid_amount, 0) AS paid_amount,
      COALESCE(ss.outstanding_amount, s.total_amount) AS outstanding_amount,
      COALESCE(ss.payment_status, 'DUE') AS payment_status
      FROM sale s LEFT JOIN customer c ON c.customer_id = s.customer_id
      JOIN sale_item si ON si.sale_id = s.sale_id JOIN medicine_batch b ON b.batch_id = si.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      LEFT JOIN stores st ON st.store_id = s.store_id
      LEFT JOIN shopkeepers sk ON sk.shopkeeper_id = s.shopkeeper_id
      LEFT JOIN v_sale_payment_summary ss ON ss.sale_id = s.sale_id
      ORDER BY s.sale_date DESC, s.sale_id DESC, b.expiry_date`)));
  } catch (error) { handleError(res, error); }
});

app.post('/api/sales', async (req, res) => {
  try {
    const medicineId = positiveNumber(req.body.medicine_id, 'Medicine');
    const requestedQuantity = positiveNumber(req.body.quantity, 'Quantity');
    const storeId = req.body.store_id ? positiveNumber(req.body.store_id, 'Store') : 1;
    const shopkeeperId = req.body.shopkeeper_id ? positiveNumber(req.body.shopkeeper_id, 'Shopkeeper') : 1;
    const customerName = optionalText(req.body.customer_name) || 'Walk-in Customer';
    const customerPhone = optionalPhone(req.body.customer_phone);
    const customerEmail = optionalEmail(req.body.customer_email);
    const doctorName = optionalText(req.body.doctor_name, 100);
    const prescriptionNumber = optionalText(req.body.prescription_number, 50);

    const medCheck = rows(await query(`SELECT medicine_id, medicine_name, is_scheduled, schedule_type FROM medicine WHERE medicine_id = :medicineId`, { medicineId }));
    const isScheduled = medCheck.length && Number(medCheck[0].IS_SCHEDULED) === 1;
    if (isScheduled && (!doctorName || !prescriptionNumber)) {
      throw new AppError(`Doctor Name and Prescription Number are mandatory for ${medCheck[0].SCHEDULE_TYPE || 'Schedule H'} drug (${medCheck[0].MEDICINE_NAME})`, 400);
    }

    const paymentMethod = String(req.body.payment_method || 'CASH').toUpperCase();
    if (!['CASH', 'CARD', 'UPI', 'OTHER'].includes(paymentMethod)) throw new AppError('Invalid payment method', 400);
    const explicitPaidAmount = req.body.paid_amount != null && req.body.paid_amount !== '' ? positiveNumber(req.body.paid_amount, 'Paid amount', true) : null;

    const allocation = await withTransaction(async connection => {
      const batchResult = await connection.execute(`SELECT batch_id, batch_number, selling_price, quantity_available
        FROM medicine_batch WHERE medicine_id = :medicineId AND quantity_available > 0
          AND expiry_date >= TRUNC(SYSDATE)
          AND (status IS NULL OR status = 'ACTIVE')
        ORDER BY expiry_date ASC, batch_id ASC FOR UPDATE`, { medicineId });
      const plan = planFefo(batchResult.rows, requestedQuantity);
      if (!plan.fulfilled) throw new AppError(`Only ${plan.available} eligible unit(s) are available`, 409);

      let customerResult;
      if (customerEmail) {
        customerResult = await connection.execute('SELECT customer_id FROM customer WHERE LOWER(email)=LOWER(:email)', { email: customerEmail });
      } else if (customerPhone) {
        customerResult = await connection.execute('SELECT customer_id FROM customer WHERE phone=:phone', { phone: customerPhone });
      } else if (customerName === 'Walk-in Customer') {
        customerResult = await connection.execute("SELECT customer_id FROM customer WHERE customer_name='Walk-in Customer' FETCH FIRST 1 ROW ONLY");
      } else {
        customerResult = { rows: [] };
      }
      let customerId;
      if (customerResult.rows.length) customerId = customerResult.rows[0].CUSTOMER_ID;
      else {
        const created = await connection.execute(
          `INSERT INTO customer (customer_name, phone, email)
           VALUES (:customerName, :customerPhone, :customerEmail) RETURNING customer_id INTO :id`,
          { customerName, customerPhone, customerEmail, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        customerId = created.outBinds.id[0];
      }

      const sale = await connection.execute(
        `INSERT INTO sale (customer_id, payment_method, total_amount, store_id, shopkeeper_id, doctor_name, prescription_number)
         VALUES (:customerId, :paymentMethod, 0, :storeId, :shopkeeperId, :doctorName, :prescriptionNumber) RETURNING sale_id INTO :id`,
        { customerId, paymentMethod, storeId, shopkeeperId, doctorName, prescriptionNumber, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
      const saleId = sale.outBinds.id[0];
      let total = 0;
      const usedBatches = [];

      for (const item of plan.allocations) {
        const batch = item.batch;
        const allocated = item.quantity;
        const subtotal = allocated * Number(batch.SELLING_PRICE);
        await connection.execute(`INSERT INTO sale_item
          (sale_id, batch_id, quantity, unit_price, subtotal)
          VALUES (:saleId, :batchId, :quantity, :price, :subtotal)`,
          { saleId, batchId: batch.BATCH_ID, quantity: allocated, price: batch.SELLING_PRICE, subtotal });
        total += subtotal;
        usedBatches.push({ batch: batch.BATCH_NUMBER, quantity: allocated });
      }

      const amountToPay = explicitPaidAmount !== null ? explicitPaidAmount : (['CASH', 'CARD', 'UPI'].includes(paymentMethod) ? total : 0);
      if (amountToPay > 0) {
        await connection.execute(
          `INSERT INTO customer_payments (sale_id, amount, payment_mode, notes)
           VALUES (:saleId, :amountToPay, :paymentMode, :notes)`,
          { saleId, amountToPay, paymentMode: paymentMethod, notes: 'Payment recorded with sale' }
        );
      }

      return { saleId, total, batches: usedBatches };
    });
    res.status(201).json({ message: 'Sale recorded using earliest-expiry stock', ...allocation });

    // Background: send sale receipt email to customer if they have an email
    if (customerEmail) {
      setImmediate(async () => {
        try {
          const saleId = allocation.saleId;
          const saleItemRows = rows(await query(`
            SELECT si.quantity, si.unit_price, si.subtotal, b.batch_number, b.expiry_date, m.medicine_name
            FROM sale_item si
            JOIN medicine_batch b ON b.batch_id = si.batch_id
            JOIN medicine m ON m.medicine_id = b.medicine_id
            WHERE si.sale_id = :saleId
          `, { saleId }));
          const storeRows = rows(await query(`SELECT store_name, email, phone, address FROM stores WHERE store_id = :storeId`, { storeId }));
          const store = storeRows[0] || { store_name: 'MedLedger Pharmacy' };
          const custRows = rows(await query(`SELECT customer_id, customer_name, email, notify_email FROM customer WHERE email = :customerEmail`, { customerEmail }));
          const cust = custRows[0] || {};
          const customerId = cust.CUSTOMER_ID || cust.customer_id || 0;
          const notifyFlag = (cust.NOTIFY_EMAIL ?? cust.notify_email) !== 0;
          if (!notifyFlag) return;
          const sale = { sale_id: saleId, sale_date: new Date().toISOString().slice(0, 10), total_amount: allocation.total };
          const customer = { customer_name: cust.CUSTOMER_NAME || cust.customer_name || customerName };
          const { subject, html, text } = renderSaleReceiptEmail({ sale, store, customer, items: saleItemRows });
          await executeEmailDelivery({ query, eventType: 'SALE', eventId: saleId, direction: 'SHOP_TO_CUSTOMER', recipientType: 'CUSTOMER', recipientId: customerId, to: customerEmail, subject, html, text });
        } catch (bgErr) { console.error('[BG] Sale receipt email error:', bgErr.message); }
      });
    }
  } catch (error) { handleError(res, error); }
});

app.post('/api/sales/:id/payments', async (req, res) => {
  try {
    const saleId = Number(req.params.id);
    const amount = positiveNumber(req.body.amount, 'Payment amount');
    const paymentMode = requiredText(req.body.payment_mode || 'CASH', 'Payment mode');
    const notes = optionalText(req.body.notes);
    await query(
      `INSERT INTO customer_payments (sale_id, amount, payment_mode, notes)
       VALUES (:saleId, :amount, :paymentMode, :notes)`,
      { saleId, amount, paymentMode, notes }
    );
    res.status(201).json({ message: 'Customer payment recorded successfully' });
  } catch (error) { handleError(res, error); }
});

const reportViews = {
  inventory: 'vw_current_inventory',
  'near-expiry': 'vw_near_expiry_batches',
  expired: 'vw_expired_batches',
  'low-stock': 'vw_low_stock_medicines'
};
for (const [name, view] of Object.entries(reportViews)) {
  app.get(`/api/reports/${name}`, async (_req, res) => {
    try { res.json(rows(await query(`SELECT * FROM ${view}`))); }
    catch (error) { handleError(res, error); }
  });
}

app.get('/api/reports/supplier-to-shop', async (req, res) => {
  try {
    const startDate = optionalText(req.query.startDate, 10);
    const endDate = optionalText(req.query.endDate, 10);
    const storeId = req.query.storeId ? Number(req.query.storeId) : null;
    const supplierId = req.query.supplierId ? Number(req.query.supplierId) : null;

    let sql = `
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
      WHERE 1=1
    `;
    const binds = {};
    if (startDate) {
      sql += ' AND p.purchase_date >= :startDate';
      binds.startDate = startDate;
    }
    if (endDate) {
      sql += ' AND p.purchase_date <= :endDate';
      binds.endDate = endDate;
    }
    if (storeId) {
      sql += ' AND p.store_id = :storeId';
      binds.storeId = storeId;
    }
    if (supplierId) {
      sql += ' AND s.supplier_id = :supplierId';
      binds.supplierId = supplierId;
    }
    sql += `
      GROUP BY s.supplier_id, s.supplier_name, s.contact_person, s.phone, s.email, COALESCE(p.store_id, 1), COALESCE(st.store_name, 'MedLedger Central Pharmacy')
      ORDER BY total_billed DESC, s.supplier_name ASC
    `;

    res.json(rows(await query(sql, binds)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/reports/supplier-purchases/:supplierId', async (req, res) => {
  try {
    const supplierId = positiveNumber(req.params.supplierId, 'Supplier');
    const storeId = req.query.storeId ? Number(req.query.storeId) : null;
    const startDate = optionalText(req.query.startDate, 10);
    const endDate = optionalText(req.query.endDate, 10);

    let sql = `SELECT * FROM v_supplier_purchase_detail WHERE supplier_id = :supplierId`;
    const binds = { supplierId };
    if (storeId) {
      sql += ' AND store_id = :storeId';
      binds.storeId = storeId;
    }
    if (startDate) {
      sql += ' AND purchase_date >= :startDate';
      binds.startDate = startDate;
    }
    if (endDate) {
      sql += ' AND purchase_date <= :endDate';
      binds.endDate = endDate;
    }
    sql += ' ORDER BY purchase_date DESC, purchase_id DESC';

    res.json(rows(await query(sql, binds)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/reports/customer-to-shop', async (req, res) => {
  try {
    const startDate = optionalText(req.query.startDate, 10);
    const endDate = optionalText(req.query.endDate, 10);
    const storeId = req.query.storeId ? Number(req.query.storeId) : null;
    const customerId = req.query.customerId ? Number(req.query.customerId) : null;

    let sql = `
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
      WHERE 1=1
    `;
    const binds = {};
    if (startDate) {
      sql += ' AND s.sale_date >= :startDate';
      binds.startDate = startDate;
    }
    if (endDate) {
      sql += ' AND s.sale_date <= :endDate';
      binds.endDate = endDate;
    }
    if (storeId) {
      sql += ' AND s.store_id = :storeId';
      binds.storeId = storeId;
    }
    if (customerId) {
      sql += ' AND c.customer_id = :customerId';
      binds.customerId = customerId;
    }
    sql += `
      GROUP BY c.customer_id, COALESCE(c.customer_name, 'Walk-in Customer'), c.phone, c.email, COALESCE(s.store_id, 1), COALESCE(st.store_name, 'MedLedger Central Pharmacy')
      ORDER BY total_billed DESC, customer_name ASC
    `;

    res.json(rows(await query(sql, binds)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/reports/customer-sales/:customerId', async (req, res) => {
  try {
    const rawCustomerId = req.params.customerId;
    const storeId = req.query.storeId ? Number(req.query.storeId) : null;
    const startDate = optionalText(req.query.startDate, 10);
    const endDate = optionalText(req.query.endDate, 10);

    let sql = `SELECT * FROM v_customer_sale_detail WHERE 1=1`;
    const binds = {};
    if (rawCustomerId === '0' || rawCustomerId === 'null') {
      sql += ' AND customer_id IS NULL';
    } else {
      const customerId = positiveNumber(rawCustomerId, 'Customer');
      sql += ' AND customer_id = :customerId';
      binds.customerId = customerId;
    }
    if (storeId) {
      sql += ' AND store_id = :storeId';
      binds.storeId = storeId;
    }
    if (startDate) {
      sql += ' AND sale_date >= :startDate';
      binds.startDate = startDate;
    }
    if (endDate) {
      sql += ' AND sale_date <= :endDate';
      binds.endDate = endDate;
    }
    sql += ' ORDER BY sale_date DESC, sale_id DESC';

    res.json(rows(await query(sql, binds)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/reports/profit', async (req, res) => {
  try {
    const startDate = optionalText(req.query.startDate, 10);
    const endDate = optionalText(req.query.endDate, 10);
    const storeId = req.query.storeId ? Number(req.query.storeId) : null;
    const medicineId = req.query.medicineId ? Number(req.query.medicineId) : null;

    let sql = `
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
      WHERE 1=1
    `;
    const binds = {};
    if (startDate) {
      sql += ' AND s.sale_date >= :startDate';
      binds.startDate = startDate;
    }
    if (endDate) {
      sql += ' AND s.sale_date <= :endDate';
      binds.endDate = endDate;
    }
    if (storeId) {
      sql += ' AND s.store_id = :storeId';
      binds.storeId = storeId;
    }
    if (medicineId) {
      sql += ' AND m.medicine_id = :medicineId';
      binds.medicineId = medicineId;
    }
    sql += `
      GROUP BY m.medicine_id, m.medicine_name, m.generic_name, cat.category_name, COALESCE(s.store_id, 1), COALESCE(st.store_name, 'MedLedger Central Pharmacy')
      ORDER BY net_profit DESC, total_revenue DESC
    `;

    res.json(rows(await query(sql, binds)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/alerts', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT a.alert_id, a.alert_type, a.alert_date, a.message, a.status,
      m.medicine_name, b.batch_number, b.expiry_date, b.quantity_available
      FROM alert a JOIN medicine_batch b ON b.batch_id = a.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      ORDER BY CASE a.status WHEN 'ACTIVE' THEN 0 ELSE 1 END, a.alert_date DESC`)));
  } catch (error) { handleError(res, error); }
});

app.post('/api/alerts/generate', async (_req, res) => {
  try { await query('BEGIN generate_expiry_alerts; END;', {}, { autoCommit: true }); res.json({ message: 'Expiry alerts refreshed' }); }
  catch (error) { handleError(res, error); }
});

app.patch('/api/alerts/:id/resolve', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Alert');
    const reason = optionalText(req.body.reason, 100);
    const note = optionalText(req.body.note, 250);
    const combinedNote = [reason, note].filter(Boolean).join(': ') || 'Resolved by user';

    const result = await withTransaction(async () => {
      const alertRows = rows(await query(`SELECT * FROM alert WHERE alert_id = :id`, { id }));
      if (!alertRows.length) throw new AppError('Alert not found', 404);
      const alert = alertRows[0];
      const batchId = alert.BATCH_ID || alert.batch_id;

      await query(
        `UPDATE alert SET status = 'RESOLVED', resolved_at = DATETIME('now'), resolution_note = :note
         WHERE alert_id = :id`,
        { id, note: combinedNote }
      );

      await query(
        `UPDATE notifications SET status = 'RESOLVED', resolved_at = DATETIME('now'), resolution_note = :note
         WHERE entity_type = 'batch' AND entity_id = :batchId`,
        { batchId, note: combinedNote }
      );

      // Audit log entry
      try {
        await query(
          `INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
           VALUES ('alert', 'RESOLVE_ALERT', :id, :oldVal, :newVal)`,
          {
            id,
            oldVal: `status=${alert.STATUS || alert.status}`,
            newVal: `status=RESOLVED; reason=${combinedNote}`
          }
        );
      } catch (logErr) {
        console.error('Audit log notice:', logErr.message);
      }

      return { message: 'Alert resolved' };
    });

    res.json(result);
  } catch (error) { handleError(res, error); }
});

// ============================================================
// PHASE 4: Notifications & Action Centre APIs
// ============================================================
app.get('/api/notifications', async (req, res) => {
  try {
    const status = optionalText(req.query.status, 20);
    const type = optionalText(req.query.type, 30);
    let sql = `SELECT * FROM notifications WHERE 1=1`;
    const binds = {};

    if (status && status !== 'ALL') {
      sql += ' AND status = :status';
      binds.status = status;
    }

    if (type && type !== 'ALL') {
      sql += ' AND type = :type';
      binds.type = type;
    }

    sql += " ORDER BY CASE status WHEN 'UNREAD' THEN 0 WHEN 'READ' THEN 1 WHEN 'SNOOZED' THEN 2 WHEN 'RESOLVED' THEN 3 ELSE 4 END, notification_id DESC LIMIT 150";

    const notifList = rows(await query(sql, binds));
    const unreadCountRow = rows(await query(`SELECT COUNT(*) AS unread_count FROM notifications WHERE status = 'UNREAD'`));
    const unreadCount = unreadCountRow.length ? Number(unreadCountRow[0].UNREAD_COUNT || 0) : 0;

    res.json({ notifications: notifList, unreadCount });
  } catch (error) { handleError(res, error); }
});

app.patch('/api/notifications/:id/resolve', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Notification');
    const reason = optionalText(req.body.reason, 100);
    const note = optionalText(req.body.note, 250);
    const combinedNote = [reason, note].filter(Boolean).join(': ') || 'Resolved by user';

    const result = await withTransaction(async () => {
      const notifRows = rows(await query(`SELECT * FROM notifications WHERE notification_id = :id`, { id }));
      if (!notifRows.length) throw new AppError('Notification not found', 404);
      const notif = notifRows[0];
      const entityType = notif.ENTITY_TYPE || notif.entity_type;
      const entityId = notif.ENTITY_ID || notif.entity_id;

      await query(
        `UPDATE notifications SET status = 'RESOLVED', resolved_at = DATETIME('now'), resolution_note = :note
         WHERE notification_id = :id`,
        { id, note: combinedNote }
      );

      // If this was a batch notification, also resolve the corresponding active alert
      if (entityType === 'batch') {
        await query(
          `UPDATE alert SET status = 'RESOLVED', resolved_at = DATETIME('now'), resolution_note = :note
           WHERE batch_id = :entityId AND status = 'ACTIVE'`,
          { entityId, note: combinedNote }
        );
      }

      // Audit log entry
      try {
        await query(
          `INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
           VALUES ('notifications', 'RESOLVE_NOTIFICATION', :id, :oldVal, :newVal)`,
          {
            id,
            oldVal: `status=${notif.STATUS || notif.status}`,
            newVal: `status=RESOLVED; reason=${combinedNote}`
          }
        );
      } catch (logErr) {
        console.error('Audit log notice:', logErr.message);
      }

      return { message: 'Notification resolved' };
    });

    res.json(result);
  } catch (error) { handleError(res, error); }
});

app.patch('/api/notifications/:id/read', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Notification');
    const result = await query(`UPDATE notifications SET status = 'READ' WHERE notification_id = :id`, { id }, { autoCommit: true });
    if (!result.rowsAffected) throw new AppError('Notification not found', 404);
    res.json({ message: 'Marked as read' });
  } catch (error) { handleError(res, error); }
});

app.patch('/api/notifications/:id/snooze', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Notification');
    const days = Math.max(1, Math.min(30, Number(req.body.days || 3)));
    const result = await query(
      `UPDATE notifications SET status = 'SNOOZED', snoozed_until = DATE('now', '+' || :days || ' days') WHERE notification_id = :id`,
      { id, days },
      { autoCommit: true }
    );
    if (!result.rowsAffected) throw new AppError('Notification not found', 404);
    res.json({ message: `Snoozed for ${days} days` });
  } catch (error) { handleError(res, error); }
});

app.post('/api/notifications/read-all', async (_req, res) => {
  try {
    await query(`UPDATE notifications SET status = 'READ' WHERE status = 'UNREAD'`, {}, { autoCommit: true });
    res.json({ message: 'All notifications marked as read' });
  } catch (error) { handleError(res, error); }
});

app.post('/api/notifications/refresh', async (_req, res) => {
  try {
    await query('BEGIN generate_expiry_alerts; END;', {}, { autoCommit: true });
    res.json({ message: 'Notifications and inventory alerts refreshed' });
    // Background: send expiry summary email
    setImmediate(async () => {
      try { await sendExpirySummaryEmail({ query }); }
      catch (bgErr) { console.error('[BG] Expiry summary email error:', bgErr.message); }
    });
  } catch (error) { handleError(res, error); }
});

app.get('/api/action-centre/reorder', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT * FROM v_reorder_suggestions ORDER BY current_stock ASC`)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/action-centre/expiring', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT * FROM v_expiring_risk ORDER BY days_remaining ASC`)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/action-centre/dead-stock', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT * FROM v_dead_stock ORDER BY days_inactive DESC`)));
  } catch (error) { handleError(res, error); }
});

app.post('/api/action-centre/write-off', async (req, res) => {
  try {
    const batchId = positiveNumber(req.body.batch_id, 'Batch');
    const quantity = positiveNumber(req.body.quantity, 'Quantity');
    const reason = requiredText(req.body.reason, 'Reason', 250);

    const result = await withTransaction(async () => {
      const batchCheck = rows(await query(
        `SELECT batch_id, quantity_available FROM medicine_batch WHERE batch_id = :batchId`,
        { batchId }
      ));
      if (!batchCheck.length) throw new AppError('Batch not found', 404);
      if (batchCheck[0].QUANTITY_AVAILABLE < quantity) {
        throw new AppError(`Cannot write off ${quantity} units; only ${batchCheck[0].QUANTITY_AVAILABLE} available`, 400);
      }

      await query(
        `INSERT INTO stock_adjustments (batch_id, adjustment_type, quantity, reason, created_by)
         VALUES (:batchId, 'WRITE_OFF', :quantity, :reason, 'Shopkeeper')`,
        { batchId, quantity, reason }
      );

      await query(
        `UPDATE medicine_batch SET quantity_available = quantity_available - :quantity WHERE batch_id = :batchId`,
        { batchId, quantity }
      );

      return { message: `Successfully wrote off ${quantity} units.` };
    });

    res.json(result);
  } catch (error) { handleError(res, error); }
});

app.post('/api/action-centre/return-supplier', async (req, res) => {
  try {
    const batchId = positiveNumber(req.body.batch_id, 'Batch');
    const quantity = positiveNumber(req.body.quantity, 'Quantity');
    const reason = requiredText(req.body.reason, 'Reason', 250);

    const result = await withTransaction(async () => {
      const batchCheck = rows(await query(
        `SELECT batch_id, quantity_available FROM medicine_batch WHERE batch_id = :batchId`,
        { batchId }
      ));
      if (!batchCheck.length) throw new AppError('Batch not found', 404);
      if (batchCheck[0].QUANTITY_AVAILABLE < quantity) {
        throw new AppError(`Cannot return ${quantity} units; only ${batchCheck[0].QUANTITY_AVAILABLE} available`, 400);
      }

      await query(
        `INSERT INTO stock_adjustments (batch_id, adjustment_type, quantity, reason, created_by)
         VALUES (:batchId, 'RETURN_SUPPLIER', :quantity, :reason, 'Shopkeeper')`,
        { batchId, quantity, reason }
      );

      await query(
        `UPDATE medicine_batch SET quantity_available = quantity_available - :quantity WHERE batch_id = :batchId`,
        { batchId, quantity }
      );

      return { message: `Successfully returned ${quantity} units to supplier.` };
    });

    res.json(result);
  } catch (error) { handleError(res, error); }
});

app.get('/api/audit-logs', async (req, res) => {
  try {
    const table = optionalText(req.query.table, 50);
    const action = optionalText(req.query.action, 20);
    let sql = `SELECT id, table_name, action, record_id, old_value, new_value, changed_at, entity_name
               FROM vw_audit_activity WHERE 1=1`;
    const binds = {};
    if (table && table !== 'ALL') {
      sql += ' AND table_name = :table';
      binds.table = table;
    }
    if (action && action !== 'ALL') {
      sql += ' AND action = :action';
      binds.action = action;
    }
    sql += ' ORDER BY id DESC FETCH FIRST 100 ROWS ONLY';
    res.json(rows(await query(sql, binds)));
  } catch (error) { handleError(res, error); }
});

// ============================================================
// TASK 1: Batch Journey (Traceability)
// ============================================================
app.get('/api/batch-journey/:batchNumber', async (req, res) => {
  try {
    const batchNumber = requiredText(req.params.batchNumber, 'Batch number', 50);
    const result = rows(await query(
      `SELECT * FROM v_batch_journey WHERE batch_number = :batchNumber`,
      { batchNumber }
    ));
    if (!result.length) throw new AppError('Batch not found', 404);
    res.json(result);
  } catch (error) { handleError(res, error); }
});

// ============================================================
// TASK 2: Recall
// ============================================================
app.get('/api/batches/:id/recall-customers', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Batch');
    const result = rows(await query(
      `SELECT * FROM v_recall_customers WHERE batch_id = :id`,
      { id }
    ));
    res.json(result);
  } catch (error) { handleError(res, error); }
});

app.post('/api/batches/:id/recall', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Batch');
    const result = await query(
      `UPDATE medicine_batch SET status = 'RECALLED' WHERE batch_id = :id AND status = 'ACTIVE'`,
      { id },
      { autoCommit: true }
    );
    if (!result.rowsAffected) throw new AppError('Batch not found or already recalled', 404);
    res.json({ message: 'Batch marked as recalled' });

    // Background: automatically email affected stores and customers (via v_recall_customers)
    setImmediate(async () => {
      try {
        const storeRecipients = rows(await query(`
          SELECT DISTINCT s.store_id, s.store_name, s.email AS store_email, b.batch_number, m.medicine_name
          FROM purchase p
          JOIN purchase_item pi ON pi.purchase_id = p.purchase_id
          JOIN stores s ON s.store_id = p.store_id
          JOIN medicine_batch b ON b.batch_id = pi.batch_id
          JOIN medicine m ON m.medicine_id = b.medicine_id
          WHERE pi.batch_id = :id
        `, { id }));

        for (const st of storeRecipients) {
          const dest = st.STORE_EMAIL || st.store_email;
          if (dest) {
            const sub = `[CRITICAL RECALL] Batch Recall: ${st.MEDICINE_NAME || st.medicine_name} (Batch: ${st.BATCH_NUMBER || st.batch_number})`;
            const text = `URGENT RECALL: Batch ${st.BATCH_NUMBER || st.batch_number} of ${st.MEDICINE_NAME || st.medicine_name} has been marked RECALLED. Quarantine remaining units immediately.`;
            await executeEmailDelivery({
              query, eventType: 'RECALL', eventId: id, direction: 'SUPPLIER_TO_SHOP',
              recipientType: 'STORE', recipientId: st.STORE_ID || st.store_id,
              to: dest, subject: sub, html: `<p>${text}</p>`, text
            });
          }
        }

        const custRecipients = rows(await query(`
          SELECT DISTINCT customer_id, customer_name, email, medicine_name, batch_number
          FROM v_recall_customers WHERE batch_id = :id
        `, { id }));

        for (const cust of custRecipients) {
          const cEmail = cust.EMAIL || cust.email;
          if (cEmail && isValidEmail(cEmail)) {
            const sub = `IMPORTANT SAFETY RECALL: ${cust.MEDICINE_NAME || cust.medicine_name} (Batch: ${cust.BATCH_NUMBER || cust.batch_number})`;
            const text = `Dear ${cust.CUSTOMER_NAME || cust.customer_name},\nPlease stop using ${cust.MEDICINE_NAME || cust.medicine_name} (Batch ${cust.BATCH_NUMBER || cust.batch_number}) immediately and return it to your pharmacy.`;
            await executeEmailDelivery({
              query, eventType: 'RECALL', eventId: id, direction: 'SHOP_TO_CUSTOMER',
              recipientType: 'CUSTOMER', recipientId: cust.CUSTOMER_ID || cust.customer_id,
              to: cEmail, subject: sub, html: `<p>${text.replace(/\n/g, '<br>')}</p>`, text
            });
          }
        }
      } catch (bgErr) { console.error('[BG] Batch recall email error:', bgErr.message); }
    });
  } catch (error) { handleError(res, error); }
});

// ============================================================
// Phase 5: Substitutes & GST Invoice
// ============================================================
app.get('/api/medicines/:id/substitutes', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Medicine');
    res.json(rows(await query(
      `SELECT * FROM v_drug_substitutes WHERE medicine_id = :id AND available_stock > 0`,
      { id }
    )));
  } catch (error) { handleError(res, error); }
});

app.get('/api/sales/:id/invoice', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Sale');
    const lineItems = rows(await query(
      `SELECT * FROM v_gst_invoice_lines WHERE sale_id = :id`, { id }
    ));
    if (!lineItems.length) throw new AppError('Sale not found', 404);
    const first = lineItems[0];
    const totals = lineItems.reduce((acc, li) => {
      acc.taxable += Number(li.TAXABLE_AMOUNT || 0);
      acc.cgst += Number(li.CGST_AMOUNT || 0);
      acc.sgst += Number(li.SGST_AMOUNT || 0);
      acc.grand += Number(li.LINE_TOTAL || 0);
      return acc;
    }, { taxable: 0, cgst: 0, sgst: 0, grand: 0 });
    res.json({
      invoice_number: `INV-${String(id).padStart(6, '0')}`,
      sale_id: id,
      sale_date: first.SALE_DATE,
      store_name: first.STORE_NAME || 'Central Store',
      store_address: first.STORE_ADDRESS || '',
      store_gstin: first.STORE_GSTIN || '',
      shopkeeper_name: first.SHOPKEEPER_NAME || '',
      customer_name: first.CUSTOMER_NAME || 'Walk-in Customer',
      customer_phone: first.CUSTOMER_PHONE || '',
      customer_email: first.CUSTOMER_EMAIL || '',
      doctor_name: first.DOCTOR_NAME || '',
      prescription_number: first.PRESCRIPTION_NUMBER || '',
      line_items: lineItems,
      totals
    });
  } catch (error) { handleError(res, error); }
});

// ============================================================
// TASK 3: Customer History
// ============================================================
app.get('/api/customers', async (_req, res) => {
  try {
    res.json(rows(await query(
      `SELECT customer_id, customer_name, phone, email FROM customer ORDER BY customer_name`
    )));
  } catch (error) { handleError(res, error); }
});

app.post('/api/customers', async (req, res) => {
  try {
    const customerName = requiredText(req.body.customer_name, 'Customer name', 150);
    const phone = optionalPhone(req.body.phone);
    const email = optionalEmail(req.body.email);
    const result = await query(
      `INSERT INTO customer (customer_name, phone, email)
       VALUES (:customerName, :phone, :email)
       RETURNING customer_id INTO :id`,
      { customerName, phone, email, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } },
      { autoCommit: true }
    );
    const customerId = result.outBinds?.id?.[0];
    const created = rows(await query(
      `SELECT customer_id, customer_name, phone, email FROM customer WHERE customer_id = :customerId`,
      { customerId }
    ))[0];
    res.status(201).json({ message: 'Customer added', customer: created });
  } catch (error) { handleError(res, error); }
});

app.put('/api/customers/:id', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Customer');
    const customerName = requiredText(req.body.customer_name, 'Customer name', 150);
    const phone = optionalPhone(req.body.phone);
    const email = optionalEmail(req.body.email);
    const result = await query(
      `UPDATE customer SET customer_name = :customerName, phone = :phone, email = :email WHERE customer_id = :id`,
      { id, customerName, phone, email },
      { autoCommit: true }
    );
    if (!result.rowsAffected) throw new AppError('Customer not found', 404);
    const updated = rows(await query(
      `SELECT customer_id, customer_name, phone, email FROM customer WHERE customer_id = :id`,
      { id }
    ))[0];
    res.json({ message: 'Customer updated', customer: updated });
  } catch (error) { handleError(res, error); }
});

app.get('/api/customers/:id/history', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Customer');
    const result = rows(await query(
      `SELECT * FROM v_customer_history WHERE customer_id = :id`,
      { id }
    ));
    res.json(result);
  } catch (error) { handleError(res, error); }
});

// ============================================================
// TASK 4: Global Search
// ============================================================
app.get('/api/search', async (req, res) => {
  try {
    const q = optionalText(req.query.q, 100);
    if (!q) return res.json({ medicines: [], batches: [], suppliers: [], customers: [] });
    const pattern = `%${q}%`;
    const [medicines, batches, suppliers, customers] = await Promise.all([
      query(`SELECT medicine_id, medicine_name, generic_name, strength FROM medicine
             WHERE medicine_name LIKE :pattern OR generic_name LIKE :pattern OR strength LIKE :pattern
             FETCH FIRST 8 ROWS ONLY`, { pattern }),
      query(`SELECT b.batch_id, b.batch_number, m.medicine_name, b.quantity_available, b.expiry_date
             FROM medicine_batch b JOIN medicine m ON m.medicine_id = b.medicine_id
             WHERE b.batch_number LIKE :pattern OR m.medicine_name LIKE :pattern
             FETCH FIRST 8 ROWS ONLY`, { pattern }),
      query(`SELECT supplier_id, supplier_name, contact_person, phone FROM supplier
             WHERE supplier_name LIKE :pattern OR contact_person LIKE :pattern
             FETCH FIRST 8 ROWS ONLY`, { pattern }),
      query(`SELECT customer_id, customer_name, phone, email FROM customer
             WHERE customer_name LIKE :pattern OR phone LIKE :pattern OR email LIKE :pattern
             FETCH FIRST 8 ROWS ONLY`, { pattern })
    ]);
    res.json({
      medicines: rows(medicines),
      batches: rows(batches),
      suppliers: rows(suppliers),
      customers: rows(customers)
    });
  } catch (error) { handleError(res, error); }
});

// ============================================================
// TASK 5: Sales Trend, Expiry Value, Reorder Suggestions
// ============================================================
app.get('/api/reports/sales-trend', async (req, res) => {
  try {
    const days = Number(req.query.days) === 30 ? 30 : 7;
    const startOffset = `'-${days - 1} days'`;
    const result = rows(await query(`
      WITH RECURSIVE dates(d) AS (
        SELECT DATE('now', '-${days - 1} days')
        UNION ALL
        SELECT DATE(d, '+1 day') FROM dates WHERE d < DATE('now')
      )
      SELECT dates.d AS sale_date,
        COALESCE(SUM(s.total_amount), 0) AS total
      FROM dates
      LEFT JOIN sale s ON s.sale_date = dates.d
      GROUP BY dates.d
      ORDER BY dates.d
    `));
    res.json(result);
  } catch (error) { handleError(res, error); }
});

app.get('/api/reports/expiry-value', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT * FROM v_expiry_value_at_risk`)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/reports/reorder-suggestions', async (_req, res) => {
  try {
    res.json(rows(await query(`SELECT * FROM v_reorder_suggestions`)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/reports/expiry-breakdown', async (_req, res) => {
  try {
    const result = rows(await query(`
      SELECT
        CASE
          WHEN b.expiry_date < DATE('now') THEN 'Expired'
          WHEN b.expiry_date <= DATE('now', '+30 days') THEN 'Under 30 days'
          WHEN b.expiry_date <= DATE('now', '+90 days') THEN '30–90 days'
          ELSE 'Safe (90+ days)'
        END AS category,
        SUM(b.quantity_available) AS units,
        COUNT(*) AS batch_count
      FROM medicine_batch b
      WHERE b.quantity_available > 0
      GROUP BY category
      ORDER BY MIN(b.expiry_date)
    `));
    res.json(result);
  } catch (error) { handleError(res, error); }
});

// ============================================================
// Phase 6: Safety Notice & Alert Chain
// ============================================================

app.get('/api/notify-config', (_req, res) => {
  const configured = isSmtpConfigured();
  const rawSender = process.env.MAIL_FROM || process.env.SMTP_USER || '';
  const masked = rawSender ? rawSender.replace(/^(.{2}).*(@.*)$/, '$1***$2') : '';
  res.json({
    emailConfigured: configured,
    emailStatus: configured ? 'Connected' : 'Not configured',
    senderAddress: masked,
    cronEnabled: process.env.EXPIRY_ALERT_CRON_ENABLED === 'true'
  });
});

// Shop Settings (Store #1)
app.get('/api/shop-settings', async (_req, res) => {
  try {
    const storeRows = rows(await query(`SELECT store_id, store_name, email, phone, address FROM stores WHERE store_id = 1`));
    if (!storeRows.length) throw new AppError('Store not found', 404);
    res.json(storeRows[0]);
  } catch (error) { handleError(res, error); }
});

app.put('/api/shop-settings', async (req, res) => {
  try {
    const email = optionalEmail(req.body.email);
    const phone = optionalPhone(req.body.phone);
    const storeName = optionalText(req.body.store_name, 100);
    const address = optionalText(req.body.address, 300);
    await query(`
      UPDATE stores SET
        email = COALESCE(:email, email),
        phone = COALESCE(:phone, phone),
        store_name = COALESCE(:storeName, store_name),
        address = COALESCE(:address, address)
      WHERE store_id = 1
    `, { email, phone, storeName, address }, { autoCommit: true });
    const updated = rows(await query(`SELECT store_id, store_name, email, phone, address FROM stores WHERE store_id = 1`));
    res.json({ message: 'Shop settings updated', store: updated[0] });
  } catch (error) { handleError(res, error); }
});

// Test Email Delivery
app.post('/api/notify-config/test-email', rateLimit(5, 60000), async (req, res) => {
  try {
    const to = requiredText(req.body.to, 'Email address', 150);
    if (!isValidEmail(to)) throw new AppError('Invalid email address', 400);
    const storeRows = rows(await query(`SELECT store_name, email, phone, address FROM stores WHERE store_id = 1`));
    const store = storeRows[0] || {};
    const { subject, html, text } = renderTestEmail({ to, store });
    const result = await executeEmailDelivery({
      query, eventType: 'TEST_EMAIL', eventId: Date.now(),
      direction: 'SUPPLIER_TO_SHOP', recipientType: 'STORE', recipientId: 1,
      to, subject, html, text, maxAttempts: 1
    });
    res.json({ message: result.success ? 'Test email sent successfully' : `Test email failed: ${result.error}`, ...result });
  } catch (error) { handleError(res, error); }
});

app.get('/api/safety-notices', async (req, res) => {
  try {
    const status = optionalText(req.query.status, 20);
    const type = optionalText(req.query.type, 30);
    const severity = optionalText(req.query.severity, 20);
    let sql = `
      SELECT sn.*, m.medicine_name, m.generic_name, m.dosage_form, m.strength,
             b.batch_number, b.expiry_date, b.quantity_available, b.status AS batch_status,
             sup.supplier_name,
             (SELECT COUNT(*) FROM notice_delivery nd WHERE nd.notice_id = sn.notice_id) AS total_deliveries,
             (SELECT COUNT(*) FROM notice_delivery nd WHERE nd.notice_id = sn.notice_id AND nd.status IN ('SENT', 'ACKNOWLEDGED')) AS sent_deliveries,
             (SELECT COUNT(*) FROM notice_delivery nd WHERE nd.notice_id = sn.notice_id AND nd.status = 'FAILED') AS failed_deliveries,
             (SELECT COUNT(*) FROM notice_delivery nd WHERE nd.notice_id = sn.notice_id AND nd.direction = 'SHOP_TO_CUSTOMER') AS customer_deliveries
      FROM safety_notice sn
      JOIN medicine_batch b ON b.batch_id = sn.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      JOIN supplier sup ON sup.supplier_id = sn.supplier_id
      WHERE 1=1
    `;
    const binds = {};
    if (status && status !== 'ALL') { sql += ' AND sn.status = :status'; binds.status = status; }
    if (type && type !== 'ALL') { sql += ' AND sn.notice_type = :type'; binds.type = type; }
    if (severity && severity !== 'ALL') { sql += ' AND sn.severity = :severity'; binds.severity = severity; }
    sql += ' ORDER BY sn.created_at DESC, sn.notice_id DESC';
    res.json(rows(await query(sql, binds)));
  } catch (error) { handleError(res, error); }
});

app.get('/api/safety-notices/:id', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Notice ID');
    const notices = rows(await query(`
      SELECT sn.*, m.medicine_name, m.generic_name, m.dosage_form, m.strength,
             b.batch_number, b.expiry_date, b.quantity_available, b.status AS batch_status,
             sup.supplier_name, sup.phone AS supplier_phone, sup.email AS supplier_email
      FROM safety_notice sn
      JOIN medicine_batch b ON b.batch_id = sn.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      JOIN supplier sup ON sup.supplier_id = sn.supplier_id
      WHERE sn.notice_id = :id
    `, { id }));
    if (!notices.length) throw new AppError('Safety notice not found', 404);
    const notice = notices[0];
    const deliveries = rows(await query(`
      SELECT nd.*,
        CASE
          WHEN nd.recipient_type = 'STORE' THEN (SELECT store_name FROM stores WHERE store_id = nd.recipient_id)
          WHEN nd.recipient_type = 'SHOPKEEPER' THEN (SELECT name FROM shopkeepers WHERE shopkeeper_id = nd.recipient_id)
          WHEN nd.recipient_type = 'CUSTOMER' THEN (SELECT customer_name FROM customer WHERE customer_id = nd.recipient_id)
          WHEN nd.recipient_type = 'SUPPLIER' THEN (SELECT supplier_name FROM supplier WHERE supplier_id = nd.recipient_id)
          ELSE 'Recipient #' || nd.recipient_id
        END AS recipient_name
      FROM notice_delivery nd
      WHERE nd.notice_id = :id
      ORDER BY nd.delivery_id ASC
    `, { id }));

    const maskedDeliveries = deliveries.map(d => ({
      ...d,
      masked_destination: maskDestination(d.DESTINATION || d.destination, d.CHANNEL || d.channel)
    }));

    res.json({ ...notice, deliveries: maskedDeliveries });
  } catch (error) { handleError(res, error); }
});

app.post('/api/safety-notices', rateLimit(30), async (req, res) => {
  try {
    const batchId = positiveNumber(req.body.batch_id, 'Batch ID');
    const noticeType = requiredText(req.body.notice_type, 'Notice type', 30).toUpperCase();
    if (!['RECALL', 'QUALITY_ISSUE', 'MISPLACED_OR_MISLABELLED', 'EXPIRY_WARNING'].includes(noticeType)) {
      throw new AppError('Invalid notice type', 400);
    }
    const severity = requiredText(req.body.severity, 'Severity', 20).toUpperCase();
    if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(severity)) {
      throw new AppError('Invalid severity level', 400);
    }
    const title = requiredText(req.body.title, 'Title', 250);
    const message = requiredText(req.body.message, 'Message', 2000);
    const actionRequired = requiredText(req.body.action_required, 'Action required', 1000);
    const createdBy = optionalText(req.body.created_by, 100) || 'Supplier Regulatory';

    const batchRows = rows(await query(`
      SELECT b.batch_id, b.batch_number, b.expiry_date, b.quantity_available, b.status,
             m.medicine_name, m.generic_name
      FROM medicine_batch b
      JOIN medicine m ON m.medicine_id = b.medicine_id
      WHERE b.batch_id = :batchId
    `, { batchId }));
    if (!batchRows.length) throw new AppError('Batch not found', 404);
    const batch = batchRows[0];

    let supplierId = req.body.supplier_id ? Number(req.body.supplier_id) : null;
    if (!supplierId) {
      const pRow = rows(await query(`
        SELECT p.supplier_id FROM purchase p
        JOIN purchase_item pi ON pi.purchase_id = p.purchase_id
        WHERE pi.batch_id = :batchId
        ORDER BY p.purchase_date DESC LIMIT 1
      `, { batchId }));
      supplierId = pRow.length ? (pRow[0].SUPPLIER_ID || pRow[0].supplier_id) : 1;
    }

    const supRows = rows(await query(`SELECT supplier_name FROM supplier WHERE supplier_id = :supplierId`, { supplierId }));
    const supplierName = supRows.length ? (supRows[0].SUPPLIER_NAME || supRows[0].supplier_name) : 'Supplier';

    const noticeId = await withTransaction(async (conn) => {
      const insertRes = await conn.execute(`
        INSERT INTO safety_notice
        (batch_id, supplier_id, notice_type, severity, title, message, action_required, created_by, status)
        VALUES (:batchId, :supplierId, :noticeType, :severity, :title, :message, :actionRequired, :createdBy, 'OPEN')
        RETURNING notice_id INTO :id
      `, {
        batchId, supplierId, noticeType, severity, title, message, actionRequired, createdBy,
        id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
      });
      const newId = insertRes.outBinds.id[0];

      if (noticeType === 'RECALL' && (severity === 'HIGH' || severity === 'CRITICAL')) {
        await conn.execute(`
          UPDATE medicine_batch SET status = 'RECALLED' WHERE batch_id = :batchId
        `, { batchId });
      }

      await conn.execute(`
        INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
        VALUES ('safety_notice', 'INSERT', :newId, NULL, :newVal)
      `, {
        newId,
        newVal: JSON.stringify({ batch_id: batchId, notice_type: noticeType, severity, title })
      });

      const notifType = noticeType === 'RECALL' ? 'EXPIRED' : 'EXPIRING_30';
      await conn.execute(`
        INSERT OR IGNORE INTO notifications (type, title, message, entity_type, entity_id, created_date)
        VALUES (:notifType, :notifTitle, :notifMsg, 'batch', :batchId, DATE('now'))
      `, {
        notifType,
        notifTitle: `[${noticeType}] ${title.slice(0, 50)}`,
        notifMsg: `Safety Notice: ${noticeType} on batch ${batch.BATCH_NUMBER || batch.batch_number} (${batch.MEDICINE_NAME || batch.medicine_name}). ${actionRequired.slice(0, 100)}`,
        batchId
      });

      return newId;
    });

    const recipientRows = rows(await query(`
      SELECT DISTINCT p.store_id, st.store_name, st.email AS store_email, st.phone AS store_phone,
                      sk.shopkeeper_id, sk.name AS shopkeeper_name, sk.email AS shopkeeper_email, sk.phone AS shopkeeper_phone
      FROM purchase p
      JOIN purchase_item pi ON pi.purchase_id = p.purchase_id
      LEFT JOIN stores st ON st.store_id = p.store_id
      LEFT JOIN shopkeepers sk ON sk.store_id = st.store_id
      WHERE pi.batch_id = :batchId
    `, { batchId }));

    const template = renderTemplates({
      audience: 'SUPPLIER_TO_SHOP',
      noticeType,
      severity,
      data: {
        medicineName: batch.MEDICINE_NAME || batch.medicine_name,
        batchNumber: batch.BATCH_NUMBER || batch.batch_number,
        expiryDate: batch.EXPIRY_DATE || batch.expiry_date,
        supplierName,
        actionRequired,
        message
      }
    });

    let dispatchedCount = 0;
    const processedRecipients = new Set();

    for (const r of recipientRows) {
      const storeId = r.STORE_ID || r.store_id;
      const storeEmail = r.STORE_EMAIL || r.store_email;
      if (storeId && storeEmail && !processedRecipients.has(`STORE_${storeId}_EMAIL`)) {
        processedRecipients.add(`STORE_${storeId}_EMAIL`);
        const delRes = await executeDelivery({ channel: 'EMAIL', destination: storeEmail, subject: template.subject, body: template.body });
        await query(`
          INSERT OR IGNORE INTO notice_delivery
          (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message, attempts, provider_message_id, sent_at)
          VALUES (:noticeId, 'SUPPLIER_TO_SHOP', 'STORE', :storeId, 'EMAIL', :dest, :sub, :body, :status, :errMsg, :attempts, :msgId, :sentAt)
        `, {
          noticeId, storeId, dest: storeEmail, sub: template.subject, body: template.body,
          status: delRes.status, errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId,
          sentAt: delRes.status === 'SENT' ? new Date().toISOString() : null
        });
        dispatchedCount++;
      }

      const skId = r.SHOPKEEPER_ID || r.shopkeeper_id;
      const skEmail = r.SHOPKEEPER_EMAIL || r.shopkeeper_email;
      const rawSkPhone = r.SHOPKEEPER_PHONE || r.shopkeeper_phone;
      const skPhone = normalizePhone(rawSkPhone);

      if (skId && skEmail && !processedRecipients.has(`SK_${skId}_EMAIL`)) {
        processedRecipients.add(`SK_${skId}_EMAIL`);
        const delRes = await executeDelivery({ channel: 'EMAIL', destination: skEmail, subject: template.subject, body: template.body });
        await query(`
          INSERT OR IGNORE INTO notice_delivery
          (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message, attempts, provider_message_id, sent_at)
          VALUES (:noticeId, 'SUPPLIER_TO_SHOP', 'SHOPKEEPER', :skId, 'EMAIL', :dest, :sub, :body, :status, :errMsg, :attempts, :msgId, :sentAt)
        `, {
          noticeId, skId, dest: skEmail, sub: template.subject, body: template.body,
          status: delRes.status, errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId,
          sentAt: delRes.status === 'SENT' ? new Date().toISOString() : null
        });
        dispatchedCount++;
      }

      if (skId && skPhone && !processedRecipients.has(`SK_${skId}_SMS`)) {
        processedRecipients.add(`SK_${skId}_SMS`);
        const delRes = await executeDelivery({ channel: 'SMS', destination: skPhone, body: template.sms });
        await query(`
          INSERT OR IGNORE INTO notice_delivery
          (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message, attempts, provider_message_id, sent_at)
          VALUES (:noticeId, 'SUPPLIER_TO_SHOP', 'SHOPKEEPER', :skId, 'SMS', :dest, NULL, :body, :status, :errMsg, :attempts, :msgId, :sentAt)
        `, {
          noticeId, skId, dest: skPhone, body: template.sms,
          status: delRes.status, errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId,
          sentAt: delRes.status === 'SENT' ? new Date().toISOString() : null
        });
        dispatchedCount++;
      }
    }

    res.status(201).json({
      message: 'Safety notice created and dispatched to stores and shopkeepers',
      notice_id: noticeId,
      status: 'OPEN',
      dispatched_messages: dispatchedCount
    });

    // Background: automatically email affected customers (via v_recall_customers)
    setImmediate(async () => {
      try {
        const custRows = rows(await query(`
          SELECT DISTINCT customer_id, customer_name, email, medicine_name, batch_number
          FROM v_recall_customers WHERE batch_id = :batchId
        `, { batchId }));
        for (const cust of custRows) {
          const cEmail = cust.EMAIL || cust.email;
          if (cEmail && isValidEmail(cEmail)) {
            const sub = `SAFETY ADVISORY [${severity}]: ${cust.MEDICINE_NAME || cust.medicine_name} (Batch: ${cust.BATCH_NUMBER || cust.batch_number})`;
            const text = `Dear ${cust.CUSTOMER_NAME || cust.customer_name},\nSafety Notice [${noticeType}]: ${title}\nAction Required: ${actionRequired}\nPlease contact your pharmacy.`;
            await executeEmailDelivery({
              query, eventType: 'SAFETY_NOTICE', eventId: noticeId, noticeId,
              direction: 'SHOP_TO_CUSTOMER', recipientType: 'CUSTOMER',
              recipientId: cust.CUSTOMER_ID || cust.customer_id,
              to: cEmail, subject: sub, html: `<p>${text.replace(/\n/g, '<br>')}</p>`, text
            });
          }
        }
      } catch (bgErr) { console.error('[BG] Safety notice customer email error:', bgErr.message); }
    });
  } catch (error) { handleError(res, error); }
});

app.get('/api/safety-notices/:id/affected-customers', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Notice ID');
    const nRows = rows(await query(`SELECT batch_id FROM safety_notice WHERE notice_id = :id`, { id }));
    if (!nRows.length) throw new AppError('Safety notice not found', 404);
    const batchId = nRows[0].BATCH_ID || nRows[0].batch_id;

    const customers = rows(await query(`
      SELECT c.customer_id, c.customer_name, c.phone, c.email,
             COALESCE(c.notify_email, 1) AS notify_email,
             COALESCE(c.notify_sms, 1) AS notify_sms,
             SUM(si.quantity) AS quantity_bought,
             MAX(s.sale_date) AS last_purchase_date,
             (SELECT COUNT(*) FROM notice_delivery nd
              WHERE nd.notice_id = :id AND nd.recipient_id = c.customer_id
                AND nd.status IN ('SENT', 'ACKNOWLEDGED')) AS already_notified,
             (SELECT nd2.sent_at FROM notice_delivery nd2
              WHERE nd2.notice_id = :id AND nd2.recipient_id = c.customer_id
                AND nd2.status IN ('SENT', 'ACKNOWLEDGED')
              ORDER BY nd2.sent_at DESC LIMIT 1) AS alerted_at
      FROM sale_item si
      JOIN sale s ON s.sale_id = si.sale_id
      JOIN customer c ON c.customer_id = s.customer_id
      WHERE si.batch_id = :batchId
      GROUP BY c.customer_id, c.customer_name, c.phone, c.email, c.notify_email, c.notify_sms
      ORDER BY c.customer_name ASC
    `, { id, batchId }));

    res.json(customers.map(c => ({
      ...c,
      has_valid_phone: !!normalizePhone(c.PHONE || c.phone),
      has_valid_email: isValidEmail(c.EMAIL || c.email)
    })));
  } catch (error) { handleError(res, error); }
});

app.post('/api/safety-notices/:id/notify-customers', rateLimit(30), async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Notice ID');
    const channels = Array.isArray(req.body.channels) && req.body.channels.length > 0 ? req.body.channels : ['EMAIL', 'SMS'];
    const customNote = optionalText(req.body.custom_note, 300);
    // Optional list of customer IDs to restrict sending (frontend passes only selected pending ones)
    const requestedIds = Array.isArray(req.body.customer_ids) ? req.body.customer_ids.map(Number).filter(n => n > 0) : null;

    const nRows = rows(await query(`
      SELECT sn.*, m.medicine_name, b.batch_number, b.expiry_date, sup.supplier_name
      FROM safety_notice sn
      JOIN medicine_batch b ON b.batch_id = sn.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      JOIN supplier sup ON sup.supplier_id = sn.supplier_id
      WHERE sn.notice_id = :id
    `, { id }));
    if (!nRows.length) throw new AppError('Safety notice not found', 404);
    const notice = nRows[0];
    const batchId = notice.BATCH_ID || notice.batch_id;

    const customerRows = rows(await query(`
      SELECT DISTINCT c.customer_id, c.customer_name, c.phone, c.email,
             COALESCE(c.notify_email, 1) AS notify_email,
             COALESCE(c.notify_sms, 1) AS notify_sms,
             st.store_name, st.phone AS store_phone, st.address AS store_address
      FROM sale_item si
      JOIN sale s ON s.sale_id = si.sale_id
      JOIN customer c ON c.customer_id = s.customer_id
      LEFT JOIN stores st ON st.store_id = s.store_id
      WHERE si.batch_id = :batchId
    `, { batchId }));

    // ── Load all already-SENT deliveries for this notice in one query ──
    const sentDeliveries = rows(await query(`
      SELECT recipient_id, channel, sent_at
      FROM notice_delivery
      WHERE notice_id = :id AND status IN ('SENT', 'ACKNOWLEDGED')
    `, { id }));
    // Build a Set for O(1) lookup: "customerId:CHANNEL"
    const alreadySentKeys = new Set(sentDeliveries.map(d => `${d.RECIPIENT_ID || d.recipient_id}:${d.CHANNEL || d.channel}`));

    let sentCount = 0;
    let failedCount = 0;
    let skippedCount = 0;      // opted-out / no contact
    let skippedAlreadySentCount = 0;
    const skippedAlreadySentNames = [];

    for (const cust of customerRows) {
      const custId = cust.CUSTOMER_ID || cust.customer_id;
      const custName = cust.CUSTOMER_NAME || cust.customer_name;
      const rawPhone = cust.PHONE || cust.phone;
      const rawEmail = cust.EMAIL || cust.email;
      const notifyEmail = (cust.NOTIFY_EMAIL ?? cust.notify_email) !== 0;
      const notifySms = (cust.NOTIFY_SMS ?? cust.notify_sms) !== 0;

      // If frontend sent an explicit customer_ids filter, skip customers not in the list
      if (requestedIds !== null && !requestedIds.includes(custId)) continue;

      const templates = renderTemplates({
        audience: 'SHOP_TO_CUSTOMER',
        noticeType: notice.NOTICE_TYPE || notice.notice_type,
        severity: notice.SEVERITY || notice.severity,
        data: {
          customerName: custName,
          medicineName: notice.MEDICINE_NAME || notice.medicine_name,
          batchNumber: notice.BATCH_NUMBER || notice.batch_number,
          expiryDate: notice.EXPIRY_DATE || notice.expiry_date,
          storeName: cust.STORE_NAME || cust.store_name || 'MedLedger Central Pharmacy',
          storePhone: cust.STORE_PHONE || cust.store_phone || '080-22345678',
          storeAddress: cust.STORE_ADDRESS || cust.store_address || '',
          message: notice.MESSAGE || notice.message,
          customNote
        }
      });

      if (channels.includes('SMS')) {
        const phone = normalizePhone(rawPhone);
        const key = `${custId}:SMS`;
        if (alreadySentKeys.has(key)) {
          // Already sent via SMS — skip entirely, do NOT overwrite the SENT record
          skippedAlreadySentCount++;
          if (!skippedAlreadySentNames.includes(custName)) skippedAlreadySentNames.push(custName);
          // No DB write — the SENT row already exists and must not be overwritten
        } else if (!notifySms) {
          skippedCount++;
          await query(`
            INSERT OR IGNORE INTO notice_delivery
            (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message)
            VALUES (:id, 'SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'SMS', :dest, NULL, :body, 'SKIPPED', 'Customer opted out of SMS alerts')
          `, { id, custId, dest: rawPhone || 'NO_PHONE', body: templates.sms });
        } else if (!phone) {
          skippedCount++;
          await query(`
            INSERT OR IGNORE INTO notice_delivery
            (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message)
            VALUES (:id, 'SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'SMS', :dest, NULL, :body, 'SKIPPED', 'Invalid or missing phone number')
          `, { id, custId, dest: rawPhone || 'INVALID_PHONE', body: templates.sms });
        } else {
          const delRes = await executeDelivery({ channel: 'SMS', destination: phone, body: templates.sms });
          if (delRes.status === 'SENT') sentCount++; else failedCount++;
          await query(`
            INSERT INTO notice_delivery
            (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message, attempts, provider_message_id, sent_at)
            VALUES (:id, 'SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'SMS', :dest, NULL, :body, :status, :errMsg, :attempts, :msgId, :sentAt)
            ON CONFLICT(notice_id, direction, recipient_type, recipient_id, channel) DO UPDATE SET
              status = excluded.status,
              error_message = excluded.error_message,
              attempts = notice_delivery.attempts + excluded.attempts,
              provider_message_id = excluded.provider_message_id,
              sent_at = excluded.sent_at
            WHERE notice_delivery.status NOT IN ('SENT', 'ACKNOWLEDGED')
          `, {
            id, custId, dest: phone, body: templates.sms, status: delRes.status,
            errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId,
            sentAt: delRes.status === 'SENT' ? new Date().toISOString() : null
          });
          // Update the alreadySentKeys so a double-send within the same call is also blocked
          if (delRes.status === 'SENT') alreadySentKeys.add(key);
        }
      }

      if (channels.includes('EMAIL')) {
        const email = isValidEmail(rawEmail) ? rawEmail.trim() : null;
        const key = `${custId}:EMAIL`;
        if (alreadySentKeys.has(key)) {
          skippedAlreadySentCount++;
          if (!skippedAlreadySentNames.includes(custName)) skippedAlreadySentNames.push(custName);
        } else if (!notifyEmail) {
          skippedCount++;
          await query(`
            INSERT OR IGNORE INTO notice_delivery
            (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message)
            VALUES (:id, 'SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'EMAIL', :dest, :sub, :body, 'SKIPPED', 'Customer opted out of email alerts')
          `, { id, custId, dest: rawEmail || 'NO_EMAIL', sub: templates.subject, body: templates.body });
        } else if (!email) {
          skippedCount++;
          await query(`
            INSERT OR IGNORE INTO notice_delivery
            (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message)
            VALUES (:id, 'SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'EMAIL', :dest, :sub, :body, 'SKIPPED', 'Invalid or missing email address')
          `, { id, custId, dest: rawEmail || 'INVALID_EMAIL', sub: templates.subject, body: templates.body });
        } else {
          const delRes = await executeDelivery({ channel: 'EMAIL', destination: email, subject: templates.subject, body: templates.body });
          if (delRes.status === 'SENT') sentCount++; else failedCount++;
          await query(`
            INSERT INTO notice_delivery
            (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message, attempts, provider_message_id, sent_at)
            VALUES (:id, 'SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'EMAIL', :dest, :sub, :body, :status, :errMsg, :attempts, :msgId, :sentAt)
            ON CONFLICT(notice_id, direction, recipient_type, recipient_id, channel) DO UPDATE SET
              status = excluded.status,
              error_message = excluded.error_message,
              attempts = notice_delivery.attempts + excluded.attempts,
              provider_message_id = excluded.provider_message_id,
              sent_at = excluded.sent_at
            WHERE notice_delivery.status NOT IN ('SENT', 'ACKNOWLEDGED')
          `, {
            id, custId, dest: email, sub: templates.subject, body: templates.body, status: delRes.status,
            errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId,
            sentAt: delRes.status === 'SENT' ? new Date().toISOString() : null
          });
          if (delRes.status === 'SENT') alreadySentKeys.add(key);
        }
      }
    }

    res.json({
      message: 'Customer alert dispatch completed',
      sent: sentCount,
      failed: failedCount,
      skipped: skippedCount,
      skippedAlreadySent: skippedAlreadySentCount,
      skippedAlreadySentNames,
      total: sentCount + failedCount + skippedCount + skippedAlreadySentCount
    });
  } catch (error) { handleError(res, error); }
});

const handleAcknowledgeOrReply = async (req, res, isReply = false) => {
  try {
    const id = positiveNumber(req.params.id, 'Notice ID');
    const replyMessage = optionalText(req.body.reply_message, 500) || (isReply ? 'Response from pharmacy' : 'Stock quarantined, dispensing halted.');
    const shopkeeperId = req.body.shopkeeper_id ? Number(req.body.shopkeeper_id) : 1;
    const storeId = req.body.store_id ? Number(req.body.store_id) : 1;

    const nRows = rows(await query(`
      SELECT sn.*, m.medicine_name, b.batch_number, sup.supplier_id, sup.supplier_name, sup.email AS supplier_email,
             st.store_name, st.phone AS store_phone, sk.name AS shopkeeper_name
      FROM safety_notice sn
      JOIN medicine_batch b ON b.batch_id = sn.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      JOIN supplier sup ON sup.supplier_id = sn.supplier_id
      LEFT JOIN stores st ON st.store_id = :storeId
      LEFT JOIN shopkeepers sk ON sk.shopkeeper_id = :shopkeeperId
      WHERE sn.notice_id = :id
    `, { id, storeId, shopkeeperId }));
    if (!nRows.length) throw new AppError('Safety notice not found', 404);
    const notice = nRows[0];

    await query(`UPDATE safety_notice SET status = 'ACKNOWLEDGED' WHERE notice_id = :id`, { id });

    await query(`
      UPDATE notice_delivery
      SET status = 'ACKNOWLEDGED', acknowledged_at = DATETIME('now')
      WHERE notice_id = :id AND direction = 'SUPPLIER_TO_SHOP'
    `, { id });

    const supplierEmail = notice.SUPPLIER_EMAIL || notice.supplier_email;
    const template = renderTemplates({
      audience: 'SHOP_TO_SUPPLIER',
      data: {
        medicineName: notice.MEDICINE_NAME || notice.medicine_name,
        batchNumber: notice.BATCH_NUMBER || notice.batch_number,
        supplierName: notice.SUPPLIER_NAME || notice.supplier_name,
        storeName: notice.STORE_NAME || notice.store_name || 'MedLedger Central Pharmacy',
        storePhone: notice.STORE_PHONE || notice.store_phone || '080-22345678',
        replyMessage
      }
    });

    if (supplierEmail) {
      const delRes = await executeDelivery({ channel: 'EMAIL', destination: supplierEmail, subject: template.subject, body: template.body });
      await query(`
        INSERT INTO notice_delivery
        (notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, attempts, provider_message_id, sent_at)
        VALUES (:id, 'SHOP_TO_SUPPLIER', 'SUPPLIER', :supId, 'EMAIL', :dest, :sub, :body, :status, 1, :msgId, DATETIME('now'))
        ON CONFLICT(notice_id, direction, recipient_type, recipient_id, channel) DO UPDATE SET
          status = excluded.status,
          body = excluded.body,
          sent_at = excluded.sent_at
      `, {
        id,
        supId: notice.SUPPLIER_ID || notice.supplier_id,
        dest: supplierEmail,
        sub: template.subject,
        body: template.body,
        status: delRes.status,
        msgId: delRes.providerMessageId
      });
    }

    await query(`
      INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
      VALUES ('safety_notice', 'UPDATE', :id, json_object('status', 'OPEN'), json_object('status', 'ACKNOWLEDGED', 'reply', :replyMessage))
    `, { id, replyMessage });

    res.json({ message: 'Safety notice acknowledged and supplier notified', status: 'ACKNOWLEDGED' });
  } catch (error) { handleError(res, error); }
};

app.post('/api/safety-notices/:id/acknowledge', rateLimit(30), (req, res) => handleAcknowledgeOrReply(req, res, false));
app.post('/api/safety-notices/:id/reply', rateLimit(30), (req, res) => handleAcknowledgeOrReply(req, res, true));

app.post('/api/safety-notices/:id/close', async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Notice ID');
    const notes = optionalText(req.body.notes, 500) || 'Resolved and closed by pharmacy.';
    const result = await query(`
      UPDATE safety_notice SET status = 'CLOSED' WHERE notice_id = :id
    `, { id });
    if (!result.rowsAffected) throw new AppError('Safety notice not found', 404);

    await query(`
      INSERT INTO audit_log (table_name, action, record_id, old_value, new_value)
      VALUES ('safety_notice', 'UPDATE', :id, NULL, json_object('status', 'CLOSED', 'notes', :notes))
    `, { id, notes });

    res.json({ message: 'Safety notice closed successfully', status: 'CLOSED' });
  } catch (error) { handleError(res, error); }
});

app.post('/api/batches/:id/expiry-alert-customers', rateLimit(30), async (req, res) => {
  try {
    const batchId = positiveNumber(req.params.id, 'Batch ID');
    const channels = Array.isArray(req.body.channels) && req.body.channels.length > 0 ? req.body.channels : ['EMAIL', 'SMS'];

    const bRows = rows(await query(`
      SELECT b.batch_id, b.batch_number, b.expiry_date, m.medicine_name
      FROM medicine_batch b
      JOIN medicine m ON m.medicine_id = b.medicine_id
      WHERE b.batch_id = :batchId
    `, { batchId }));
    if (!bRows.length) throw new AppError('Batch not found', 404);
    const batch = bRows[0];

    const customers = rows(await query(`
      SELECT DISTINCT c.customer_id, c.customer_name, c.phone, c.email,
             COALESCE(c.notify_email, 1) AS notify_email,
             COALESCE(c.notify_sms, 1) AS notify_sms,
             st.store_name, st.phone AS store_phone
      FROM sale_item si
      JOIN sale s ON s.sale_id = si.sale_id
      JOIN customer c ON c.customer_id = s.customer_id
      LEFT JOIN stores st ON st.store_id = s.store_id
      WHERE si.batch_id = :batchId
    `, { batchId }));

    let sentCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const cust of customers) {
      const custId = cust.CUSTOMER_ID || cust.customer_id;
      const templates = renderTemplates({
        audience: 'CUSTOMER_EXPIRY',
        data: {
          customerName: cust.CUSTOMER_NAME || cust.customer_name,
          medicineName: batch.MEDICINE_NAME || batch.medicine_name,
          batchNumber: batch.BATCH_NUMBER || batch.batch_number,
          expiryDate: batch.EXPIRY_DATE || batch.expiry_date,
          storeName: cust.STORE_NAME || cust.store_name || 'MedLedger Central Pharmacy',
          storePhone: cust.STORE_PHONE || cust.store_phone || '080-22345678'
        }
      });

      if (channels.includes('SMS')) {
        const rawPhone = cust.PHONE || cust.phone;
        const phone = normalizePhone(rawPhone);
        const notifySms = (cust.NOTIFY_SMS ?? cust.notify_sms) !== 0;

        if (!notifySms || !phone) {
          skippedCount++;
        } else {
          const delRes = await executeDelivery({ channel: 'SMS', destination: phone, body: templates.sms });
          if (delRes.status === 'SENT') sentCount++; else failedCount++;
          await query(`
            INSERT INTO notice_delivery
            (direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message, attempts, provider_message_id, sent_at)
            VALUES ('SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'SMS', :dest, NULL, :body, :status, :errMsg, :attempts, :msgId, :sentAt)
          `, {
            custId, dest: phone, body: templates.sms, status: delRes.status,
            errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId,
            sentAt: delRes.status === 'SENT' ? new Date().toISOString() : null
          });
        }
      }

      if (channels.includes('EMAIL')) {
        const rawEmail = cust.EMAIL || cust.email;
        const email = isValidEmail(rawEmail) ? rawEmail.trim() : null;
        const notifyEmail = (cust.NOTIFY_EMAIL ?? cust.notify_email) !== 0;

        if (!notifyEmail || !email) {
          skippedCount++;
        } else {
          const delRes = await executeDelivery({ channel: 'EMAIL', destination: email, subject: templates.subject, body: templates.body });
          if (delRes.status === 'SENT') sentCount++; else failedCount++;
          await query(`
            INSERT INTO notice_delivery
            (direction, recipient_type, recipient_id, channel, destination, subject, body, status, error_message, attempts, provider_message_id, sent_at)
            VALUES ('SHOP_TO_CUSTOMER', 'CUSTOMER', :custId, 'EMAIL', :dest, :sub, :body, :status, :errMsg, :attempts, :msgId, :sentAt)
          `, {
            custId, dest: email, sub: templates.subject, body: templates.body, status: delRes.status,
            errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId,
            sentAt: delRes.status === 'SENT' ? new Date().toISOString() : null
          });
        }
      }
    }

    res.json({
      message: 'Expiry alert notifications dispatched',
      sent: sentCount,
      skipped: skippedCount,
      failed: failedCount,
      total: sentCount + skippedCount + failedCount
    });
  } catch (error) { handleError(res, error); }
});

app.post('/api/notices/deliveries/:id/retry', rateLimit(30), async (req, res) => {
  try {
    const id = positiveNumber(req.params.id, 'Delivery ID');
    const dRows = rows(await query(`SELECT * FROM notice_delivery WHERE delivery_id = :id`, { id }));
    if (!dRows.length) throw new AppError('Delivery record not found', 404);
    const delivery = dRows[0];

    const dest = delivery.DESTINATION || delivery.destination;
    const channel = delivery.CHANNEL || delivery.channel;
    const body = delivery.BODY || delivery.body;
    const subject = delivery.SUBJECT || delivery.subject;

    const delRes = await executeDelivery({ channel, destination: dest, subject, body });
    await query(`
      UPDATE notice_delivery
      SET status = :status,
          error_message = :errMsg,
          attempts = attempts + :attempts,
          provider_message_id = COALESCE(:msgId, provider_message_id),
          sent_at = CASE WHEN :status = 'SENT' THEN DATETIME('now') ELSE sent_at END
      WHERE delivery_id = :id
    `, {
      id, status: delRes.status, errMsg: delRes.error, attempts: delRes.attempts, msgId: delRes.providerMessageId
    });

    res.json({ message: `Delivery retry result: ${delRes.status}`, status: delRes.status });
  } catch (error) { handleError(res, error); }
});

app.get('/api/notice-deliveries', async (req, res) => {
  try {
    const status = optionalText(req.query.status, 20);
    const direction = optionalText(req.query.direction, 30);
    const channel = optionalText(req.query.channel, 10);
    const noticeId = req.query.notice_id ? Number(req.query.notice_id) : null;

    let sql = `
      SELECT nd.*,
             sn.title AS notice_title, sn.notice_type, sn.severity,
             CASE
               WHEN nd.recipient_type = 'STORE' THEN (SELECT store_name FROM stores WHERE store_id = nd.recipient_id)
               WHEN nd.recipient_type = 'SHOPKEEPER' THEN (SELECT name FROM shopkeepers WHERE shopkeeper_id = nd.recipient_id)
               WHEN nd.recipient_type = 'CUSTOMER' THEN (SELECT customer_name FROM customer WHERE customer_id = nd.recipient_id)
               WHEN nd.recipient_type = 'SUPPLIER' THEN (SELECT supplier_name FROM supplier WHERE supplier_id = nd.recipient_id)
               ELSE 'Recipient #' || nd.recipient_id
             END AS recipient_name
      FROM notice_delivery nd
      LEFT JOIN safety_notice sn ON sn.notice_id = nd.notice_id
      WHERE 1=1
    `;
    const binds = {};
    if (status && status !== 'ALL') { sql += ' AND nd.status = :status'; binds.status = status; }
    if (direction && direction !== 'ALL') { sql += ' AND nd.direction = :direction'; binds.direction = direction; }
    if (channel && channel !== 'ALL') { sql += ' AND nd.channel = :channel'; binds.channel = channel; }
    if (noticeId) { sql += ' AND nd.notice_id = :noticeId'; binds.noticeId = noticeId; }

    sql += ' ORDER BY nd.created_at DESC, nd.delivery_id DESC FETCH FIRST 150 ROWS ONLY';
    const deliveries = rows(await query(sql, binds));

    res.json(deliveries.map(d => ({
      ...d,
      masked_destination: maskDestination(d.DESTINATION || d.destination, d.CHANNEL || d.channel)
    })));
  } catch (error) { handleError(res, error); }
});

app.use((req, res) => {
  if (req.accepts('html')) {
    res.status(404).send(`<!DOCTYPE html>
<html><head><title>MedLedger API</title>
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}.card{background:#1e293b;padding:32px;border-radius:12px;max-width:460px;text-align:center;border:1px solid #334155}h1{font-size:20px;color:#38bdf8;margin-top:0}p{color:#94a3b8;font-size:14px;line-height:1.6}.btn{display:inline-block;margin-top:16px;padding:10px 20px;background:#0284c7;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px}</style>
</head><body><div class="card"><h1>MedLedger Backend API</h1><p>This is the API server (port 5001). Open the MedLedger web application at <strong>http://localhost:5173</strong>.</p><a class="btn" href="http://localhost:5173">Open MedLedger UI</a></div></body></html>`);
  } else {
    res.status(404).json({ error: 'Endpoint not found', uiUrl: 'http://localhost:5173' });
  }
});
app.listen(port, () => console.log(`Pharma API running at http://localhost:${port}`));
