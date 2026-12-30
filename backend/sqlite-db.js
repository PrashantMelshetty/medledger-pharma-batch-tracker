import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import 'dotenv/config';
import { normalizePhone, normalizeEmail } from './validators.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let dbInstance = null;

export function getDatabase() {
  if (dbInstance) return dbInstance;

  const defaultDbPath = path.resolve(__dirname, '../database/sqlite/pharma.db');
  const dbPath = process.env.SQLITE_DB_PATH || defaultDbPath;
  const dbDir = path.dirname(dbPath);

  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  // Register custom compatibility functions for Oracle syntax with varargs support
  db.function('NVL', { varargs: true }, (...args) => (args[0] != null ? args[0] : args[1]));
  db.function('TRUNC', { varargs: true }, (...args) => (args[0] ? String(args[0]).split(' ')[0] : new Date().toISOString().split('T')[0]));
  db.function('TO_CHAR', { varargs: true }, (...args) => (args[0] != null ? String(args[0]) : null));
  db.function('TO_DATE', { varargs: true }, (...args) => (args[0] != null ? String(args[0]) : null));
  db.function('SYSDATE', { varargs: true }, () => new Date().toISOString().split('T')[0]);
  db.function('get_total_stock', { varargs: true }, (...args) => {
    const medId = args[0];
    const row = db.prepare('SELECT COALESCE(SUM(quantity_available), 0) total FROM medicine_batch WHERE medicine_id = ?').get(medId);
    return row?.total ?? 0;
  });

  // Dual view for Oracle "FROM dual" compatibility
  db.exec('CREATE VIEW IF NOT EXISTS dual AS SELECT 1 AS dummy;');

  // Auto-initialize schema and seed data if category table is missing
  const tableCheck = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='category'").get();
  if (!tableCheck) {
    const schemaPath = path.resolve(__dirname, '../database/sqlite/schema.sql');
    const seedPath = path.resolve(__dirname, '../database/sqlite/seed.sql');

    if (fs.existsSync(schemaPath)) {
      db.exec(fs.readFileSync(schemaPath, 'utf8'));
    }

    // Add status column to medicine_batch before seeding
    addStatusColumn(db);

    if (fs.existsSync(seedPath)) {
      db.exec(fs.readFileSync(seedPath, 'utf8'));
    }
  } else {
    // Existing DB — ensure status column exists
    addStatusColumn(db);
  }

  // Load feature extensions (audit log, charts, etc.)
  const featuresPath = path.resolve(__dirname, '../database/sqlite/features.sql');
  if (fs.existsSync(featuresPath)) {
    db.exec(fs.readFileSync(featuresPath, 'utf8'));
  }

  // Load traceability extensions (batch journey, recall, customer history, etc.)
  const traceabilityPath = path.resolve(__dirname, '../database/sqlite/traceability.sql');
  if (fs.existsSync(traceabilityPath)) {
    db.exec(fs.readFileSync(traceabilityPath, 'utf8'));
  }

  // Load Phase 1 extensions (Stores, Shopkeepers, Payments)
  loadPhase1(db);

  dbInstance = db;
  return dbInstance;
}

