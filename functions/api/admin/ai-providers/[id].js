import { getCurrentUser, jsonResponse } from '../../../_lib/auth.js';
import { encryptSecret, getEncryptionSecret, maskApiKey } from '../../../_lib/ai-crypto.js';
import {
  AI_PROVIDER_PRESETS,
  AI_PROVIDER_ROLES,
  AI_PROVIDER_TYPES,
  resolveChatCompletionsUrl,
} from '../../../_lib/ai-gateway.js';
import {
  maskVertexServiceAccount,
  normalizeVertexSaBaseUrl,
  parseVertexServiceAccountJson,
} from '../../../_lib/vertex-sa-auth.js';

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function parseDailyLimit(raw) {
  if (raw === null || raw === '') return { ok: true, value: null };
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 1000000) {
    return { ok: false, error: 'dailyRequestLimit must be an integer between 1 and 1000000.' };
  }
  return { ok: true, value: num };
}

function parseExpiresAt(raw) {
  if (raw === null || String(raw).trim() === '') {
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

function sanitizeAvailableModels(raw) {
  if (!Array.isArray(raw)) return null;
  const seen = new Set();
  const list = [];
  for (const item of raw) {
    const id = String(item || '').trim().slice(0, 120);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    list.push(id);
    if (list.length >= 200) break;
  }
  return list;
}

function formatProfileRow(row) {
  const models = safeJsonParse(row.available_models_json, []);
  const balance = safeJsonParse(row.remote_balance_json, null);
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
    dailyRequestLimit: row.daily_request_limit ?? null,
    budgetNote: row.budget_note || null,
    expiresAt: row.expires_at || null,
    cooldownUntil: row.cooldown_until || null,
    availableModels: Array.isArray(models) ? models : [],
    modelsFetchedAt: row.models_fetched_at || null,
    remoteBalance: balance && typeof balance === 'object' ? balance : null,
    usage: {
      todayRequests: 0,
      todayPromptTokens: 0,
      todayCompletionTokens: 0,
      todayErrors: 0,
      totalRequests: Number(row.total_requests || 0),
      totalPromptTokens: Number(row.total_prompt_tokens || 0),
      totalCompletionTokens: Number(row.total_completion_tokens || 0),
    },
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

  let nextDailyLimit = existing.daily_request_limit ?? null;
  if (body?.dailyRequestLimit !== undefined) {
    const parsedLimit = parseDailyLimit(body.dailyRequestLimit);
    if (!parsedLimit.ok) return jsonResponse({ error: parsedLimit.error }, 400);
    nextDailyLimit = parsedLimit.value;
  }

  let nextExpiresAt = existing.expires_at ?? null;
  if (body?.expiresAt !== undefined) {
    const parsedExp = parseExpiresAt(body.expiresAt);
    if (!parsedExp.ok) return jsonResponse({ error: parsedExp.error }, 400);
    nextExpiresAt = parsedExp.value;
  }

  const nextBudgetNote =
    body?.budgetNote !== undefined
      ? String(body.budgetNote || '').trim().slice(0, 120) || null
      : existing.budget_note ?? null;

  const now = new Date().toISOString();
  let nextAvailableModelsJson = existing.available_models_json ?? null;
  let nextModelsFetchedAt = existing.models_fetched_at ?? null;
  if (body?.availableModels !== undefined) {
    const sanitized = sanitizeAvailableModels(body.availableModels);
    if (sanitized && sanitized.length > 0) {
      nextAvailableModelsJson = JSON.stringify(sanitized);
      nextModelsFetchedAt = now;
    }
  }

  if (!nextName) return jsonResponse({ error: 'Profile name cannot be empty.' }, 400);
  if (!AI_PROVIDER_TYPES.includes(nextProviderType)) {
    return jsonResponse({ error: 'Invalid providerType.' }, 400);
  }
  if (!AI_PROVIDER_ROLES.includes(nextRole)) {
    return jsonResponse({ error: 'Invalid role.' }, 400);
  }
  if (!nextDefaultModel) return jsonResponse({ error: 'Default model cannot be empty.' }, 400);

  let validatedBaseUrl = nextBaseUrl;
  if (nextProviderType === 'vertex_sa') {
    try {
      validatedBaseUrl = normalizeVertexSaBaseUrl(nextBaseUrl || AI_PROVIDER_PRESETS.vertex_sa.baseUrl);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  } else {
    try {
      resolveChatCompletionsUrl(nextProviderType, nextBaseUrl);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  let nextApiKeyEnc = existing.api_key_enc;
  let nextKeyHint = existing.key_hint;
  const rawNewKey = body?.apiKey !== undefined ? String(body.apiKey || '').trim() : '';
  if (rawNewKey) {
    if (!getEncryptionSecret(env)) {
      return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
    }
    if (nextProviderType === 'vertex_sa') {
      try {
        const parsedSa = parseVertexServiceAccountJson(rawNewKey);
        nextKeyHint = maskVertexServiceAccount(parsedSa);
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    } else {
      nextKeyHint = maskApiKey(rawNewKey);
    }
    nextApiKeyEnc = await encryptSecret(rawNewKey, env);
  }

  await env.DB.prepare(
    `UPDATE ai_provider_profiles
     SET name = ?, provider_type = ?, base_url = ?, api_key_enc = ?, key_hint = ?,
         default_model = ?, allow_model_override = ?, role = ?, enabled = ?,
         daily_request_limit = ?, budget_note = ?, expires_at = ?,
         available_models_json = ?, models_fetched_at = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      nextName,
      nextProviderType,
      validatedBaseUrl,
      nextApiKeyEnc,
      nextKeyHint,
      nextDefaultModel,
      nextAllowModelOverride,
      nextRole,
      nextEnabled,
      nextDailyLimit,
      nextBudgetNote,
      nextExpiresAt,
      nextAvailableModelsJson,
      nextModelsFetchedAt,
      now,
      id,
    )
    .run();

  const updated = await env.DB.prepare(
    `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override,
            role, enabled, daily_request_limit, budget_note, expires_at, cooldown_until,
            available_models_json, models_fetched_at, remote_balance_json,
            total_requests, total_prompt_tokens, total_completion_tokens,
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
