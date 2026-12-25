import { jsonResponse, randomId } from '../../_lib/auth.js';
import { requireConsoleAuth } from '../../_lib/rbac.js';
import { encryptSecret, getEncryptionSecret, maskApiKey } from '../../_lib/ai-crypto.js';
import {
  AI_PROVIDER_PRESETS,
  AI_PROVIDER_ROLES,
  AI_PROVIDER_TYPES,
  getEnvFallbackSummary,
  normalizeVertexGatewayBaseUrl,
  readEnvFallbackConfig,
  resolveChatCompletionsUrl,
  todayUtc,
} from '../../_lib/ai-gateway.js';
import {
  maskVertexServiceAccount,
  normalizeVertexSaBaseUrl,
  parseVertexServiceAccountJson,
} from '../../_lib/vertex-sa-auth.js';
import { parseVertexApiKey } from '../../_lib/vertex-express.js';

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
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 1000000) {
    return { ok: false, error: 'dailyRequestLimit must be an integer between 1 and 1000000.' };
  }
  return { ok: true, value: num };
}

function parseExpiresAt(raw) {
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

function parseBudgetLimitUsd(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 1000000) {
    return { ok: false, error: 'budgetLimitUsd must be a number greater than 0 and at most 1000000.' };
  }
  return { ok: true, value: num };
}

function parsePricePerM(raw, fieldName) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 1000) {
    return { ok: false, error: `${fieldName} must be a number between 0 and 1000.` };
  }
  return { ok: true, value: num };
}

