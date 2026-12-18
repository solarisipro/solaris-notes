import { getCurrentUser, jsonResponse } from '../../../_lib/auth.js';
import { encryptSecret, getEncryptionSecret, maskApiKey } from '../../../_lib/ai-crypto.js';
import {
  AI_PROVIDER_ROLES,
  AI_PROVIDER_TYPES,
  resolveChatCompletionsUrl,
} from '../../../_lib/ai-gateway.js';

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

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) return jsonResponse({ error: 'Profile ID is required.' }, 400);

  const existing = await env.DB.prepare(
    'SELECT * FROM ai_provider_profiles WHERE id = ? LIMIT 1',
  )
    .bind(id)
    .first();

  if (!existing) {
    return jsonResponse({ error: 'Profile not found.' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const nextName =
    body?.name !== undefined ? String(body.name).trim().slice(0, 80) : existing.name;
  const nextProviderType =
    body?.providerType !== undefined ? String(body.providerType).trim() : existing.provider_type;
  const nextBaseUrl =
    body?.baseUrl !== undefined ? String(body.baseUrl).trim().slice(0, 300) : existing.base_url;
  const nextDefaultModel =
    body?.defaultModel !== undefined
      ? String(body.defaultModel).trim().slice(0, 120)
      : existing.default_model;
  const nextAllowModelOverride =
    body?.allowModelOverride !== undefined
      ? body.allowModelOverride === true || body.allowModelOverride === 1
        ? 1
        : 0
      : Number(existing.allow_model_override || 0);
  const nextRole = body?.role !== undefined ? String(body.role).trim() : existing.role;
  const nextEnabled =
    body?.enabled !== undefined ? (body.enabled ? 1 : 0) : Number(existing.enabled);

  if (!nextName) return jsonResponse({ error: 'Profile name cannot be empty.' }, 400);
  if (!AI_PROVIDER_TYPES.includes(nextProviderType)) {
    return jsonResponse({ error: 'Invalid providerType.' }, 400);
  }
  if (!AI_PROVIDER_ROLES.includes(nextRole)) {
    return jsonResponse({ error: 'Invalid role.' }, 400);
  }
  if (!nextDefaultModel) return jsonResponse({ error: 'Default model cannot be empty.' }, 400);

  try {
    resolveChatCompletionsUrl(nextProviderType, nextBaseUrl);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  let nextApiKeyEnc = existing.api_key_enc;
  let nextKeyHint = existing.key_hint;
  const rawNewKey = body?.apiKey !== undefined ? String(body.apiKey || '').trim() : '';
  if (rawNewKey) {
    if (!getEncryptionSecret(env)) {
      return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
    }
    nextApiKeyEnc = await encryptSecret(rawNewKey, env);
    nextKeyHint = maskApiKey(rawNewKey);
  }

  const now = new Date().toISOString();
  if (nextRole === 'primary' && existing.role !== 'primary') {
    await env.DB.prepare(
      "UPDATE ai_provider_profiles SET role = 'standby', updated_at = ? WHERE role = 'primary' AND id != ?",
    )
      .bind(now, id)
      .run();
  }

  await env.DB.prepare(
    `UPDATE ai_provider_profiles
     SET name = ?, provider_type = ?, base_url = ?, api_key_enc = ?, key_hint = ?,
         default_model = ?, allow_model_override = ?, role = ?, enabled = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      nextName,
      nextProviderType,
      nextBaseUrl,
      nextApiKeyEnc,
      nextKeyHint,
      nextDefaultModel,
      nextAllowModelOverride,
      nextRole,
      nextEnabled,
      now,
      id,
    )
    .run();

  const updated = await env.DB.prepare(
    `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override, role, enabled,
            last_status, last_error, last_latency_ms, last_checked_at, last_alerted_at,
            created_at, updated_at
     FROM ai_provider_profiles WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse({ profile: formatProfileRow(updated) });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) return jsonResponse({ error: 'Profile ID is required.' }, 400);

  const existing = await env.DB.prepare(
    'SELECT id FROM ai_provider_profiles WHERE id = ? LIMIT 1',
  )
    .bind(id)
    .first();

  if (!existing) {
    return jsonResponse({ error: 'Profile not found.' }, 404);
  }

  await env.DB.prepare('DELETE FROM ai_provider_profiles WHERE id = ?').bind(id).run();
  return jsonResponse({ ok: true, id });
}
