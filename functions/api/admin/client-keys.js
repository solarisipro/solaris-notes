import { jsonResponse, randomId } from '../../_lib/auth.js';
import { requireConsoleAuth } from '../../_lib/rbac.js';
import {
  DEFAULT_TEAM_KEY_DAILY_LIMIT,
  TEAM_CLIENT_BASE_URL,
  formatClientKeyRow,
  generateTeamClientApiKey,
  normalizeExpiresAt,
  parseAllowedModelsInput,
  todayUtc,
} from '../../_lib/ai-client-keys.js';

async function requireAdmin(request, env) {
  const auth = await requireConsoleAuth(request, env, 'client_keys');
  if (auth.errorResponse) return { error: auth.errorResponse };
  return { user: auth.user };
}

function parseDailyLimit(raw, defaultValue = DEFAULT_TEAM_KEY_DAILY_LIMIT) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: defaultValue };
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0 || num > 100000) {
    return { ok: false, error: 'dailyLimit must be an integer between 0 and 100000.' };
  }
  return { ok: true, value: num };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const day = todayUtc();
  let rows = [];
  try {
    const res = await env.DB.prepare(
      `SELECT k.id, k.name, k.owner_email, k.note, k.token_hint,
              k.daily_limit, k.allow_model_override, k.allowed_models_json, k.enabled, k.disabled_reason,
              k.expires_at, k.last_status, k.last_error, k.last_used_at,
              k.total_requests, k.total_prompt_tokens, k.total_completion_tokens,
              k.created_by, k.created_at, k.updated_at,
              COALESCE(u.requests, 0) AS today_requests,
              COALESCE(u.prompt_tokens, 0) AS today_prompt_tokens,
              COALESCE(u.completion_tokens, 0) AS today_completion_tokens,
              COALESCE(u.errors, 0) AS today_errors
       FROM ai_client_keys k
       LEFT JOIN ai_client_key_usage_daily u
         ON u.key_id = k.id AND u.day = ?
       ORDER BY k.created_at DESC`,
    )
      .bind(day)
      .all();
    rows = res?.results || [];
  } catch (err) {
    if (!/no such column|allowed_models_json/i.test(String(err?.message || ''))) {
      return jsonResponse(
        { error: 'Team client keys table is not ready. Run migration 0008 first.' },
        503,
      );
    }
    try {
      const res = await env.DB.prepare(
        `SELECT k.id, k.name, k.owner_email, k.note, k.token_hint,
                k.daily_limit, k.allow_model_override, k.enabled, k.disabled_reason,
                k.expires_at, k.last_status, k.last_error, k.last_used_at,
                k.total_requests, k.total_prompt_tokens, k.total_completion_tokens,
                k.created_by, k.created_at, k.updated_at,
                COALESCE(u.requests, 0) AS today_requests,
                COALESCE(u.prompt_tokens, 0) AS today_prompt_tokens,
                COALESCE(u.completion_tokens, 0) AS today_completion_tokens,
                COALESCE(u.errors, 0) AS today_errors
         FROM ai_client_keys k
         LEFT JOIN ai_client_key_usage_daily u
           ON u.key_id = k.id AND u.day = ?
         ORDER BY k.created_at DESC`,
      )
        .bind(day)
        .all();
      rows = res?.results || [];
    } catch {
      return jsonResponse(
        { error: 'Team client keys table is not ready. Run migration 0008 first.' },
        503,
      );
    }
  }

  const keys = rows.map((row) => formatClientKeyRow(row));
  const summary = {
    totalKeys: keys.length,
    activeKeys: 0,
    disabledKeys: 0,
    expiredKeys: 0,
    todayRequests: 0,
    todayTokens: 0,
  };

  for (const k of keys) {
    if (!k.enabled) {
      summary.disabledKeys += 1;
    } else if (k.isExpired) {
      summary.expiredKeys += 1;
    } else {
      summary.activeKeys += 1;
    }
    summary.todayRequests += Number(k.usage?.todayRequests || 0);
    summary.todayTokens +=
      Number(k.usage?.todayPromptTokens || 0) + Number(k.usage?.todayCompletionTokens || 0);
  }

  return jsonResponse({
    baseUrl: TEAM_CLIENT_BASE_URL,
    summary,
    keys,
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const name = String(body?.name ?? '').trim();
  if (!name || name.length > 80) {
    return jsonResponse({ error: 'name is required and must be 1 to 80 characters.' }, 400);
  }

  const rawEmail = String(body?.ownerEmail ?? '').trim();
  if (rawEmail.length > 120) {
    return jsonResponse({ error: 'ownerEmail must be at most 120 characters.' }, 400);
  }
  const ownerEmail = rawEmail || null;

  const rawNote = String(body?.note ?? '').trim();
  if (rawNote.length > 300) {
    return jsonResponse({ error: 'note must be at most 300 characters.' }, 400);
  }
  const note = rawNote || null;

  const limitRes = parseDailyLimit(body?.dailyLimit, DEFAULT_TEAM_KEY_DAILY_LIMIT);
  if (!limitRes.ok) {
    return jsonResponse({ error: limitRes.error }, 400);
  }

  let expiresAt = null;
  try {
    expiresAt = normalizeExpiresAt(body?.expiresAt);
  } catch (err) {
    return jsonResponse({ error: err.message || 'Invalid expiresAt.' }, 400);
  }

  let allowedModels = [];
  try {
    allowedModels = parseAllowedModelsInput(body?.allowedModels);
  } catch (err) {
    return jsonResponse({ error: err.message || 'Invalid allowedModels.' }, 400);
  }
  const allowedModelsJson = allowedModels.length > 0 ? JSON.stringify(allowedModels) : null;

  const allowModelOverride =
    body?.allowModelOverride === true || body?.allowModelOverride === 1 ? 1 : 0;

  const { apiKey, tokenHash, tokenHint } = await generateTeamClientApiKey();
  const id = randomId('ack');
  const now = new Date().toISOString();
  const createdBy = String(auth.user.email || auth.user.id || '').trim() || null;

  let hasAllowedCol = true;
  try {
    await env.DB.prepare(
      `INSERT INTO ai_client_keys (
         id, name, owner_email, note, token_hash, token_hint,
         daily_limit, allow_model_override, allowed_models_json, enabled, disabled_reason, expires_at,
         last_status, last_error, last_used_at,
         total_requests, total_prompt_tokens, total_completion_tokens,
         created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, 'unknown', NULL, NULL, 0, 0, 0, ?, ?, ?)`,
    )
      .bind(
        id,
        name,
        ownerEmail,
        note,
        tokenHash,
        tokenHint,
        limitRes.value,
        allowModelOverride,
        allowedModelsJson,
        expiresAt,
        createdBy,
        now,
        now,
      )
      .run();
  } catch (err) {
    if (!/no such column|allowed_models_json/i.test(String(err?.message || ''))) {
      return jsonResponse(
        { error: 'Failed to save team client key. Ensure migration 0008 has been applied.' },
        503,
      );
    }
    if (allowedModels.length > 0) {
      return jsonResponse(
        { error: 'Per-key allowedModels column is not ready. Apply migration 0013 first.' },
        503,
      );
    }
    hasAllowedCol = false;
    try {
      await env.DB.prepare(
        `INSERT INTO ai_client_keys (
           id, name, owner_email, note, token_hash, token_hint,
           daily_limit, allow_model_override, enabled, disabled_reason, expires_at,
           last_status, last_error, last_used_at,
           total_requests, total_prompt_tokens, total_completion_tokens,
           created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, 'unknown', NULL, NULL, 0, 0, 0, ?, ?, ?)`,
      )
        .bind(
          id,
          name,
          ownerEmail,
          note,
          tokenHash,
          tokenHint,
          limitRes.value,
          allowModelOverride,
          expiresAt,
          createdBy,
          now,
          now,
        )
        .run();
    } catch {
      return jsonResponse(
        { error: 'Failed to save team client key. Ensure migration 0008 has been applied.' },
        503,
      );
    }
  }

  const created = await env.DB.prepare(
    hasAllowedCol
      ? `SELECT id, name, owner_email, note, token_hint,
                daily_limit, allow_model_override, allowed_models_json, enabled, disabled_reason,
                expires_at, last_status, last_error, last_used_at,
                total_requests, total_prompt_tokens, total_completion_tokens,
                created_by, created_at, updated_at
         FROM ai_client_keys WHERE id = ? LIMIT 1`
      : `SELECT id, name, owner_email, note, token_hint,
                daily_limit, allow_model_override, enabled, disabled_reason,
                expires_at, last_status, last_error, last_used_at,
                total_requests, total_prompt_tokens, total_completion_tokens,
                created_by, created_at, updated_at
         FROM ai_client_keys WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse(
    {
      key: formatClientKeyRow(created, null),
      apiKey,
      baseUrl: TEAM_CLIENT_BASE_URL,
    },
    201,
  );
}
