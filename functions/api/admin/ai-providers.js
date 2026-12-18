import { getCurrentUser, jsonResponse, randomId } from '../../_lib/auth.js';
import { encryptSecret, getEncryptionSecret, maskApiKey } from '../../_lib/ai-crypto.js';
import {
  AI_PROVIDER_PRESETS,
  AI_PROVIDER_ROLES,
  AI_PROVIDER_TYPES,
  getEnvFallbackSummary,
  resolveChatCompletionsUrl,
} from '../../_lib/ai-gateway.js';

function formatProfileRow(row) {
  return {
    id: row.id,
    name: row.name,
    providerType: row.provider_type,
    baseUrl: row.base_url,
    keyHint: row.key_hint,
    defaultModel: row.default_model,
    allowModelOverride: Boolean(row.allow_model_override),
    role: row.role,
    enabled: Boolean(row.enabled),
    lastStatus: row.last_status || 'unknown',
    lastError: row.last_error || null,
    lastLatencyMs: row.last_latency_ms ?? null,
    lastCheckedAt: row.last_checked_at || null,
    lastAlertedAt: row.last_alerted_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function requireAdmin(request, env) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return { error: jsonResponse({ error: 'Authentication required.' }, 401) };
  }
  if (!user.isAdmin) {
    return { error: jsonResponse({ error: 'Admin permission required.' }, 403) };
  }
  return { user };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  let rows = [];
  try {
    const res = await env.DB.prepare(
      `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override, role, enabled,
              last_status, last_error, last_latency_ms, last_checked_at, last_alerted_at,
              created_at, updated_at
       FROM ai_provider_profiles
       ORDER BY CASE role WHEN 'primary' THEN 0 WHEN 'fallback' THEN 1 ELSE 2 END, updated_at DESC`,
    ).all();
    rows = res?.results || [];
  } catch (err) {
    return jsonResponse(
      { error: 'AI provider table is not ready. Run migration 0004_ai_providers.sql first.' },
      503,
    );
  }

  return jsonResponse({
    profiles: rows.map(formatProfileRow),
    presets: AI_PROVIDER_PRESETS,
    envFallback: getEnvFallbackSummary(env),
    internalProxyConfigured: Boolean(String(env?.INTERNAL_AI_TOKEN || '').trim()),
    encryptionConfigured: Boolean(getEncryptionSecret(env)),
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const name = String(body?.name || '').trim().slice(0, 80);
  const providerType = String(body?.providerType || '').trim();
  const baseUrl = String(body?.baseUrl || '').trim().slice(0, 300);
  const apiKey = String(body?.apiKey || '').trim();
  const defaultModel = String(body?.defaultModel || '').trim().slice(0, 120);
  const allowModelOverride = body?.allowModelOverride === true || body?.allowModelOverride === 1 ? 1 : 0;
  const role = AI_PROVIDER_ROLES.includes(body?.role) ? body.role : 'standby';
  const enabled = body?.enabled === false || body?.enabled === 0 ? 0 : 1;

  if (!name) return jsonResponse({ error: 'Profile name is required.' }, 400);
  if (!AI_PROVIDER_TYPES.includes(providerType)) {
    return jsonResponse({ error: 'Invalid providerType.' }, 400);
  }
  if (!apiKey) return jsonResponse({ error: 'API key is required.' }, 400);
  if (!defaultModel) return jsonResponse({ error: 'Default model is required.' }, 400);

  try {
    resolveChatCompletionsUrl(providerType, baseUrl);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  const apiKeyEnc = await encryptSecret(apiKey, env);
  const keyHint = maskApiKey(apiKey);
  const id = randomId('aip');
  const now = new Date().toISOString();

  if (role === 'primary') {
    await env.DB.prepare(
      "UPDATE ai_provider_profiles SET role = 'standby', updated_at = ? WHERE role = 'primary'",
    )
      .bind(now)
      .run();
  }

  await env.DB.prepare(
    `INSERT INTO ai_provider_profiles (
       id, name, provider_type, base_url, api_key_enc, key_hint, default_model,
       allow_model_override, role, enabled, last_status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)`,
  )
    .bind(
      id,
      name,
      providerType,
      baseUrl,
      apiKeyEnc,
      keyHint,
      defaultModel,
      allowModelOverride,
      role,
      enabled,
      now,
      now,
    )
    .run();

  const created = await env.DB.prepare(
    `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override, role, enabled,
            last_status, last_error, last_latency_ms, last_checked_at, last_alerted_at,
            created_at, updated_at
     FROM ai_provider_profiles WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse({ profile: formatProfileRow(created) }, 201);
}
