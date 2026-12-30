// Shared phone & email validation and normalisation helpers (source of truth)

/**
 * Normalises an Indian mobile number to "+91XXXXXXXXXX".
 * Accepts 10 digits starting with 6, 7, 8, or 9, with optional leading +91, 91, or 0.
 * Strips spaces, dashes (-), and brackets ((, )).
 * Rejects letters or any other characters, returning null.
 */
export function normalizePhone(raw) {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  // Reject letters or any characters other than digits, +, spaces, dashes, and brackets
  if (/[^0-9+\s\-()]/.test(trimmed)) return null;

  // '+' is only valid at the very start
  if (trimmed.indexOf('+', 1) !== -1) return null;

  const cleaned = trimmed.replace(/[\s\-()]/g, '');
  if (!cleaned) return null;

  // Match optional +91 / 91 / 0 followed by 10 digits starting with 6-9
  const match = cleaned.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  if (!match) return null;

  return `+91${match[1]}`;
}

/**
 * Returns true if the input is a valid Indian mobile number.
 */
export function isValidPhone(raw) {
  return normalizePhone(raw) !== null;
}

/**
 * Formats a valid phone number as "+91 XXXXX XXXXX" for display on screen and invoices.
 */
export function formatPhone(raw) {
  if (raw === null || raw === undefined) return '';
  const norm = normalizePhone(raw);
  if (!norm) return String(raw);
  return `+91 ${norm.slice(3, 8)} ${norm.slice(8)}`;
}

/**
 * Normalises an email address (trims whitespace and lowercases) and validates format.
 * Requires a single @, valid local and domain parts with at least one dot in the domain,
 * no spaces, and maximum length of 254 characters. Returns null if invalid.
 */
export function normalizeEmail(raw) {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).trim().toLowerCase();
  if (!cleaned || cleaned.length > 254) return null;

  const parts = cleaned.split('@');
  if (parts.length !== 2) return null;

  const [local, domain] = parts;
  if (!local || !domain || local.length > 64) return null;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return null;
  if (!domain.includes('.')) return null;

  const emailRegex = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
  if (!emailRegex.test(cleaned)) return null;

  return cleaned;
}

/**
 * Returns true if the input is a valid email address.
 */
export function isValidEmail(raw) {
  return normalizeEmail(raw) !== null;
}
