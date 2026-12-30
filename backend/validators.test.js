import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhone,
  isValidPhone,
  formatPhone,
  normalizeEmail,
  isValidEmail
} from './validators.js';

describe('Shared Phone Validation & Normalisation (Indian Mobile)', () => {
  test('accepts and normalises valid 10-digit and prefixed numbers', () => {
    assert.equal(normalizePhone('9876543210'), '+919876543210');
    assert.equal(normalizePhone('+91 98765 43210'), '+919876543210');
    assert.equal(normalizePhone('098765-43210'), '+919876543210');
    assert.equal(normalizePhone('91(98765)43210'), '+919876543210');
    assert.equal(isValidPhone('6789012345'), true);
    assert.equal(isValidPhone('7890123456'), true);
  });

  test('formats valid numbers as +91 XXXXX XXXXX', () => {
    assert.equal(formatPhone('+919876543210'), '+91 98765 43210');
    assert.equal(formatPhone('9876543210'), '+91 98765 43210');
  });

  test('rejects letters, wrong starting digits, wrong lengths, and empty values', () => {
    assert.equal(normalizePhone('8w9234242342342'), null);
    assert.equal(isValidPhone('8w9234242342342'), false);
    assert.equal(normalizePhone('12345'), null);
    assert.equal(normalizePhone('5876543210'), null);
    assert.equal(normalizePhone('98765432101234'), null);
    assert.equal(normalizePhone(''), null);
    assert.equal(isValidPhone(''), false);
    assert.equal(normalizePhone('98765abc10'), null);
    assert.equal(normalizePhone('98765+43210'), null);
  });
});

describe('Shared Email Validation & Normalisation', () => {
  test('trims, lowercases, and accepts valid emails', () => {
    assert.equal(normalizeEmail('  User@Example.COM  '), 'user@example.com');
    assert.equal(isValidEmail('pharmacist@medledger.co.in'), true);
  });

  test('rejects invalid email formats and lengths > 254', () => {
    assert.equal(normalizeEmail(''), null);
    assert.equal(normalizeEmail('no-at-sign.com'), null);
    assert.equal(normalizeEmail('a@b@c.com'), null);
    assert.equal(normalizeEmail('user@localhost'), null);
    assert.equal(normalizeEmail('user@.com'), null);
    assert.equal(normalizeEmail('user name@example.com'), null);
    const tooLong = `${'a'.repeat(245)}@example.com`;
    assert.equal(tooLong.length > 254, true);
    assert.equal(normalizeEmail(tooLong), null);
    assert.equal(isValidEmail(tooLong), false);
  });
});
