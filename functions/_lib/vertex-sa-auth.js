/**
 * Zero-dependency GCP Vertex AI Service Account OAuth2 JWT authentication.
 * Uses Web Crypto API (crypto.subtle) compatible with Cloudflare Workers and Node 22+.
 */

const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const CLOUD_PLATFORM_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const TOKEN_TTL_MS = 50 * 60 * 1000;
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

const tokenCache = new Map();

export function clearVertexSaTokenCache() {
  tokenCache.clear();
}

export function parseVertexServiceAccountJson(rawJson) {
  let obj = rawJson;
  if (typeof rawJson === 'string') {
    const trimmed = rawJson.trim();
    if (!trimmed) {
      throw new Error('Service Account JSON is required.');
    }
    try {
      obj = JSON.parse(trimmed);
    } catch {
      throw new Error('Service Account JSON is not valid JSON.');
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('Service Account JSON must be a JSON object.');
  }

  if (obj.type !== undefined && obj.type !== 'service_account') {
    throw new Error('Service Account JSON "type" must be "service_account".');
  }

  const projectId = String(obj.project_id || '').trim();
  const clientEmail = String(obj.client_email || '').trim();
  const privateKey = String(obj.private_key || '').trim();
  const privateKeyId = String(obj.private_key_id || '').trim();
  const tokenUri = String(obj.token_uri || DEFAULT_TOKEN_URI).trim();

  if (!projectId) {
    throw new Error('Service Account JSON is missing "project_id".');
  }
  if (!clientEmail) {
    throw new Error('Service Account JSON is missing "client_email".');
  }
  if (!privateKey || !privateKey.includes('BEGIN PRIVATE KEY')) {
    throw new Error('Service Account JSON is missing a valid PKCS#8 "private_key".');
  }

  let parsedTokenUri;
  try {
    parsedTokenUri = new URL(tokenUri);
  } catch {
    throw new Error('Service Account JSON "token_uri" is not a valid URL.');
  }
  if (parsedTokenUri.protocol !== 'https:') {
    throw new Error('Service Account JSON "token_uri" must use https://.');
  }

  return {
    type: 'service_account',
    project_id: projectId,
    client_email: clientEmail,
    private_key: privateKey,
    private_key_id: privateKeyId || undefined,
    token_uri: tokenUri,
  };
}

export function maskVertexServiceAccount(parsed) {
  const projectId = String(parsed?.project_id || '').trim();
  if (!projectId) return 'sa:configured';
  return `sa:${projectId}`;
}

export function normalizeVertexSaBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) {
    throw new Error('Base URL or Vertex location (e.g. us-central1) is required.');
  }

  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.toLowerCase() === 'global') {
      candidate = 'https://aiplatform.googleapis.com';
    } else if (/^[a-z]+-[a-z0-9-]+$/i.test(candidate)) {
      candidate = `https://${candidate.toLowerCase()}-aiplatform.googleapis.com`;
    } else {
      throw new Error(
        'Vertex AI Base URL must be https://<region>-aiplatform.googleapis.com or a region shorthand like us-central1.',
      );
    }
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Vertex AI Base URL is not a valid URL.');
  }

  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Vertex AI Base URL must use https:// (or http://localhost for local debugging).');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function extractVertexLocation(baseUrl) {
  const normalized = normalizeVertexSaBaseUrl(baseUrl);
  const parsed = new URL(normalized);
  const host = parsed.hostname.toLowerCase();
  if (host === 'aiplatform.googleapis.com') {
    return 'global';
  }
  const suffix = '-aiplatform.googleapis.com';
  if (host.endsWith(suffix) && host.length > suffix.length) {
    return host.slice(0, -suffix.length);
  }
  return 'us-central1';
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function jsonToBase64Url(obj) {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToPkcs8Bytes(pem) {
  const b64 = String(pem)
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!b64) {
    throw new Error('Service Account private_key PEM is empty.');
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function getVertexSaAccessToken({
  saJson,
  fetchImpl = fetch,
  timeoutMs = 15000,
}) {
  const sa = parseVertexServiceAccountJson(saJson);
  const cacheKey = `${sa.project_id}:${sa.client_email}`;
  const nowMs = Date.now();
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - nowMs > TOKEN_REFRESH_BUFFER_MS) {
    return cached.accessToken;
  }

  const keyBytes = pemToPkcs8Bytes(sa.private_key);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const iat = Math.floor(nowMs / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  if (sa.private_key_id) {
    header.kid = sa.private_key_id;
  }
  const payload = {
    iss: sa.client_email,
    scope: CLOUD_PLATFORM_SCOPE,
    aud: sa.token_uri,
    iat,
    exp: iat + 3600,
  };

  const signingInput = `${jsonToBase64Url(header)}.${jsonToBase64Url(payload)}`;
  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  const assertion = `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  }).toString();

  const res = await fetchImpl(sa.token_uri, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OAuth token exchange failed (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json().catch(() => null);
  const accessToken = String(data?.access_token || '').trim();
  if (!accessToken) {
    throw new Error('OAuth token response did not include access_token.');
  }

  tokenCache.set(cacheKey, {
    accessToken,
    expiresAtMs: Date.now() + TOKEN_TTL_MS,
  });

  return accessToken;
}
