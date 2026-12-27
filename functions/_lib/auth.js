/**
 * Shared authentication, session cookie, Turnstile, and D1 user helpers
 * for Solaris Notes Cloudflare Pages Functions.
 */

import { resolveUserAccess } from './rbac.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const SESSION_COOKIE_NAME = 'sn_session';
export const OAUTH_STATE_COOKIE_NAME = 'sn_oauth_state';
export const SESSION_TTL_SEC = 60 * 60 * 12; // 12 hours absolute cap
export const SESSION_TOKEN_VERSION = 2;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  return new Response(JSON.stringify(data), { status, headers });
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(String(text)));
  const bytes = new Uint8Array(digest);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomId(prefix = 'id') {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `${prefix}_${bytesToBase64Url(bytes)}`;
}

export function randomOtpCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signToken(payload, secret) {
  if (!secret) throw new Error('SESSION_SECRET is not configured');
  const encodedPayload = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(encodedPayload));
  const encodedSig = bytesToBase64Url(new Uint8Array(sig));
  return `${encodedPayload}.${encodedSig}`;
}

export async function verifyToken(token, secret) {
  if (!token || !secret || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  try {
    const key = await importHmacKey(secret);
    const expectedSig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(encodedPayload));
    const expectedEncoded = bytesToBase64Url(new Uint8Array(expectedSig));
    if (!timingSafeEqual(encodedSig, expectedEncoded)) return null;
    const payload = JSON.parse(textDecoder.decode(base64UrlToBytes(encodedPayload)));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        map[k] = decodeURIComponent(v);
      } catch {
        map[k] = v;
      }
    }
  }
  return map;
}

export function resolveCookieDomain(request) {
  if (!request) return null;
  try {
    const host = new URL(request.url).hostname.toLowerCase();
    if (host === 'solaris-sub.xyz' || host.endsWith('.solaris-sub.xyz')) {
      return '.solaris-sub.xyz';
    }
  } catch {
    return null;
  }
  return null;
}

export function buildCookie(name, value, maxAgeSec, request) {
  const isHttps = !request || new URL(request.url).protocol === 'https:';
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  const domain = resolveCookieDomain(request);
  if (domain) attrs.push(`Domain=${domain}`);
  if (typeof maxAgeSec === 'number' && Number.isFinite(maxAgeSec)) {
    attrs.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`);
  }
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function buildSessionCookie(token, request, maxAgeSec = null) {
  return buildCookie(SESSION_COOKIE_NAME, token, maxAgeSec, request);
}

export function clearCookie(name, request) {
  return buildCookie(name, '', 0, request);
}

export function getAdminEmail(env) {
  return String(env?.ADMIN_EMAIL || 'solaris.ipro@gmail.com').trim().toLowerCase();
}

export async function getClientIpHash(request, env) {
  const ip =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '0.0.0.0';
  const salt = env?.SESSION_SECRET || 'solaris-notes-ip-salt';
  return sha256Hex(`${salt}:${ip}`);
}

export function getProviders(env) {
  return {
    google: Boolean(env?.GOOGLE_CLIENT_ID && env?.GOOGLE_CLIENT_SECRET),
    email: Boolean(env?.RESEND_API_KEY),
    turnstileSiteKey: env?.TURNSTILE_SITE_KEY || '',
  };
}

export async function verifyTurnstile(token, request, env) {
  const secret = env?.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  try {
    const form = new URLSearchParams({
      secret,
      response: String(token),
    });
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) form.set('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.success);
  } catch {
    return false;
  }
}

export function formatUser(row, env) {
  if (!row) return null;
  const email = String(row.email || '').toLowerCase();
  const isSuperAdmin = email === getAdminEmail(env);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url || null,
    isAdmin: isSuperAdmin,
    isSuperAdmin,
    hasConsoleAccess: isSuperAdmin,
    permissions: [],
    allowedOpsLinkIds: [],
  };
}

export async function getCurrentSession(request, env) {
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return { user: null, expiresAt: null, hasInvalidCookie: false };
  if (!env?.DB || !env?.SESSION_SECRET) {
    return { user: null, expiresAt: null, hasInvalidCookie: false };
  }
  const now = Date.now();
  const payload = await verifyToken(rawToken, env.SESSION_SECRET);
  if (
    !payload ||
    payload.v !== SESSION_TOKEN_VERSION ||
    !payload.uid ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= now ||
    payload.exp > now + SESSION_TTL_SEC * 1000 + 60_000
  ) {
    return { user: null, expiresAt: null, hasInvalidCookie: true };
  }
  try {
    const row = await env.DB.prepare(
      'SELECT id, email, name, avatar_url FROM users WHERE id = ? LIMIT 1',
    )
      .bind(payload.uid)
      .first();
    const baseUser = formatUser(row, env);
    if (!baseUser) {
      return { user: null, expiresAt: null, hasInvalidCookie: true };
    }
    const access = await resolveUserAccess(baseUser, env);
    const user = {
      ...baseUser,
      isSuperAdmin: access.isSuperAdmin,
      isAdmin: access.isSuperAdmin,
      hasConsoleAccess: access.hasConsoleAccess,
      permissions: access.permissions,
      allowedOpsLinkIds: access.allowedOpsLinkIds,
    };
    return { user, expiresAt: payload.exp, hasInvalidCookie: false };
  } catch {
    return { user: null, expiresAt: null, hasInvalidCookie: false };
  }
}

export async function getCurrentUser(request, env) {
  const session = await getCurrentSession(request, env);
  return session.user;
}

export async function upsertUser(env, { email, name, avatarUrl = null, googleSub = null }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('Email is required');
  const now = new Date().toISOString();
  const displayName = String(name || cleanEmail.split('@')[0] || 'Reader').trim().slice(0, 48);

  const existing = await env.DB.prepare(
    'SELECT id, email, name, avatar_url, google_sub FROM users WHERE LOWER(email) = ? LIMIT 1',
  )
    .bind(cleanEmail)
    .first();

  if (existing) {
    const nextName = displayName || existing.name;
    const nextAvatar = avatarUrl || existing.avatar_url || null;
    const nextSub = googleSub || existing.google_sub || null;
    await env.DB.prepare(
      'UPDATE users SET name = ?, avatar_url = ?, google_sub = ?, updated_at = ? WHERE id = ?',
    )
      .bind(nextName, nextAvatar, nextSub, now, existing.id)
      .run();
    return formatUser(
      { id: existing.id, email: existing.email, name: nextName, avatar_url: nextAvatar },
      env,
    );
  }

  const id = randomId('usr');
  await env.DB.prepare(
    'INSERT INTO users (id, email, name, avatar_url, google_sub, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, cleanEmail, displayName, avatarUrl || null, googleSub || null, now, now)
    .run();

  return formatUser({ id, email: cleanEmail, name: displayName, avatar_url: avatarUrl }, env);
}

export async function createSessionForUser(userId, request, env) {
  const now = Date.now();
  const token = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: userId, iat: now, exp: now + SESSION_TTL_SEC * 1000 },
    env.SESSION_SECRET,
  );
  return buildSessionCookie(token, request, null);
}

const ALLOWED_RETURN_ORIGINS = new Set([
  'https://karvethium.solaris-sub.xyz',
  'https://karvethium.pages.dev',
]);

export function sanitizeReturnTo(raw) {
  const val = String(raw || '/').trim();
  if (val.startsWith('/') && !val.startsWith('//')) return val;
  try {
    const parsed = new URL(val);
    if (ALLOWED_RETURN_ORIGINS.has(parsed.origin)) {
      return parsed.toString();
    }
  } catch {
    // fall through
  }
  return '/';
}
