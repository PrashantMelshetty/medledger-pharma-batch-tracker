import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhone,
  isValidEmail,
  maskDestination,
  renderTemplates,
  sendEmail,
  sendSms,
  executeDelivery
} from './notifier.js';

describe('Phone Normalisation', () => {
  test('normalises 10-digit Indian mobile number to E.164 (+91...) format', () => {
    assert.equal(normalizePhone('9845012345'), '+919845012345');
    assert.equal(normalizePhone('8088943216'), '+918088943216');
    assert.equal(normalizePhone('7012345678'), '+917012345678');
    assert.equal(normalizePhone('6361234567'), '+916361234567');
  });

  test('normalises 0-prefixed 10-digit numbers', () => {
    assert.equal(normalizePhone('09845012345'), '+919845012345');
  });

  test('normalises 91-prefixed numbers without plus', () => {
    assert.equal(normalizePhone('919845012345'), '+919845012345');
  });

  test('preserves existing +91 numbers with dashes or spaces', () => {
    assert.equal(normalizePhone('+91 98450-12345'), '+919845012345');
    assert.equal(normalizePhone('+919845012345'), '+919845012345');
  });

  test('rejects all-zeros or invalid numbers', () => {
    assert.equal(normalizePhone('0000000000'), null);
    assert.equal(normalizePhone('12345'), null);
    assert.equal(normalizePhone(''), null);
    assert.equal(normalizePhone(null), null);
    assert.equal(normalizePhone(undefined), null);
  });
});

describe('Email Validation', () => {
  test('validates standard email addresses', () => {
    assert.equal(isValidEmail('pmelshetty@gmail.com'), true);
    assert.equal(isValidEmail('central@medledger.local'), true);
    assert.equal(isValidEmail('doctor.sharma@health.org.in'), true);
  });

  test('rejects invalid email formats', () => {
    assert.equal(isValidEmail(''), false);
    assert.equal(isValidEmail('not-an-email'), false);
    assert.equal(isValidEmail('user@'), false);
    assert.equal(isValidEmail('@domain.com'), false);
    assert.equal(isValidEmail('user@domain'), false);
    assert.equal(isValidEmail(null), false);
  });
});

describe('Destination Masking', () => {
  test('masks email address for privacy in outbox', () => {
    const masked = maskDestination('pmelshetty@gmail.com', 'EMAIL');
    assert.ok(masked.startsWith('p'));
    assert.ok(masked.endsWith('@gmail.com'));
    assert.ok(masked.includes('*'));
  });

  test('masks phone number for privacy in outbox', () => {
    const masked = maskDestination('+919845012345', 'SMS');
    assert.ok(masked.startsWith('+9198'));
    assert.ok(masked.endsWith('345'));
    assert.ok(masked.includes('*'));
  });
});

