import { getCurrentUser, jsonResponse, randomId } from '../../../_lib/auth.js';
import { encryptSecret, getEncryptionSecret, maskApiKey } from '../../../_lib/ai-crypto.js';
import {
  normalizeVertexGatewayBaseUrl,
  readEnvFallbackConfig,
  todayUtc,
} from '../../../_lib/ai-gateway.js';

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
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

export async function onRequestPost({ request, env }) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }
  if (!user.isAdmin) {
    return jsonResponse({ error: 'Admin permission required.' }, 403);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  const envCfg = readEnvFallbackConfig(env);
  if (!envCfg) {
    return jsonResponse(
      { error: 'VERTEX_GATEWAY environment variables are not configured.' },
      400,
    );
  }

  const targetHint = maskApiKey(envCfg.apiKey);
  const targetBase = normalizeVertexGatewayBaseUrl(envCfg.baseUrl);

  const existingRes = await env.DB.prepare(
    `SELECT id, name, provider_type, base_url, key_hint, default_model, allow_model_override,
            role, enabled, daily_request_limit, budget_note, expires_at, cooldown_until,
            available_models_json, models_fetched_at, remote_balance_json,
            total_requests, total_prompt_tokens, total_completion_tokens,
            last_status, last_error, last_latency_ms, last_checked_at, last_alerted_at,
            created_at, updated_at
     FROM ai_provider_profiles
     WHERE provider_type = 'vertex_gateway'`,
  ).all();

  const matched = (existingRes?.results || []).find(
    (row) =>
      row.key_hint === targetHint &&
      normalizeVertexGatewayBaseUrl(row.base_url) === targetBase,
  );
  if (matched) {
    return jsonResponse(
      {
        imported: false,
        alreadyExists: true,
        profile: formatProfileRow(matched, null),
      },
      200,
    );
  }

  const id = randomId('aip');
  const now = new Date().toISOString();
  const apiKeyEnc = await encryptSecret(envCfg.apiKey, env);

  await env.DB.prepare(
    `INSERT INTO ai_provider_profiles (
       id, name, provider_type, base_url, api_key_enc, key_hint, default_model,
       allow_model_override, role, enabled, budget_note, last_status, created_at, updated_at
     ) VALUES (?, ?, 'vertex_gateway', ?, ?, ?, ?, 0, 'primary', 1, ?, 'unknown', ?, ?)`,
  )
    .bind(
      id,
      'GCP $300 主线（环境变量导入）',
      envCfg.baseUrl,
      apiKeyEnc,
      targetHint,
      envCfg.defaultModel,
      '由环境变量 VERTEX_GATEWAY 导入',
      now,
      now,
    )
    .run();

  const migratedUsage = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    errors: 0,
  };
  let todayMigratedRow = null;
  const day = todayUtc();

  try {
    const fallbackUsageRes = await env.DB.prepare(
      `SELECT day, requests, prompt_tokens, completion_tokens, errors, updated_at
       FROM ai_provider_usage_daily
       WHERE provider_id = '__env_fallback__'`,
    ).all();
    const fallbackRows = fallbackUsageRes?.results || [];

    for (const u of fallbackRows) {
      const reqs = Number(u.requests || 0);
      const pTok = Number(u.prompt_tokens || 0);
      const cTok = Number(u.completion_tokens || 0);
      const errs = Number(u.errors || 0);
      migratedUsage.requests += reqs;
      migratedUsage.promptTokens += pTok;
      migratedUsage.completionTokens += cTok;
      migratedUsage.errors += errs;

      await env.DB.prepare(
        `INSERT INTO ai_provider_usage_daily (
           provider_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider_id, day) DO UPDATE SET
           requests = requests + excluded.requests,
           prompt_tokens = prompt_tokens + excluded.prompt_tokens,
           completion_tokens = completion_tokens + excluded.completion_tokens,
           errors = errors + excluded.errors,
           updated_at = excluded.updated_at`,
      )
        .bind(id, u.day, reqs, pTok, cTok, errs, u.updated_at || now)
        .run();

      if (u.day === day) {
        todayMigratedRow = {
          requests: reqs,
          prompt_tokens: pTok,
          completion_tokens: cTok,
          errors: errs,
        };
      }
    }

    if (
      migratedUsage.requests > 0 ||
      migratedUsage.promptTokens > 0 ||
      migratedUsage.completionTokens > 0
    ) {
      await env.DB.prepare(
        `UPDATE ai_provider_profiles
         SET total_requests = COALESCE(total_requests, 0) + ?,
             total_prompt_tokens = COALESCE(total_prompt_tokens, 0) + ?,
             total_completion_tokens = COALESCE(total_completion_tokens, 0) + ?
         WHERE id = ?`,
      )
        .bind(
          migratedUsage.requests,
          migratedUsage.promptTokens,
          migratedUsage.completionTokens,
          id,
        )
        .run();
    }

    if (fallbackRows.length > 0) {
      await env.DB.prepare(
        "DELETE FROM ai_provider_usage_daily WHERE provider_id = '__env_fallback__'",
      ).run();
    }
  } catch {
    // Non-fatal if ai_provider_usage_daily is unavailable
  }

  const created = await env.DB.prepare(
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

  return jsonResponse(
    {
      imported: true,
      alreadyExists: false,
      profile: formatProfileRow(created, todayMigratedRow),
      migratedUsage,
    },
    201,
  );
}
