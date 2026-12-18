/**
 * AES-256-GCM encryption/decryption and masking utilities for AI provider API keys.
 * Uses Web Crypto API (crypto.subtle) compatible with Cloudflare Workers and Node 22.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const CIPHERTEXT_PREFIX = 'v1';
const KDF_DOMAIN_PREFIX = 'solaris-ai-key-v1:';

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

export function getEncryptionSecret(env) {
  const primary = String(env?.AI_KEY_ENCRYPTION_SECRET || '').trim();
  if (primary) return primary;
  const fallback = String(env?.SESSION_SECRET || '').trim();
  if (fallback) return fallback;
  return '';
}

async function deriveAesGcmKey(env, usages) {
  const rawSecret = getEncryptionSecret(env);
  if (!rawSecret) {
    throw new Error('AI_KEY_ENCRYPTION_SECRET (or SESSION_SECRET fallback) is not configured.');
  }
  const keyMaterial = await crypto.subtle.digest(
    'SHA-256',
    textEncoder.encode(`${KDF_DOMAIN_PREFIX}${rawSecret}`),
  );
  return crypto.subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, usages);
}

export async function encryptSecret(plaintext, env) {
  const text = String(plaintext || '');
  if (!text) {
    throw new Error('Cannot encrypt an empty secret.');
  }
  const key = await deriveAesGcmKey(env, ['encrypt']);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    textEncoder.encode(text),
  );
  return `${CIPHERTEXT_PREFIX}:${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(encrypted))}`;
}

export async function decryptSecret(ciphertext, env) {
  const raw = String(ciphertext || '').trim();
  const parts = raw.split(':');
  if (parts.length !== 3 || parts[0] !== CIPHERTEXT_PREFIX || !parts[1] || !parts[2]) {
    throw new Error('Invalid encrypted secret format.');
  }
  const key = await deriveAesGcmKey(env, ['decrypt']);
  const iv = base64UrlToBytes(parts[1]);
  if (iv.length !== 12) {
    throw new Error('Invalid AES-GCM IV length.');
  }
  const cipherBytes = base64UrlToBytes(parts[2]);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
  return textDecoder.decode(decrypted);
}

export function maskApiKey(key) {
  const trimmed = String(key || '').trim();
  if (!trimmed) return '****';
  if (trimmed.length < 10) {
    return `****${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function timingSafeEqualStr(a, b) {
  const strA = String(a ?? '');
  const strB = String(b ?? '');
  const len = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < len; i += 1) {
    const codeA = i < strA.length ? strA.charCodeAt(i) : 0;
    const codeB = i < strB.length ? strB.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}
