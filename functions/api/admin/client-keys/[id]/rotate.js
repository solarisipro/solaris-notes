import { getCurrentUser, jsonResponse } from '../../../../_lib/auth.js';
import {
  TEAM_CLIENT_BASE_URL,
  formatClientKeyRow,
  generateTeamClientApiKey,
  todayUtc,
} from '../../../../_lib/ai-client-keys.js';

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

export async function onRequestPost({ request, env, params }) {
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

  const { apiKey, tokenHash, tokenHint } = await generateTeamClientApiKey();
  const now = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE ai_client_keys
     SET token_hash = ?, token_hint = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(tokenHash, tokenHint, now, id)
    .run();

  const updated = await env.DB.prepare(
    `SELECT id, name, owner_email, note, token_hint,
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

  return jsonResponse({
    key: formatClientKeyRow(updated, todayUsage || null),
    apiKey,
    baseUrl: TEAM_CLIENT_BASE_URL,
  });
}
