import { jsonResponse } from '../../../_lib/auth.js';
import { requireConsoleAuth } from '../../../_lib/rbac.js';
import {
  formatClientKeyRow,
  normalizeExpiresAt,
  parseAllowedModelsInput,
  todayUtc,
} from '../../../_lib/ai-client-keys.js';

async function requireAdmin(request, env) {
  const auth = await requireConsoleAuth(request, env, 'client_keys');
  if (auth.errorResponse) return { error: auth.errorResponse };
  return { user: auth.user };
}

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) {
    return jsonResponse({ error: 'Client key id is required.' }, 400);
  }

  const existing = await env.DB.prepare('SELECT * FROM ai_client_keys WHERE id = ? LIMIT 1')
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Team client key not found.' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  let name = existing.name;
  if (body?.name !== undefined) {
    const trimmed = String(body.name ?? '').trim();
    if (!trimmed || trimmed.length > 80) {
      return jsonResponse({ error: 'name must be 1 to 80 characters.' }, 400);
    }
    name = trimmed;
  }

  let ownerEmail = existing.owner_email;
  if (body?.ownerEmail !== undefined) {
    const trimmed = String(body.ownerEmail ?? '').trim();
    if (trimmed.length > 120) {
      return jsonResponse({ error: 'ownerEmail must be at most 120 characters.' }, 400);
    }
    ownerEmail = trimmed || null;
  }

  let note = existing.note;
  if (body?.note !== undefined) {
    const trimmed = String(body.note ?? '').trim();
    if (trimmed.length > 300) {
      return jsonResponse({ error: 'note must be at most 300 characters.' }, 400);
    }
    note = trimmed || null;
  }

  let dailyLimit = Number(existing.daily_limit ?? 200);
  if (body?.dailyLimit !== undefined) {
    const num = Number(body.dailyLimit);
    if (!Number.isInteger(num) || num < 0 || num > 100000) {
      return jsonResponse({ error: 'dailyLimit must be an integer between 0 and 100000.' }, 400);
    }
    dailyLimit = num;
  }

  let allowModelOverride = Number(existing.allow_model_override || 0);
  if (body?.allowModelOverride !== undefined) {
    allowModelOverride =
      body.allowModelOverride === true || body.allowModelOverride === 1 ? 1 : 0;
  }

  let enabled = Number(existing.enabled);
  if (body?.enabled !== undefined) {
    enabled = body.enabled === false || body.enabled === 0 ? 0 : 1;
  }

  let disabledReason = existing.disabled_reason;
  if (body?.disabledReason !== undefined) {
    const trimmed = String(body.disabledReason ?? '').trim();
    if (trimmed.length > 200) {
      return jsonResponse({ error: 'disabledReason must be at most 200 characters.' }, 400);
    }
    disabledReason = trimmed || null;
  } else if (body?.enabled === true || body?.enabled === 1) {
    disabledReason = null;
  }

  let expiresAt = existing.expires_at;
  if (body?.expiresAt !== undefined) {
    try {
      expiresAt = normalizeExpiresAt(body.expiresAt);
    } catch (err) {
      return jsonResponse({ error: err.message || 'Invalid expiresAt.' }, 400);
    }
  }

  let allowedModelsJson = existing.allowed_models_json ?? null;
  let allowedModelsUpdateRequested = false;
  let parsedAllowedModels = [];
  if (body?.allowedModels !== undefined) {
    allowedModelsUpdateRequested = true;
    try {
      parsedAllowedModels = parseAllowedModelsInput(body.allowedModels);
    } catch (err) {
      return jsonResponse({ error: err.message || 'Invalid allowedModels.' }, 400);
    }
    allowedModelsJson = parsedAllowedModels.length > 0 ? JSON.stringify(parsedAllowedModels) : null;
  }

  const now = new Date().toISOString();
  let hasAllowedCol = true;
  try {
    await env.DB.prepare(
      `UPDATE ai_client_keys
       SET name = ?, owner_email = ?, note = ?, daily_limit = ?,
           allow_model_override = ?, allowed_models_json = ?, enabled = ?, disabled_reason = ?,
           expires_at = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        name,
        ownerEmail,
        note,
        dailyLimit,
        allowModelOverride,
        allowedModelsJson,
        enabled,
        disabledReason,
        expiresAt,
        now,
        id,
      )
      .run();
  } catch (err) {
    if (!/no such column|allowed_models_json/i.test(String(err?.message || ''))) {
      throw err;
    }
    if (allowedModelsUpdateRequested && parsedAllowedModels.length > 0) {
      return jsonResponse(
        { error: 'Per-key allowedModels column is not ready. Apply migration 0013 first.' },
        503,
      );
    }
    hasAllowedCol = false;
    await env.DB.prepare(
      `UPDATE ai_client_keys
       SET name = ?, owner_email = ?, note = ?, daily_limit = ?,
           allow_model_override = ?, enabled = ?, disabled_reason = ?,
           expires_at = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        name,
        ownerEmail,
        note,
        dailyLimit,
        allowModelOverride,
        enabled,
        disabledReason,
        expiresAt,
        now,
        id,
      )
      .run();
  }

  const updated = await env.DB.prepare(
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

  const todayUsage = await env.DB.prepare(
    `SELECT requests, prompt_tokens, completion_tokens, errors
     FROM ai_client_key_usage_daily
     WHERE key_id = ? AND day = ? LIMIT 1`,
  )
    .bind(id, todayUtc())
    .first();

  return jsonResponse({ key: formatClientKeyRow(updated, todayUsage || null) });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) {
    return jsonResponse({ error: 'Client key id is required.' }, 400);
  }

  const existing = await env.DB.prepare('SELECT id FROM ai_client_keys WHERE id = ? LIMIT 1')
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Team client key not found.' }, 404);
  }

  await env.DB.prepare('DELETE FROM ai_client_key_usage_daily WHERE key_id = ?')
    .bind(id)
    .run();
  await env.DB.prepare('DELETE FROM ai_client_keys WHERE id = ?').bind(id).run();

  return jsonResponse({ deleted: true, id });
}
