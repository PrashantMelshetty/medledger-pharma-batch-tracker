import http from 'http';
import { spawn } from 'child_process';

async function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function run() {
  console.log('--- STARTING E2E SAFETY NOTICE CHAIN TEST ---');
  const serverProcess = spawn('node', ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: '5099', NOTIFY_MODE: 'dry-run', SMS_PROVIDER: 'mock' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  serverProcess.stdout.on('data', d => process.stdout.write(`[SERVER] ${d}`));
  serverProcess.stderr.on('data', d => process.stderr.write(`[SERVER ERR] ${d}`));

  let running = false;
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch('http://localhost:5099/api/health');
      if (res.ok) { running = true; break; }
    } catch {
      await wait(300);
    }
  }

  if (!running) {
    serverProcess.kill();
    throw new Error('Server failed to start within timeout');
  }

  try {
    // 1. Root & Config
    console.log('\n[1] Testing Root & Config endpoints:');
    const rootRes = await fetch('http://localhost:5099/');
    const rootData = await rootRes.json();
    console.log('GET / ->', rootData);
    if (rootData.status !== 'online') throw new Error('Root check failed');

    const cfgRes = await fetch('http://localhost:5099/api/notify-config');
    const cfgData = await cfgRes.json();
    console.log('GET /api/notify-config ->', cfgData);

    // 2. Initial Notices
    console.log('\n[2] Fetching initial seeded safety notices:');
    const noticesRes = await fetch('http://localhost:5099/api/safety-notices');
    const noticesData = await noticesRes.json();
    console.log(`Found ${noticesData.length} existing notices`);

    // 3. Raise a new safety notice (Recall on Batch 5)
    console.log('\n[3] Raising new Critical Recall Notice for Batch 5:');
    const raiseRes = await fetch('http://localhost:5099/api/safety-notices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        batch_id: 5,
        notice_type: 'RECALL',
        severity: 'CRITICAL',
        title: 'Class I Urgent Recall: Contamination Detected',
        message: 'Potency test failure in Cetirizine Batch 5. Immediate quarantine required.',
        action_required: 'Halt sales immediately. Return units to supplier and contact customers.',
        created_by: 'MedSource Quality Officer'
      })
    });
    const raiseData = await raiseRes.json();
    console.log('POST /api/safety-notices response:', raiseData);
    const newNoticeId = raiseData.notice_id;
    if (!newNoticeId) throw new Error('Failed to create notice');

    // 4. Inspect Notice Detail
    console.log(`\n[4] Inspecting Notice Detail for ID ${newNoticeId}:`);
    const detailRes = await fetch(`http://localhost:5099/api/safety-notices/${newNoticeId}`);
    const detailData = await detailRes.json();
    console.log(`Notice: "${detailData.TITLE}", Status: ${detailData.STATUS}`);
    console.log(`Supplier-to-Shop Deliveries count: ${detailData.deliveries?.length || 0}`);

    // 5. Query Affected Customers
    console.log(`\n[5] Querying affected customers for Notice ID ${newNoticeId}:`);
    const custRes = await fetch(`http://localhost:5099/api/safety-notices/${newNoticeId}/affected-customers`);
    const custData = await custRes.json();
    console.log(`Affected customers who purchased from batch: ${custData.length}`);
    for (const c of custData) {
      console.log(` - Customer #${c.CUSTOMER_ID}: ${c.CUSTOMER_NAME} | Phone: ${c.PHONE} | Email: ${c.EMAIL} | Qty: ${c.QUANTITY_BOUGHT}`);
    }

    // 6. Forward Alerts to Customers
    console.log(`\n[6] Forwarding safety alert to affected customers:`);
    const forwardRes = await fetch(`http://localhost:5099/api/safety-notices/${newNoticeId}/notify-customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channels: ['SMS', 'EMAIL'],
        custom_note: 'Please bring unconsumed tablets back to Apollo Pharmacy for full reimbursement.'
      })
    });
    const forwardData = await forwardRes.json();
    console.log('POST /notify-customers response:', forwardData);

    // 7. Shopkeeper Acknowledges Notice
    console.log(`\n[7] Shopkeeper acknowledging notice ID ${newNoticeId}:`);
    const ackRes = await fetch(`http://localhost:5099/api/safety-notices/${newNoticeId}/acknowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reply_message: 'Apollo Dispensary: 24 units sealed in red quarantine bin. Customer alerts sent.'
      })
    });
    const ackData = await ackRes.json();
    console.log('POST /acknowledge response:', ackData);

    // 8. Trigger Customer Expiry Alert for Batch 6
    console.log(`\n[8] Sending Expiry Warning to customers of Batch 6:`);
    const expRes = await fetch(`http://localhost:5099/api/batches/6/expiry-alert-customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channels: ['SMS', 'EMAIL'] })
    });
    const expData = await expRes.json();
    console.log('POST /expiry-alert-customers response:', expData);

    // 9. Inspect Outbox Deliveries (with masked destinations)
    console.log(`\n[9] Fetching Outbox Deliveries:`);
    const outboxRes = await fetch('http://localhost:5099/api/notice-deliveries');
    const outboxData = await outboxRes.json();
    console.log(`Total deliveries in outbox: ${outboxData.length}`);
    const sample = outboxData.slice(0, 5);
    for (const d of sample) {
      console.log(` - [${d.STATUS}] ${d.DIRECTION} -> ${d.RECIPIENT_NAME} via ${d.CHANNEL} to ${d.masked_destination}`);
    }

    // 10. Audit Log Verification
    console.log(`\n[10] Checking Audit Trail:`);
    const auditRes = await fetch('http://localhost:5099/api/audit-logs');
    const auditData = await auditRes.json();
    const safetyLogs = auditData.filter(a => a.TABLE_NAME === 'safety_notice' || a.ACTION?.includes('RECALL'));
    console.log(`Found ${safetyLogs.length} audit log entries related to safety notice/recall`);

    console.log('\n--- ALL E2E TESTS PASSED SUCCESSFULLY! ---');
  } finally {
    serverProcess.kill();
  }
}

run().catch(err => {
  console.error('E2E TEST FAILURE:', err);
  process.exit(1);
});