function loadPhase1(db) {
  try {
    const pCols = db.prepare("PRAGMA table_info(purchase)").all();
    if (!pCols.some(c => c.name === 'store_id')) {
      db.exec("ALTER TABLE purchase ADD COLUMN store_id INTEGER REFERENCES stores(store_id);");
    }
    if (!pCols.some(c => c.name === 'shopkeeper_id')) {
      db.exec("ALTER TABLE purchase ADD COLUMN shopkeeper_id INTEGER REFERENCES shopkeepers(shopkeeper_id);");
    }

    const sCols = db.prepare("PRAGMA table_info(sale)").all();
    if (!sCols.some(c => c.name === 'store_id')) {
      db.exec("ALTER TABLE sale ADD COLUMN store_id INTEGER REFERENCES stores(store_id);");
    }
    if (!sCols.some(c => c.name === 'shopkeeper_id')) {
      db.exec("ALTER TABLE sale ADD COLUMN shopkeeper_id INTEGER REFERENCES shopkeepers(shopkeeper_id);");
    }
    if (!sCols.some(c => c.name === 'doctor_name')) {
      db.exec("ALTER TABLE sale ADD COLUMN doctor_name TEXT;");
    }
    if (!sCols.some(c => c.name === 'prescription_number')) {
      db.exec("ALTER TABLE sale ADD COLUMN prescription_number TEXT;");
    }

    const mCols = db.prepare("PRAGMA table_info(medicine)").all();
    if (!mCols.some(c => c.name === 'gst_percent')) {
      db.exec("ALTER TABLE medicine ADD COLUMN gst_percent REAL DEFAULT 12.0;");
    }
    if (!mCols.some(c => c.name === 'salt')) {
      db.exec("ALTER TABLE medicine ADD COLUMN salt TEXT;");
    }
    if (!mCols.some(c => c.name === 'is_scheduled')) {
      db.exec("ALTER TABLE medicine ADD COLUMN is_scheduled INTEGER DEFAULT 0;");
    }
    if (!mCols.some(c => c.name === 'schedule_type')) {
      db.exec("ALTER TABLE medicine ADD COLUMN schedule_type TEXT DEFAULT 'OTC';");
    }

    // Phase 6 safety notice columns
    const storeCols = db.prepare("PRAGMA table_info(stores)").all();
    if (!storeCols.some(c => c.name === 'email')) {
      db.exec("ALTER TABLE stores ADD COLUMN email TEXT;");
    }
    if (!storeCols.some(c => c.name === 'phone')) {
      db.exec("ALTER TABLE stores ADD COLUMN phone TEXT;");
    }

    const skCols = db.prepare("PRAGMA table_info(shopkeepers)").all();
    if (!skCols.some(c => c.name === 'email')) {
      db.exec("ALTER TABLE shopkeepers ADD COLUMN email TEXT;");
    }

    const custCols = db.prepare("PRAGMA table_info(customer)").all();
    if (!custCols.some(c => c.name === 'notify_email')) {
      db.exec("ALTER TABLE customer ADD COLUMN notify_email INTEGER DEFAULT 1 NOT NULL;");
    }
    if (!custCols.some(c => c.name === 'notify_sms')) {
      db.exec("ALTER TABLE customer ADD COLUMN notify_sms INTEGER DEFAULT 1 NOT NULL;");
    }

    // Seed realistic sample emails and phones for stores and shopkeepers
    db.exec(`
      UPDATE stores SET email = 'central@medledger.local', phone = '080-22345678' WHERE store_id = 1 AND (email IS NULL OR phone IS NULL);
      UPDATE stores SET email = 'express@medledger.local', phone = '080-22345679' WHERE store_id = 2 AND (email IS NULL OR phone IS NULL);
      UPDATE shopkeepers SET email = 'rajesh.owner@medledger.local' WHERE shopkeeper_id = 1 AND email IS NULL;
      UPDATE shopkeepers SET email = 'pooja.pharma@medledger.local' WHERE shopkeeper_id = 2 AND email IS NULL;
      UPDATE shopkeepers SET email = 'karthik.pharma@medledger.local' WHERE shopkeeper_id = 3 AND email IS NULL;
    `);

    // notice_delivery event tracking columns
    try {
      const delCols = db.prepare("PRAGMA table_info(notice_delivery)").all();
      if (delCols && delCols.length > 0) {
        if (!delCols.some(c => c.name === 'event_type')) {
          db.exec("ALTER TABLE notice_delivery ADD COLUMN event_type TEXT;");
        }
        if (!delCols.some(c => c.name === 'event_id')) {
          db.exec("ALTER TABLE notice_delivery ADD COLUMN event_id INTEGER;");
        }
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_event_delivery ON notice_delivery(event_type, event_id, recipient_type, recipient_id, channel) WHERE event_type IS NOT NULL;");
      }
    } catch {
      // Table may not exist yet until phase6 is loaded
    }
  } catch (err) {
    console.error('Phase 1/6 column check notice:', err.message);
  }

  const phase1Path = path.resolve(__dirname, '../database/sqlite/phase1_shopkeeper_payments.sql');
  if (fs.existsSync(phase1Path)) {
    db.exec(fs.readFileSync(phase1Path, 'utf8'));
  }

  const phase2Path = path.resolve(__dirname, '../database/sqlite/phase2_supplier_report.sql');
  if (fs.existsSync(phase2Path)) {
    db.exec(fs.readFileSync(phase2Path, 'utf8'));
  }

  const phase3Path = path.resolve(__dirname, '../database/sqlite/phase3_customer_profit_report.sql');
  if (fs.existsSync(phase3Path)) {
    db.exec(fs.readFileSync(phase3Path, 'utf8'));
  }

  // Ensure alert and notifications tables are upgraded with resolved status & deduplicated before phase4
  upgradeAlertTable(db);
  upgradeNotificationsTable(db);

  const phase4Path = path.resolve(__dirname, '../database/sqlite/phase4_notifications_action_center.sql');
  if (fs.existsSync(phase4Path)) {
    db.exec(fs.readFileSync(phase4Path, 'utf8'));
  }

  const phase5Path = path.resolve(__dirname, '../database/sqlite/phase5_pharmacy_safety.sql');
  if (fs.existsSync(phase5Path)) {
    db.exec(fs.readFileSync(phase5Path, 'utf8'));
  }

  const phase6Path = path.resolve(__dirname, '../database/sqlite/phase6_safety_notices.sql');
  if (fs.existsSync(phase6Path)) {
    db.exec(fs.readFileSync(phase6Path, 'utf8'));
  }

  // Migrate & validate existing phones and emails, log data quality issues, and install DB triggers
  migratePhoneAndEmailValidation(db);

  try {
    refreshAllNotifications(db);
  } catch (err) {
    console.error('Initial notification refresh notice:', err.message);
  }

  if (!global.__notificationInterval) {
    global.__notificationInterval = setInterval(() => {
      try {
        refreshAllNotifications();
      } catch (err) {
        console.error('Hourly notification job notice:', err.message);
      }
    }, 3600000);
    if (global.__notificationInterval.unref) {
      global.__notificationInterval.unref();
    }
  }
}

