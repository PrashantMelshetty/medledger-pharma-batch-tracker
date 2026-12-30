-- ====================================================================
-- MedLedger Phase 6: Safety Notice & Alert Chain (SQLite)
-- Supplier -> Shopkeeper -> Customer Multi-channel Alerts
-- ====================================================================

PRAGMA foreign_keys = ON;

-- 1. Table: safety_notice
-- Notices issued by suppliers or health authorities concerning drug batches
CREATE TABLE IF NOT EXISTS safety_notice (
  notice_id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES medicine_batch(batch_id),
  supplier_id INTEGER NOT NULL REFERENCES supplier(supplier_id),
  notice_type TEXT NOT NULL CHECK (notice_type IN ('RECALL','QUALITY_ISSUE','MISPLACED_OR_MISLABELLED','EXPIRY_WARNING')),
  severity TEXT NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_required TEXT NOT NULL,
  created_by TEXT DEFAULT 'Supplier' NOT NULL,
  created_at TEXT DEFAULT (DATETIME('now')) NOT NULL,
  status TEXT DEFAULT 'OPEN' NOT NULL CHECK (status IN ('OPEN','ACKNOWLEDGED','CLOSED'))
);

CREATE INDEX IF NOT EXISTS idx_safety_notice_batch ON safety_notice(batch_id);
CREATE INDEX IF NOT EXISTS idx_safety_notice_supplier ON safety_notice(supplier_id);
CREATE INDEX IF NOT EXISTS idx_safety_notice_status ON safety_notice(status);
CREATE INDEX IF NOT EXISTS idx_safety_notice_created ON safety_notice(created_at DESC);

-- 2. Table: notice_delivery
-- Outbox, transmission logs, and delivery audit trail across Email and SMS channels
CREATE TABLE IF NOT EXISTS notice_delivery (
  delivery_id INTEGER PRIMARY KEY AUTOINCREMENT,
  notice_id INTEGER REFERENCES safety_notice(notice_id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('SUPPLIER_TO_SHOP','SHOP_TO_CUSTOMER','SHOP_TO_SUPPLIER')),
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('SHOPKEEPER','STORE','CUSTOMER','SUPPLIER')),
  recipient_id INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL','SMS')),
  destination TEXT NOT NULL,
  subject TEXT,
  body TEXT NOT NULL,
  status TEXT DEFAULT 'QUEUED' NOT NULL CHECK (status IN ('QUEUED','SENT','FAILED','SKIPPED','ACKNOWLEDGED')),
  error_message TEXT,
  attempts INTEGER DEFAULT 0 NOT NULL,
  provider_message_id TEXT,
  event_type TEXT,
  event_id INTEGER,
  created_at TEXT DEFAULT (DATETIME('now')) NOT NULL,
  sent_at TEXT,
  acknowledged_at TEXT,
  CONSTRAINT uq_notice_delivery UNIQUE (notice_id, direction, recipient_type, recipient_id, channel)
);

