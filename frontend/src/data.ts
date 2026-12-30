export const daysLeft = (date: string) => Math.ceil((new Date(date).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
export const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';
export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } });
  const body = await response.json().catch(() => ({ error: 'The server returned an invalid response' }));
  if (!response.ok) throw new Error(body.error || 'Request failed');
  return body;
}

export function sanitizePhoneInput(raw: string): string {
  // Allow only digits, spaces, and a leading +
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch >= '0' && ch <= '9') out += ch;
    else if (ch === ' ') out += ch;
    else if (ch === '+' && out.length === 0) out += ch;
  }
  return out.slice(0, 14);
}

export function normalizePhone(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (/[^0-9+\s\-()]/.test(trimmed)) return null;
  if (trimmed.indexOf('+', 1) !== -1) return null;
  const cleaned = trimmed.replace(/[\s\-()]/g, '');
  if (!cleaned) return null;
  const match = cleaned.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  return match ? `+91${match[1]}` : null;
}

export function isValidPhone(raw: unknown): boolean {
  return normalizePhone(raw) !== null;
}

export function formatPhone(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const norm = normalizePhone(raw);
  if (!norm) return String(raw);
  return `+91 ${norm.slice(3, 8)} ${norm.slice(8)}`;
}

export function normalizeEmail(raw: unknown): string | null {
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
  return emailRegex.test(cleaned) ? cleaned : null;
}

export function isValidEmail(raw: unknown): boolean {
  return normalizeEmail(raw) !== null;
}

export function getPhoneError(raw: string, required = false): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return required ? 'Enter a valid 10-digit mobile number' : '';
  return isValidPhone(trimmed) ? '' : 'Enter a valid 10-digit mobile number';
}

export function getEmailError(raw: string, required = false): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return required ? 'Enter a valid email address' : '';
  return isValidEmail(trimmed) ? '' : 'Enter a valid email address';
}