function addStatusColumn(db) {
  // Add status column if it doesn't already exist (SQLite ALTER TABLE ADD COLUMN is idempotent check)
  try {
    const cols = db.prepare("PRAGMA table_info(medicine_batch)").all();
    const hasStatus = cols.some(c => c.name === 'status');
    if (!hasStatus) {
      db.exec("ALTER TABLE medicine_batch ADD COLUMN status TEXT DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','RECALLED'));");
    }
  } catch {
    // Column may already exist
  }
}

function upgradeAlertTable(db) {
  try {
    const cols = db.prepare("PRAGMA table_info(alert)").all();
    if (!cols.length) return;
    if (!cols.some(c => c.name === 'resolved_at')) {
      db.exec("ALTER TABLE alert ADD COLUMN resolved_at TEXT;");
    }
    if (!cols.some(c => c.name === 'resolution_note')) {
      db.exec("ALTER TABLE alert ADD COLUMN resolution_note TEXT;");
    }
  } catch (err) {
    console.error('[DB Migration] alert table upgrade notice:', err.message);
  }
}

function upgradeNotificationsTable(db) {
  try {
    const tableInfo = db.prepare("PRAGMA table_info(notifications)").all();
    if (!tableInfo.length) return;

    const hasResolvedAt = tableInfo.some(c => c.name === 'resolved_at');
    const tableSqlRow = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='notifications'").get();
    const tableSql = tableSqlRow?.sql || '';
    const hasResolvedInCheck = tableSql.includes("'RESOLVED'");
    const hasOldUnique = tableSql.includes("uq_notification_idempotent");

    if (hasResolvedAt && hasResolvedInCheck && !hasOldUnique) {
      return;
    }

    console.log('[DB Migration] Migrating notifications table for RESOLVED status & active uniqueness...');

    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('DROP TABLE IF EXISTS notifications_v2;');

    db.exec(`
      CREATE TABLE notifications_v2 (
        notification_id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK (type IN (
          'LOW_STOCK', 'OUT_OF_STOCK', 'EXPIRING_30', 'EXPIRING_90',
          'EXPIRED', 'SUPPLIER_PAYMENT_DUE', 'CUSTOMER_CREDIT_OVERDUE'
        )),
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        status TEXT DEFAULT 'UNREAD' NOT NULL CHECK (status IN ('UNREAD', 'READ', 'SNOOZED', 'RESOLVED')),
        snoozed_until TEXT,
        created_date TEXT DEFAULT (DATE('now')) NOT NULL,
        created_at TEXT DEFAULT (DATETIME('now')) NOT NULL,
        resolved_at TEXT,
        resolution_note TEXT
      );
    `);

    db.exec(`
      INSERT INTO notifications_v2 (
        notification_id, type, title, message, entity_type, entity_id, status, snoozed_until, created_date, created_at, resolved_at, resolution_note
      )
      SELECT
        n.notification_id, n.type, n.title, n.message, n.entity_type, n.entity_id,
        CASE WHEN n.status IN ('UNREAD', 'READ', 'SNOOZED', 'RESOLVED') THEN n.status ELSE 'UNREAD' END,
        n.snoozed_until, n.created_date, n.created_at,
        ${hasResolvedAt ? 'n.resolved_at' : 'NULL'},
        ${tableInfo.some(c => c.name === 'resolution_note') ? 'n.resolution_note' : 'NULL'}
      FROM notifications n
      WHERE n.notification_id IN (
        SELECT MAX(notification_id)
        FROM notifications
        GROUP BY type, entity_type, entity_id, (CASE WHEN status = 'RESOLVED' THEN notification_id ELSE 0 END)
      );
    `);

    db.exec('DROP TABLE notifications;');
    db.exec('ALTER TABLE notifications_v2 RENAME TO notifications;');

    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(status, created_at);');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_entity ON notifications(entity_type, entity_id);');
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_active_notification
      ON notifications(type, entity_type, entity_id)
      WHERE status IN ('UNREAD', 'READ', 'SNOOZED');
    `);

    db.exec('PRAGMA foreign_keys = ON;');
    console.log('[DB Migration] notifications table successfully upgraded.');
  } catch (err) {
    console.error('[DB Migration] notifications table upgrade notice:', err.message);
  }
}

export function generateExpiryAlerts(db = getDatabase()) {
  // Resolve active alerts that no longer apply (e.g. stock depleted or recalled)
  db.exec(`
    UPDATE alert
    SET status = 'RESOLVED', resolved_at = DATETIME('now'), resolution_note = 'Auto-resolved: stock depleted or batch inactive'
    WHERE status = 'ACTIVE'
      AND NOT EXISTS (
        SELECT 1 FROM medicine_batch b
        WHERE b.batch_id = alert.batch_id
          AND b.quantity_available > 0
          AND b.status != 'RECALLED'
          AND ((alert.alert_type = 'EXPIRED' AND b.expiry_date < DATE('now'))
            OR (alert.alert_type = 'EXPIRING_SOON' AND b.expiry_date BETWEEN DATE('now') AND DATE('now', '+30 days')))
      )
  `);

  // Insert expired alerts ONLY if no alert (ACTIVE or RESOLVED) already exists for this batch and alert_type = 'EXPIRED'
  db.exec(`
    INSERT INTO alert (batch_id, alert_type, message, status)
    SELECT b.batch_id, 'EXPIRED', 'Batch has expired', 'ACTIVE'
    FROM medicine_batch b
    WHERE b.quantity_available > 0
      AND b.expiry_date < DATE('now')
      AND b.status != 'RECALLED'
      AND NOT EXISTS (
        SELECT 1 FROM alert a
        WHERE a.batch_id = b.batch_id AND a.alert_type = 'EXPIRED'
      );
  `);

  // Insert expiring soon alerts ONLY if no alert (ACTIVE or RESOLVED) already exists for this batch and alert_type = 'EXPIRING_SOON'
  db.exec(`
    INSERT INTO alert (batch_id, alert_type, message, status)
    SELECT b.batch_id, 'EXPIRING_SOON', 'Batch expires within 30 days', 'ACTIVE'
    FROM medicine_batch b
    WHERE b.quantity_available > 0
      AND b.expiry_date BETWEEN DATE('now') AND DATE('now', '+30 days')
      AND b.status != 'RECALLED'
      AND NOT EXISTS (
        SELECT 1 FROM alert a
        WHERE a.batch_id = b.batch_id AND a.alert_type = 'EXPIRING_SOON'
      );
  `);
}

export function refreshAllNotifications(db = getDatabase()) {
  try {
    generateExpiryAlerts(db);

    // Bucket Transitions:
    // A. If a batch was EXPIRING_90 and is now EXPIRING_30 (<= 30 days), update existing active row instead of duplicating
    db.exec(`
      UPDATE notifications
      SET type = 'EXPIRING_30',
          title = 'Expiring within 30 Days',
          message = 'Batch ' || (SELECT b.batch_number || ' of ' || m.medicine_name || ' expires on ' || b.expiry_date || ' (' || b.quantity_available || ' units left).'
                     FROM medicine_batch b JOIN medicine m ON m.medicine_id = b.medicine_id WHERE b.batch_id = notifications.entity_id),
          status = 'UNREAD',
          created_date = DATE('now')
      WHERE entity_type = 'batch'
        AND type = 'EXPIRING_90'
        AND status IN ('UNREAD', 'READ', 'SNOOZED')
        AND entity_id IN (
          SELECT b.batch_id FROM medicine_batch b
          WHERE b.quantity_available > 0
            AND b.status != 'RECALLED'
            AND b.expiry_date BETWEEN DATE('now') AND DATE('now', '+30 days')
        );
    `);

    // B. If a batch was EXPIRING_90 or EXPIRING_30 and is now EXPIRED (< now), update existing active row
    db.exec(`
      UPDATE notifications
      SET type = 'EXPIRED',
          title = 'Expired Batch Alert',
          message = 'Batch ' || (SELECT b.batch_number || ' of ' || m.medicine_name || ' has expired (' || b.quantity_available || ' units).'
                     FROM medicine_batch b JOIN medicine m ON m.medicine_id = b.medicine_id WHERE b.batch_id = notifications.entity_id),
          status = 'UNREAD',
          created_date = DATE('now')
      WHERE entity_type = 'batch'
        AND type IN ('EXPIRING_90', 'EXPIRING_30')
        AND status IN ('UNREAD', 'READ', 'SNOOZED')
        AND entity_id IN (
          SELECT b.batch_id FROM medicine_batch b
          WHERE b.quantity_available > 0
            AND b.status != 'RECALLED'
            AND b.expiry_date < DATE('now')
        );
    `);

    // C. If low stock reached 0 (OUT_OF_STOCK), update existing active LOW_STOCK row
    db.exec(`
      UPDATE notifications
      SET type = 'OUT_OF_STOCK',
          title = 'Out of Stock Alert',
          message = (SELECT medicine_name || ' reached critical stock (0 units left).' FROM medicine WHERE medicine_id = notifications.entity_id),
          status = 'UNREAD',
          created_date = DATE('now')
      WHERE entity_type = 'medicine'
        AND type = 'LOW_STOCK'
        AND status IN ('UNREAD', 'READ', 'SNOOZED')
        AND entity_id IN (
          SELECT m.medicine_id FROM medicine m
          LEFT JOIN (
            SELECT medicine_id, SUM(quantity_available) AS total_stock
            FROM medicine_batch WHERE status != 'RECALLED' GROUP BY medicine_id
          ) stk ON stk.medicine_id = m.medicine_id
          WHERE COALESCE(stk.total_stock, 0) = 0
        );
    `);

    // 1. Sync EXPIRED alerts from alert table (only if not already resolved for EXPIRED)
    db.exec(`
      INSERT OR IGNORE INTO notifications (type, title, message, entity_type, entity_id, created_date, status)
      SELECT
        'EXPIRED',
        'Expired Batch Alert',
        'Batch ' || b.batch_number || ' of ' || m.medicine_name || ' has expired (' || b.quantity_available || ' units).',
        'batch',
        b.batch_id,
        DATE('now'),
        'UNREAD'
      FROM alert a
      JOIN medicine_batch b ON b.batch_id = a.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      WHERE a.status = 'ACTIVE' AND a.alert_type = 'EXPIRED'
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
          WHERE n.entity_type = 'batch' AND n.entity_id = b.batch_id AND n.type = 'EXPIRED' AND n.status = 'RESOLVED'
        );
    `);

    // 2. Sync EXPIRING_SOON alerts from alert table (only if not already resolved for EXPIRING_30)
    db.exec(`
      INSERT OR IGNORE INTO notifications (type, title, message, entity_type, entity_id, created_date, status)
      SELECT
        'EXPIRING_30',
        'Expiring within 30 Days',
        'Batch ' || b.batch_number || ' of ' || m.medicine_name || ' expires on ' || b.expiry_date || ' (' || b.quantity_available || ' units left).',
        'batch',
        b.batch_id,
        DATE('now'),
        'UNREAD'
      FROM alert a
      JOIN medicine_batch b ON b.batch_id = a.batch_id
      JOIN medicine m ON m.medicine_id = b.medicine_id
      WHERE a.status = 'ACTIVE' AND a.alert_type = 'EXPIRING_SOON'
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
          WHERE n.entity_type = 'batch' AND n.entity_id = b.batch_id AND n.type = 'EXPIRING_30' AND n.status = 'RESOLVED'
        );
    `);

    // 3. Batches expiring in 31 to 90 days (only if not already resolved for EXPIRING_90)
    db.exec(`
      INSERT OR IGNORE INTO notifications (type, title, message, entity_type, entity_id, created_date, status)
      SELECT
        'EXPIRING_90',
        'Expiring in 30–90 Days',
        'Batch ' || b.batch_number || ' of ' || m.medicine_name || ' expires on ' || b.expiry_date || ' (' || b.quantity_available || ' units).',
        'batch',
        b.batch_id,
        DATE('now'),
        'UNREAD'
      FROM medicine_batch b
      JOIN medicine m ON m.medicine_id = b.medicine_id
      WHERE b.quantity_available > 0
        AND b.status != 'RECALLED'
        AND b.expiry_date BETWEEN DATE('now', '+31 days') AND DATE('now', '+90 days')
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
          WHERE n.entity_type = 'batch' AND n.entity_id = b.batch_id AND n.type = 'EXPIRING_90' AND n.status = 'RESOLVED'
        );
    `);

    // 4. Low stock & out of stock medicines
    db.exec(`
      INSERT OR IGNORE INTO notifications (type, title, message, entity_type, entity_id, created_date, status)
      SELECT
        CASE WHEN COALESCE(stk.total_stock, 0) = 0 THEN 'OUT_OF_STOCK' ELSE 'LOW_STOCK' END,
        CASE WHEN COALESCE(stk.total_stock, 0) = 0 THEN 'Out of Stock Alert' ELSE 'Low Stock Alert' END,
        m.medicine_name || ' stock is ' || COALESCE(stk.total_stock, 0) || ' units (reorder at ' || m.reorder_level || ').',
        'medicine',
        m.medicine_id,
        DATE('now'),
        'UNREAD'
      FROM medicine m
      LEFT JOIN (
        SELECT medicine_id, SUM(quantity_available) AS total_stock
        FROM medicine_batch
        WHERE status != 'RECALLED'
        GROUP BY medicine_id
      ) stk ON stk.medicine_id = m.medicine_id
      WHERE COALESCE(stk.total_stock, 0) <= m.reorder_level
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
          WHERE n.entity_type = 'medicine' AND n.entity_id = m.medicine_id AND n.status = 'RESOLVED'
        );
    `);

    // 5. Supplier payment due
    db.exec(`
      INSERT OR IGNORE INTO notifications (type, title, message, entity_type, entity_id, created_date, status)
      SELECT
        'SUPPLIER_PAYMENT_DUE',
        'Supplier Invoice Payment Due',
        'Purchase #' || p.invoice_number || ' from ' || s.supplier_name || ' has balance ₹' || ROUND(ps.outstanding_amount, 2) || ' due.',
        'purchase',
        p.purchase_id,
        DATE('now'),
        'UNREAD'
      FROM purchase p
      JOIN supplier s ON s.supplier_id = p.supplier_id
      JOIN v_purchase_payment_summary ps ON ps.purchase_id = p.purchase_id
      WHERE ps.outstanding_amount > 0;
    `);

    // 6. Customer credit overdue
    db.exec(`
      INSERT OR IGNORE INTO notifications (type, title, message, entity_type, entity_id, created_date, status)
      SELECT
        'CUSTOMER_CREDIT_OVERDUE',
        'Customer Credit Balance Due',
        'Sale #' || s.sale_id || ' to ' || COALESCE(c.customer_name, 'Customer') || ' has ₹' || ROUND(cs.outstanding_amount, 2) || ' pending.',
        'sale',
        s.sale_id,
        DATE('now'),
        'UNREAD'
      FROM sale s
      LEFT JOIN customer c ON c.customer_id = s.customer_id
      JOIN v_sale_payment_summary cs ON cs.sale_id = s.sale_id
      WHERE cs.outstanding_amount > 0;
    `);

    // 7. Auto-resolve stale notifications (sets status = 'RESOLVED', NOT just 'READ')
    db.exec(`
      UPDATE notifications
      SET status = 'RESOLVED', resolved_at = DATETIME('now'), resolution_note = 'Auto-resolved: supplier invoice paid in full'
      WHERE status IN ('UNREAD', 'READ', 'SNOOZED')
        AND entity_type = 'purchase'
        AND entity_id IN (
          SELECT purchase_id FROM v_purchase_payment_summary WHERE outstanding_amount <= 0
        );
    `);

    db.exec(`
      UPDATE notifications
      SET status = 'RESOLVED', resolved_at = DATETIME('now'), resolution_note = 'Auto-resolved: customer credit cleared'
      WHERE status IN ('UNREAD', 'READ', 'SNOOZED')
        AND entity_type = 'sale'
        AND entity_id IN (
          SELECT sale_id FROM v_sale_payment_summary WHERE outstanding_amount <= 0
        );
    `);

    db.exec(`
      UPDATE notifications
      SET status = 'RESOLVED',
          resolved_at = DATETIME('now'),
          resolution_note = COALESCE((SELECT resolution_note FROM alert WHERE batch_id = notifications.entity_id AND status = 'RESOLVED' ORDER BY alert_id DESC LIMIT 1), 'Auto-resolved: batch alert closed')
      WHERE status IN ('UNREAD', 'READ', 'SNOOZED')
        AND entity_type = 'batch'
        AND entity_id IN (
          SELECT batch_id FROM alert WHERE status = 'RESOLVED'
        );
    `);
  } catch (err) {
    console.error('Error refreshing notifications:', err.message);
  }
}

function translateQuery(rawSql) {
  let sql = rawSql.trim().replace(/;+\s*$/, '');

  if (/BEGIN\s+generate_expiry_alerts\s*;\s*END\s*;?/i.test(sql)) {
    return { type: 'GENERATE_ALERTS' };
  }

  // Replace Oracle analytic syntax in medicine batches query
  sql = sql.replace(
    /\(SELECT\s+MAX\s*\(\s*s\.supplier_name\s*\)\s+KEEP\s*\(\s*DENSE_RANK\s+LAST\s+ORDER\s+BY\s+p\.purchase_date\s*\)\s+FROM\s+purchase_item\s+pi\s+JOIN\s+purchase\s+p\s+ON\s+p\.purchase_id\s*=\s*pi\.purchase_id\s+JOIN\s+supplier\s+s\s+ON\s+s\.supplier_id\s*=\s*p\.supplier_id\s+WHERE\s+pi\.batch_id\s*=\s*b\.batch_id\s*\)/gi,
    `(SELECT s.supplier_name FROM purchase_item pi JOIN purchase p ON p.purchase_id = pi.purchase_id JOIN supplier s ON s.supplier_id = p.supplier_id WHERE pi.batch_id = b.batch_id ORDER BY p.purchase_date DESC LIMIT 1)`
  );

  let returningIdKey = null;
  const returningMatch = sql.match(/\s+RETURNING\s+(\w+)\s+INTO\s+:(\w+)/i);
  if (returningMatch) {
    returningIdKey = returningMatch[2];
    sql = sql.replace(/\s+RETURNING\s+\w+\s+INTO\s+:\w+/gi, '');
  }

  sql = sql.replace(/\s+FOR\s+UPDATE\b/gi, '');
  sql = sql.replace(/\s+FETCH\s+FIRST\s+(\d+)\s+ROW[S]?\s+ONLY/gi, ' LIMIT $1');
  sql = sql.replace(/\bTRUNC\s*\(\s*SYSDATE\s*\)/gi, "DATE('now')");
  sql = sql.replace(/\bSYSDATE\b/gi, "DATE('now')");

  return { type: 'SQL', sql, returningIdKey };
}

function formatRow(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = v;
    out[k.toUpperCase()] = v;
    out[k.toLowerCase()] = v;
  }
  return out;
}

function mapError(err, isDelete = false) {
  const msg = err.message || '';
  if (msg.includes('UNIQUE constraint failed')) {
    err.errorNum = 1;
  } else if (msg.includes('FOREIGN KEY constraint failed')) {
    err.errorNum = isDelete ? 2292 : 2291;
  } else if (
    msg.includes('Expired batch cannot be sold') ||
    msg.includes('Insufficient stock') ||
    msg.includes('CHECK constraint failed') ||
    msg.includes('Purchase line cannot be deleted') ||
    msg.includes('Purchase quantity cannot be reduced') ||
    msg.includes('Purchase batch cannot be changed') ||
    msg.includes('Cannot sell from a recalled batch')
  ) {
    err.errorNum = 20001;
  }
  return err;
}

export async function execute(rawSql, binds = {}, _options = {}) {
  const db = getDatabase();
  const parsed = translateQuery(rawSql);

  if (parsed.type === 'GENERATE_ALERTS') {
    refreshAllNotifications(db);
    return { rows: [], rowsAffected: 1 };
  }

  const isDelete = /^\s*DELETE\b/i.test(parsed.sql);
  const isSelect = /^\s*SELECT\b/i.test(parsed.sql);

  const paramMatches = parsed.sql.match(/:([a-zA-Z0-9_]+)/g) || [];
  const neededParams = new Set(paramMatches.map(p => p.slice(1)));
  const filteredBinds = {};
  for (const [k, v] of Object.entries(binds)) {
    if (neededParams.has(k)) {
      filteredBinds[k] = v;
    }
  }

  try {
    const stmt = db.prepare(parsed.sql);
    if (isSelect) {
      const rawRows = Object.keys(filteredBinds).length ? stmt.all(filteredBinds) : stmt.all();
      return { rows: rawRows.map(formatRow), rowsAffected: 0 };
    } else {
      const res = Object.keys(filteredBinds).length ? stmt.run(filteredBinds) : stmt.run();
      const out = { rows: [], rowsAffected: res.changes };
      if (parsed.returningIdKey) {
        out.outBinds = {
          [parsed.returningIdKey]: [Number(res.lastInsertRowid)]
        };
      }
      return out;
    }
  } catch (err) {
    throw mapError(err, isDelete);
  }
}

function migratePhoneAndEmailValidation(db) {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS data_quality_issues (
        issue_id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL,
        record_id INTEGER NOT NULL,
        column_name TEXT NOT NULL,
        invalid_value TEXT,
        reason TEXT NOT NULL,
        detected_at TEXT DEFAULT (DATETIME('now')) NOT NULL
      );
    `);

    const tables = [
      { name: 'customer', idCol: 'customer_id' },
      { name: 'supplier', idCol: 'supplier_id' },
      { name: 'stores', idCol: 'store_id' },
      { name: 'shopkeepers', idCol: 'shopkeeper_id' }
    ];

    let fixedPhones = 0;
    let clearedPhones = 0;
    let fixedEmails = 0;
    let clearedEmails = 0;

    const insertIssue = db.prepare(`
      INSERT INTO data_quality_issues (table_name, record_id, column_name, invalid_value, reason)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const tbl of tables) {
      const cols = db.prepare(`PRAGMA table_info(${tbl.name})`).all();
      const hasPhone = cols.some(c => c.name === 'phone');
      const hasEmail = cols.some(c => c.name === 'email');
      if (!hasPhone && !hasEmail) continue;

      const selectCols = [tbl.idCol, hasPhone ? 'phone' : null, hasEmail ? 'email' : null].filter(Boolean).join(', ');
      const rows = db.prepare(`SELECT ${selectCols} FROM ${tbl.name}`).all();

      for (const row of rows) {
        const recordId = row[tbl.idCol];
        if (hasPhone && row.phone !== null && row.phone !== undefined && String(row.phone).trim() !== '') {
          const normPhone = normalizePhone(row.phone);
          if (normPhone) {
            if (row.phone !== normPhone) {
              db.prepare(`UPDATE ${tbl.name} SET phone = ? WHERE ${tbl.idCol} = ?`).run(normPhone, recordId);
              fixedPhones++;
            }
          } else {
            insertIssue.run(tbl.name, recordId, 'phone', String(row.phone), 'Invalid Indian mobile number');
            db.prepare(`UPDATE ${tbl.name} SET phone = NULL WHERE ${tbl.idCol} = ?`).run(recordId);
            clearedPhones++;
          }
        }

        if (hasEmail && row.email !== null && row.email !== undefined && String(row.email).trim() !== '') {
          const normEmail = normalizeEmail(row.email);
          if (normEmail) {
            if (row.email !== normEmail) {
              db.prepare(`UPDATE ${tbl.name} SET email = ? WHERE ${tbl.idCol} = ?`).run(normEmail, recordId);
              fixedEmails++;
            }
          } else {
            insertIssue.run(tbl.name, recordId, 'email', String(row.email), 'Invalid email format');
            db.prepare(`UPDATE ${tbl.name} SET email = NULL WHERE ${tbl.idCol} = ?`).run(recordId);
            clearedEmails++;
          }
        }
      }
    }

    if (fixedPhones > 0 || clearedPhones > 0 || fixedEmails > 0 || clearedEmails > 0) {
      console.log(
        `[DB Migration] Phone/Email validation scan: fixed ${fixedPhones} phone(s), cleared ${clearedPhones} invalid phone(s), fixed ${fixedEmails} email(s), cleared ${clearedEmails} invalid email(s).`
      );
    } else {
      console.log('[DB Migration] Phone/Email validation scan: all existing phone/email values are valid (0 fixed, 0 cleared).');
    }

    // Install SQLite triggers to enforce +91XXXXXXXXXX mobile format at DB level
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_validate_customer_phone_ins
      BEFORE INSERT ON customer
      WHEN NEW.phone IS NOT NULL AND (
        LENGTH(NEW.phone) != 13 OR
        NEW.phone NOT LIKE '+91%' OR
        SUBSTR(NEW.phone, 4, 1) NOT IN ('6','7','8','9') OR
        SUBSTR(NEW.phone, 4) GLOB '*[^0-9]*'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Enter a valid 10-digit mobile number (+91XXXXXXXXXX)');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_validate_customer_phone_upd
      BEFORE UPDATE OF phone ON customer
      WHEN NEW.phone IS NOT NULL AND (
        LENGTH(NEW.phone) != 13 OR
        NEW.phone NOT LIKE '+91%' OR
        SUBSTR(NEW.phone, 4, 1) NOT IN ('6','7','8','9') OR
        SUBSTR(NEW.phone, 4) GLOB '*[^0-9]*'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Enter a valid 10-digit mobile number (+91XXXXXXXXXX)');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_validate_supplier_phone_ins
      BEFORE INSERT ON supplier
      WHEN NEW.phone IS NOT NULL AND (
        LENGTH(NEW.phone) != 13 OR
        NEW.phone NOT LIKE '+91%' OR
        SUBSTR(NEW.phone, 4, 1) NOT IN ('6','7','8','9') OR
        SUBSTR(NEW.phone, 4) GLOB '*[^0-9]*'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Enter a valid 10-digit mobile number (+91XXXXXXXXXX)');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_validate_supplier_phone_upd
      BEFORE UPDATE OF phone ON supplier
      WHEN NEW.phone IS NOT NULL AND (
        LENGTH(NEW.phone) != 13 OR
        NEW.phone NOT LIKE '+91%' OR
        SUBSTR(NEW.phone, 4, 1) NOT IN ('6','7','8','9') OR
        SUBSTR(NEW.phone, 4) GLOB '*[^0-9]*'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Enter a valid 10-digit mobile number (+91XXXXXXXXXX)');
      END;
    `);
  } catch (err) {
    console.error('[DB Migration] Phone/Email validation migration error:', err.message);
  }
}

export async function query(sql, binds = {}, options = {}) {
  return await execute(sql, binds, options);
}

export async function withTransaction(work) {
  const db = getDatabase();
  db.exec('BEGIN TRANSACTION');
  const connection = {
    execute: (sql, binds, options) => execute(sql, binds, options),
    commit: async () => {},
    rollback: async () => {}
  };
  try {
    const result = await work(connection);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // rollback error ignored if transaction was aborted by trigger
    }
    throw error;
  }
}
