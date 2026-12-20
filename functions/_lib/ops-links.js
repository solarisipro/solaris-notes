/**
 * Encrypted ops links board helpers & generic 30-second one-time HMAC-SHA256 SSO ticket signer.
 */

import { randomId, signToken } from './auth.js';
import { decryptSecret, encryptSecret } from './ai-crypto.js';

export const SSO_TICKET_ISSUER = 'yc-admin-hub';
export const SSO_TICKET_VERSION = 1;
export const SSO_TICKET_TTL_MS = 30_000;

export function validateOpsUrl(raw) {
  const str = String(raw || '').trim();
  if (!str || str.length > 500) {
    return { ok: false, error: 'URL is required and must be at most 500 characters.' };
  }
  if (!/^https?:\/\//i.test(str)) {
    return { ok: false, error: 'URL must start with https:// or http://.' };
  }
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'URL must use https:// or http:// protocol.' };
    }
    return { ok: true, value: str };
  } catch {
    return { ok: false, error: 'URL is not valid.' };
  }
}

export function validateExpiresAt(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const str = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return { ok: false, error: 'expiresAt must be in YYYY-MM-DD format.' };
  }
  const ts = Date.parse(`${str}T00:00:00Z`);
  if (!Number.isFinite(ts) || new Date(ts).toISOString().slice(0, 10) !== str) {
    return { ok: false, error: 'expiresAt is not a valid calendar date.' };
  }
  return { ok: true, value: str };
}

export function validateSortOrder(raw, defaultValue = 100) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: defaultValue };
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0 || num > 99999) {
    return { ok: false, error: 'sortOrder must be an integer between 0 and 99999.' };
  }
  return { ok: true, value: num };
}

export function computeDaysLeft(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return null;
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const todayUtcMs = Date.parse(`${todayStr}T00:00:00Z`);
  const expUtcMs = Date.parse(`${expiresAt}T00:00:00Z`);
  if (!Number.isFinite(todayUtcMs) || !Number.isFinite(expUtcMs)) return null;
  return Math.round((expUtcMs - todayUtcMs) / 86_400_000);
}

export async function encryptOpsLinkFields(
  { title, url, note, ssoSecret },
  env,
) {
  const titleEnc = await encryptSecret(title, env);
  const urlEnc = await encryptSecret(url, env);
  const noteEnc = note ? await encryptSecret(note, env) : null;
  const ssoSecretEnc = ssoSecret ? await encryptSecret(ssoSecret, env) : null;
  return { titleEnc, urlEnc, noteEnc, ssoSecretEnc };
}

export async function decryptOpsLinkRow(row, env, nowMs = Date.now()) {
  const title = await decryptSecret(row.title_enc, env);
  const url = await decryptSecret(row.url_enc, env);
  const note = row.note_enc ? await decryptSecret(row.note_enc, env) : '';
  const hasSsoSecret = Boolean(row.sso_secret_enc);
  const ssoEnabled = Boolean(Number(row.sso_enabled) === 1);
  const expiresAt = row.expires_at || null;
  const daysLeft = computeDaysLeft(expiresAt, nowMs);

  return {
    id: row.id,
    title,
    groupName: row.group_name || '控制台',
    url,
    note,
    expiresAt,
    daysLeft,
    ssoEnabled,
    hasSsoSecret,
    sortOrder: Number(row.sort_order ?? 100),
    updatedAt: row.updated_at,
  };
}

export async function signSsoTicket({
  subjectEmail,
  secret,
  ttlMs = SSO_TICKET_TTL_MS,
  nowMs = Date.now(),
}) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    throw new Error('SSO secret is required.');
  }
  const payload = {
    v: SSO_TICKET_VERSION,
    iss: SSO_TICKET_ISSUER,
    sub: String(subjectEmail || '').trim().toLowerCase(),
    iat: nowMs,
    exp: nowMs + ttlMs,
    nonce: randomId('n'),
  };
  const ticket = await signToken(payload, cleanSecret);
  return { ticket, payload };
}

export function buildSsoLaunchUrl(targetUrl, ticket) {
  const base = String(targetUrl || '').split('#')[0];
  return `${base}#sso_ticket=${encodeURIComponent(ticket)}`;
}