function formatProfileRow(row, todayUsage = null) {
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
    budgetLimitUsd: row.budget_limit_usd ?? null,
    inputPricePerM: row.input_price_per_m ?? null,
    outputPricePerM: row.output_price_per_m ?? null,
    estimatedSpendUsd: Number(row.estimated_spend_usd || 0),
    budgetStopReason: row.budget_stop_reason || null,
    gcpProjectId: row.gcp_project_id || null,
    gcpAutoDisableBilling: Boolean(row.gcp_auto_disable_billing),
    cooldownUntil: row.cooldown_until || null,
    availableModels: Array.isArray(models) ? models : [],
    modelsFetchedAt: row.models_fetched_at || null,
    remoteBalance: balance && typeof balance === 'object' ? balance : null,
    usage: {
      todayRequests: Number(todayUsage?.requests || 0),
      todayPromptTokens: Number(todayUsage?.prompt_tokens || 0),
      todayCompletionTokens: Number(todayUsage?.completion_tokens || 0),
      todayErrors: Number(todayUsage?.errors || 0),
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
  const auth = await requireConsoleAuth(request, env, 'ai_gateway');
  if (auth.errorResponse) return { error: auth.errorResponse };
  return { user: auth.user };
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
      `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override,
              role, enabled, daily_request_limit, budget_note, expires_at,
              budget_limit_usd, input_price_per_m, output_price_per_m,
              estimated_spend_usd, budget_stop_reason, gcp_project_id, gcp_auto_disable_billing,
              cooldown_until, available_models_json, models_fetched_at, remote_balance_json,
              total_requests, total_prompt_tokens, total_completion_tokens,
              last_status, last_error, last_latency_ms, last_checked_at, last_alerted_at,
              created_at, updated_at
       FROM ai_provider_profiles
       ORDER BY CASE role WHEN 'primary' THEN 0 WHEN 'fallback' THEN 1 ELSE 2 END, updated_at DESC`,
    ).all();
    rows = res?.results || [];
  } catch {
    try {
      const res = await env.DB.prepare(
        `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override,
                role, enabled, daily_request_limit, budget_note, expires_at, cooldown_until,
                available_models_json, models_fetched_at, remote_balance_json,
                total_requests, total_prompt_tokens, total_completion_tokens,
                last_status, last_error, last_latency_ms, last_checked_at, last_alerted_at,
                created_at, updated_at
         FROM ai_provider_profiles
         ORDER BY CASE role WHEN 'primary' THEN 0 WHEN 'fallback' THEN 1 ELSE 2 END, updated_at DESC`,
      ).all();
      rows = res?.results || [];
    } catch {
      return jsonResponse(
        { error: 'AI provider table is not ready. Run migrations 0004-0006 first.' },
        503,
      );
    }
  }

  const day = todayUtc();
  const usageById = new Map();
  const todaySummary = {
    day,
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    errors: 0,
  };

  try {
    const uRes = await env.DB.prepare(
      `SELECT provider_id, requests, prompt_tokens, completion_tokens, errors
       FROM ai_provider_usage_daily
       WHERE day = ?`,
    )
      .bind(day)
      .all();
    for (const u of uRes?.results || []) {
      usageById.set(u.provider_id, u);
      todaySummary.requests += Number(u.requests || 0);
      todaySummary.promptTokens += Number(u.prompt_tokens || 0);
      todaySummary.completionTokens += Number(u.completion_tokens || 0);
      todaySummary.errors += Number(u.errors || 0);
    }
  } catch {
    // Graceful fallback if ai_provider_usage_daily is not yet created
  }

  const allTimeSummary = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    errors: 0,
  };
  try {
    const allRes = await env.DB.prepare(
      `SELECT COALESCE(SUM(requests), 0) AS requests,
              COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
              COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
              COALESCE(SUM(errors), 0) AS errors
       FROM ai_provider_usage_daily`,
    ).first();
    if (allRes) {
      allTimeSummary.requests = Number(allRes.requests || 0);
      allTimeSummary.promptTokens = Number(allRes.prompt_tokens || 0);
      allTimeSummary.completionTokens = Number(allRes.completion_tokens || 0);
      allTimeSummary.errors = Number(allRes.errors || 0);
    }
  } catch {
    // Graceful fallback if ai_provider_usage_daily is not yet created
  }

  const envCfg = readEnvFallbackConfig(env);
  const envSummary = getEnvFallbackSummary(env);
  let alreadyImported = false;
  if (envCfg) {
    const targetHint = maskApiKey(envCfg.apiKey);
    const targetBase = normalizeVertexGatewayBaseUrl(envCfg.baseUrl);
    alreadyImported = rows.some(
      (r) =>
        r.provider_type === 'vertex_gateway' &&
        r.key_hint === targetHint &&
        normalizeVertexGatewayBaseUrl(r.base_url) === targetBase,
    );
  }
  const envTodayRaw = usageById.get('__env_fallback__') || null;
  const envFallback = {
    ...envSummary,
    alreadyImported,
    todayUsage: {
      requests: Number(envTodayRaw?.requests || 0),
      promptTokens: Number(envTodayRaw?.prompt_tokens || 0),
      completionTokens: Number(envTodayRaw?.completion_tokens || 0),
      errors: Number(envTodayRaw?.errors || 0),
    },
  };

  return jsonResponse({
    profiles: rows.map((row) => formatProfileRow(row, usageById.get(row.id) || null)),
    todaySummary,
    allTimeSummary,
    presets: AI_PROVIDER_PRESETS,
    envFallback,
    internalProxyConfigured: Boolean(String(env?.INTERNAL_AI_TOKEN || '').trim()),
    encryptionConfigured: Boolean(getEncryptionSecret(env)),
    gcpBudgetHookConfigured: Boolean(String(env?.GCP_BUDGET_HOOK_SECRET || '').trim()),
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

  const limitRes = parseDailyLimit(body?.dailyRequestLimit);
  if (!limitRes.ok) return jsonResponse({ error: limitRes.error }, 400);

  const expiresRes = parseExpiresAt(body?.expiresAt);
  if (!expiresRes.ok) return jsonResponse({ error: expiresRes.error }, 400);

  const rawBudgetNote = String(body?.budgetNote || '').trim().slice(0, 120);
  const budgetNote = rawBudgetNote || null;

  const budgetLimitRes = parseBudgetLimitUsd(body?.budgetLimitUsd);
  if (!budgetLimitRes.ok) return jsonResponse({ error: budgetLimitRes.error }, 400);
  const inputPriceRes = parsePricePerM(body?.inputPricePerM, 'inputPricePerM');
  if (!inputPriceRes.ok) return jsonResponse({ error: inputPriceRes.error }, 400);
  const outputPriceRes = parsePricePerM(body?.outputPricePerM, 'outputPricePerM');
  if (!outputPriceRes.ok) return jsonResponse({ error: outputPriceRes.error }, 400);

  let gcpProjectId = String(body?.gcpProjectId || '').trim().slice(0, 80) || null;
  const gcpAutoDisableBilling =
    providerType === 'vertex_sa' &&
    (body?.gcpAutoDisableBilling === true || body?.gcpAutoDisableBilling === 1)
      ? 1
      : 0;

  const modelsList = sanitizeAvailableModels(body?.availableModels);

  if (!name) return jsonResponse({ error: 'Profile name is required.' }, 400);
  if (!AI_PROVIDER_TYPES.includes(providerType)) {
    return jsonResponse({ error: 'Invalid providerType.' }, 400);
  }
  if (!apiKey) {
    return jsonResponse(
      { error: providerType === 'vertex_sa' ? 'Service Account JSON is required.' : 'API key is required.' },
      400,
    );
  }
  if (!defaultModel) return jsonResponse({ error: 'Default model is required.' }, 400);

  let normalizedBaseUrl = baseUrl;
  let keyHint;
  if (providerType === 'vertex_api_key') {
    try {
      normalizedBaseUrl = normalizeVertexSaBaseUrl(baseUrl || AI_PROVIDER_PRESETS.vertex_api_key.baseUrl);
      const parsedKey = parseVertexApiKey(apiKey);
      keyHint = maskApiKey(parsedKey);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  } else if (providerType === 'vertex_sa') {
    try {
      normalizedBaseUrl = normalizeVertexSaBaseUrl(baseUrl || AI_PROVIDER_PRESETS.vertex_sa.baseUrl);
      const parsedSa = parseVertexServiceAccountJson(apiKey);
      keyHint = maskVertexServiceAccount(parsedSa);
      if (!gcpProjectId && parsedSa.project_id) {
        gcpProjectId = String(parsedSa.project_id).trim().slice(0, 80);
      }
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  } else {
    try {
      resolveChatCompletionsUrl(providerType, baseUrl);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
    keyHint = maskApiKey(apiKey);
  }

  const apiKeyEnc = await encryptSecret(apiKey, env);
  const id = randomId('aip');
  const now = new Date().toISOString();
  const availableModelsJson = modelsList && modelsList.length > 0 ? JSON.stringify(modelsList) : null;
  const modelsFetchedAt = availableModelsJson ? now : null;

  try {
    await env.DB.prepare(
      `INSERT INTO ai_provider_profiles (
         id, name, provider_type, base_url, api_key_enc, key_hint, default_model,
         allow_model_override, role, enabled, daily_request_limit, budget_note, expires_at,
         budget_limit_usd, input_price_per_m, output_price_per_m,
         estimated_spend_usd, budget_stop_reason, gcp_project_id, gcp_auto_disable_billing,
         available_models_json, models_fetched_at, last_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, 'unknown', ?, ?)`,
    )
      .bind(
        id,
        name,
        providerType,
        normalizedBaseUrl,
        apiKeyEnc,
        keyHint,
        defaultModel,
        allowModelOverride,
        role,
        enabled,
        limitRes.value,
        budgetNote,
        expiresRes.value,
        budgetLimitRes.value,
        inputPriceRes.value,
        outputPriceRes.value,
        gcpProjectId,
        gcpAutoDisableBilling,
        availableModelsJson,
        modelsFetchedAt,
        now,
        now,
      )
      .run();
  } catch {
    await env.DB.prepare(
      `INSERT INTO ai_provider_profiles (
         id, name, provider_type, base_url, api_key_enc, key_hint, default_model,
         allow_model_override, role, enabled, daily_request_limit, budget_note, expires_at,
         available_models_json, models_fetched_at, last_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)`,
    )
      .bind(
        id,
        name,
        providerType,
        normalizedBaseUrl,
        apiKeyEnc,
        keyHint,
        defaultModel,
        allowModelOverride,
        role,
        enabled,
        limitRes.value,
        budgetNote,
        expiresRes.value,
        availableModelsJson,
        modelsFetchedAt,
        now,
        now,
      )
      .run();
  }

  let created;
  try {
    created = await env.DB.prepare(
      `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override,
              role, enabled, daily_request_limit, budget_note, expires_at,
              budget_limit_usd, input_price_per_m, output_price_per_m,
              estimated_spend_usd, budget_stop_reason, gcp_project_id, gcp_auto_disable_billing,
              cooldown_until, available_models_json, models_fetched_at, remote_balance_json,
              total_requests, total_prompt_tokens, total_completion_tokens,
              last_status, last_error, last_latency_ms, last_checked_at, last_alerted_at,
              created_at, updated_at
       FROM ai_provider_profiles WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first();
  } catch {
    created = await env.DB.prepare(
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
  }

  return jsonResponse({ profile: formatProfileRow(created, null) }, 201);
}