CREATE INDEX IF NOT EXISTS idx_delivery_notice ON notice_delivery(notice_id);
CREATE INDEX IF NOT EXISTS idx_delivery_status ON notice_delivery(status);
CREATE INDEX IF NOT EXISTS idx_delivery_recipient ON notice_delivery(recipient_type, recipient_id);
CREATE INDEX IF NOT EXISTS idx_delivery_created ON notice_delivery(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_event_delivery ON notice_delivery(event_type, event_id, recipient_type, recipient_id, channel) WHERE event_type IS NOT NULL;

-- 3. Seed deterministic demo data for immediate verification
-- Notice 1: Critical Recall on Batch 5 (CTZ-C1, Cetirizine 10mg)
INSERT OR IGNORE INTO safety_notice (
  notice_id, batch_id, supplier_id, notice_type, severity, title, message, action_required, created_by, created_at, status
) VALUES (
  1,
  5,
  3,
  'RECALL',
  'CRITICAL',
  'Urgent Class I Recall: CTZ-C1 - Potential Chemical Degradation',
  'Sunrise Wholesale is recalling Cetirizine 10mg batch CTZ-C1 due to active ingredient stability failure exceeding allowable threshold.',
  'Quarantine remaining units immediately. Halt all dispensing. Forward urgent alert to all customers who received this batch.',
  'Sunrise Quality Assurance',
  DATETIME('now', '-2 days'),
  'OPEN'
);

-- Notice 2: Mislabelled packaging advisory on Batch 11 (DLO-X1, Dolo 500mg)
INSERT OR IGNORE INTO safety_notice (
  notice_id, batch_id, supplier_id, notice_type, severity, title, message, action_required, created_by, created_at, status
) VALUES (
  2,
  11,
  1,
  'MISPLACED_OR_MISLABELLED',
  'MEDIUM',
  'Packaging Advisory: DLO-X1 - Outer Carton Secondary Label Typo',
  'MedLine Distributors reports secondary packaging typography discrepancy on outer carton of Dolo 500mg batch DLO-X1. Inner blister strips are verified intact and compliant.',
  'Inspect stock cartons, verify blister pack integrity, and apply supplier clarification label or quarantine for credit note.',
  'MedLine Regulatory Team',
  DATETIME('now', '-5 days'),
  'ACKNOWLEDGED'
);

-- Seed representative deliveries in various states
INSERT OR IGNORE INTO notice_delivery (
  delivery_id, notice_id, direction, recipient_type, recipient_id, channel, destination, subject, body, status, attempts, provider_message_id, created_at, sent_at
) VALUES
(
  1,
  1,
  'SUPPLIER_TO_SHOP',
  'STORE',
  1,
  'EMAIL',
  'central@medledger.local',
  'CRITICAL SAFETY NOTICE: RECALL for Batch CTZ-C1',
  '[DRY-RUN] URGENT: Sunrise Wholesale has issued a CRITICAL RECALL for Cetirizine 10mg (Batch CTZ-C1). Stop dispensing immediately and notify all patients.',
  'SENT',
  1,
  'dryrun-msg-s1-store1',
  DATETIME('now', '-2 days'),
  DATETIME('now', '-2 days')
),
(
  2,
  1,
  'SUPPLIER_TO_SHOP',
  'SHOPKEEPER',
  1,
  'SMS',
  '+919845012345',
  NULL,
  'URGENT RECALL: Batch CTZ-C1 of Cetirizine 10mg recalled by Sunrise Wholesale. Halt dispensing & notify affected patients. MedLedger Alert.',
  'SENT',
  1,
  'dryrun-sms-s1-sk1',
  DATETIME('now', '-2 days'),
  DATETIME('now', '-2 days')
),
(
  3,
  1,
  'SHOP_TO_CUSTOMER',
  'CUSTOMER',
  3,
  'EMAIL',
  'pmelshetty@gmail.com',
  'IMPORTANT MEDICINE SAFETY ALERT from MedLedger Central Pharmacy',
  '[DRY-RUN] Dear Prashant Melshetty, our supplier has recalled Cetirizine 10mg (Batch CTZ-C1). Please STOP using this medicine and return remaining tablets to MedLedger Central Pharmacy (Ph: 080-22345678) for a replacement or refund.',
  'SENT',
  1,
  'dryrun-msg-c3-email',
  DATETIME('now', '-1 day'),
  DATETIME('now', '-1 day')
),
(
  4,
  2,
  'SUPPLIER_TO_SHOP',
  'STORE',
  1,
  'EMAIL',
  'central@medledger.local',
  'PACKAGING NOTICE: Batch DLO-X1 (Dolo 500mg)',
  '[DRY-RUN] MedLine Distributors packaging advisory for Dolo 500mg (Batch DLO-X1). Secondary packaging typography error.',
  'ACKNOWLEDGED',
  1,
  'dryrun-msg-s2-store1',
  DATETIME('now', '-5 days'),
  DATETIME('now', '-5 days')
),
(
  5,
  2,
  'SHOP_TO_SUPPLIER',
  'SUPPLIER',
  1,
  'EMAIL',
  'orders@medline.com',
  'RE: PACKAGING NOTICE: Batch DLO-X1 Acknowledgement',
  'MedLedger Central Pharmacy: Batch DLO-X1 inspected. Blisters verified intact. Outer carton advisory noted.',
  'SENT',
  1,
  'dryrun-msg-s2-reply',
  DATETIME('now', '-4 days'),
  DATETIME('now', '-4 days')
);