describe('Message Template Rendering', () => {
  test('renders SUPPLIER_TO_SHOP notice template correctly', () => {
    const rendered = renderTemplates({
      audience: 'SUPPLIER_TO_SHOP',
      noticeType: 'RECALL',
      severity: 'CRITICAL',
      data: {
        medicineName: 'Cetirizine 10mg',
        batchNumber: 'CTZ-C1',
        expiryDate: '2027-05-31',
        supplierName: 'Sunrise Wholesale',
        actionRequired: 'Quarantine stock immediately.',
        message: 'Contamination detected in lot.'
      }
    });

    assert.ok(rendered.sms.includes('CRITICAL'));
    assert.ok(rendered.sms.includes('CTZ-C1'));
    assert.ok(rendered.sms.length <= 300);
    assert.ok(rendered.subject.includes('SAFETY NOTICE'));
    assert.ok(rendered.body.includes('Cetirizine 10mg'));
    assert.ok(rendered.body.includes('Sunrise Wholesale'));
  });

  test('renders SHOP_TO_CUSTOMER notice template with pharmacy instructions', () => {
    const rendered = renderTemplates({
      audience: 'SHOP_TO_CUSTOMER',
      noticeType: 'RECALL',
      severity: 'CRITICAL',
      data: {
        customerName: 'Prashant Melshetty',
        medicineName: 'Cetirizine 10mg',
        batchNumber: 'CTZ-C1',
        expiryDate: '2027-05-31',
        storeName: 'MedLedger Central Pharmacy',
        storePhone: '080-22345678',
        message: 'Voluntary manufacturer recall.'
      }
    });

    assert.ok(rendered.sms.includes('CTZ-C1'));
    assert.ok(rendered.sms.includes('080-22345678'));
    assert.ok(rendered.sms.length <= 300);
    assert.ok(rendered.body.includes('Prashant Melshetty'));
    assert.ok(rendered.body.includes('Stop using & return to pharmacy'));
    assert.ok(rendered.body.includes('MedLedger Central Pharmacy'));
  });

  test('renders CUSTOMER_EXPIRY reminder template correctly', () => {
    const rendered = renderTemplates({
      audience: 'CUSTOMER_EXPIRY',
      data: {
        customerName: 'Praveen',
        medicineName: 'Dolo 500mg',
        batchNumber: 'DLO-X1',
        expiryDate: '2027-12-31',
        storeName: 'MedLedger Central Pharmacy',
        storePhone: '080-22345678'
      }
    });

    assert.ok(rendered.sms.includes('DLO-X1'));
    assert.ok(rendered.sms.includes('080-22345678'));
    assert.ok(rendered.body.includes('Praveen'));
    assert.ok(rendered.body.includes('MEDICATION EXPIRY REMINDER'));
  });

  test('renders SHOP_TO_SUPPLIER acknowledgement template', () => {
    const rendered = renderTemplates({
      audience: 'SHOP_TO_SUPPLIER',
      data: {
        medicineName: 'Cetirizine 10mg',
        batchNumber: 'CTZ-C1',
        supplierName: 'Sunrise Wholesale',
        storeName: 'MedLedger Central Pharmacy',
        storePhone: '080-22345678',
        replyMessage: 'All 80 units quarantined in secure bin.'
      }
    });

    assert.ok(rendered.subject.includes('ACKNOWLEDGED'));
    assert.ok(rendered.body.includes('quarantined'));
    assert.ok(rendered.body.includes('MedLedger Central Pharmacy'));
  });
});

describe('Real SMTP Configuration & Error Handling', () => {
  test('sendEmail returns Email not configured when SMTP credentials are absent', async () => {
    const res = await sendEmail({
      to: 'customer@example.com',
      subject: 'Test Subject',
      html: '<p>Test Body</p>',
      config: {}
    });
    assert.equal(res.success, false);
    assert.equal(res.error, 'Email not configured');
  });

  test('sendEmail rejects invalid email addresses before attempting SMTP', async () => {
    const res = await sendEmail({
      to: 'not-an-email',
      subject: 'Test Subject',
      html: '<p>Test Body</p>',
      config: { SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u', SMTP_PASS: 'p' }
    });
    assert.equal(res.success, false);
    assert.equal(res.error, 'Invalid recipient email address');
  });
});

describe('Delivery Execution with Transport Override', () => {
  test('succeeds via transportOverride when mail server accepts message', async () => {
    const mockTransport = {
      sendMail: async () => ({ messageId: '<test-msg-123@medledger.local>' })
    };

    const delivery = {
      channel: 'EMAIL',
      destination: 'patient@example.com',
      subject: 'Receipt',
      body: 'Thank you for visiting.'
    };

    const result = await executeDelivery(delivery, {
      config: { SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u', SMTP_PASS: 'p' },
      transportOverride: mockTransport
    });

    assert.equal(result.status, 'SENT');
    assert.equal(result.attempts, 1);
    assert.equal(result.providerMessageId, '<test-msg-123@medledger.local>');
    assert.equal(result.error, null);
  });

  test('fails gracefully when transportOverride rejects', async () => {
    const failingTransport = {
      sendMail: async () => { throw new Error('SMTP connection refused'); }
    };

    const delivery = {
      channel: 'EMAIL',
      destination: 'patient@example.com',
      subject: 'Receipt',
      body: 'Test failure'
    };

    const result = await executeDelivery(delivery, {
      config: { SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u', SMTP_PASS: 'p' },
      transportOverride: failingTransport
    });

    assert.equal(result.status, 'FAILED');
    assert.equal(result.attempts, 1);
    assert.ok(result.error.includes('SMTP connection refused'));
  });
});
