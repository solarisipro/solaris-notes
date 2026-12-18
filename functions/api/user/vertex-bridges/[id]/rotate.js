import { getCurrentUser, jsonResponse } from '../../../../_lib/auth.js';
import {
  BRIDGE_PUBLIC_BASE_URL,
  formatBridgeRow,
  generateBridgeApiKey,
  todayUtc,
} from '../../../../_lib/vertex-bridge.js';

export async function onRequestPost(context) {
  const { request, env, params } = context;
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) {
    return jsonResponse({ error: 'Bridge ID is required.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT * FROM user_vertex_bridges WHERE id = ? AND user_id = ? LIMIT 1',
  )
    .bind(id, user.id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Bridge not found.' }, 404);
  }

  const { apiKey, tokenHash, tokenHint } = await generateBridgeApiKey();
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE user_vertex_bridges
     SET token_hash = ?, token_hint = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  )
    .bind(tokenHash, tokenHint, nowIso, id, user.id)
    .run();

  const updated = await env.DB.prepare(
    'SELECT * FROM user_vertex_bridges WHERE id = ? AND user_id = ? LIMIT 1',
  )
    .bind(id, user.id)
    .first();

  const todayUsage = await env.DB.prepare(
    'SELECT requests, prompt_tokens, completion_tokens, errors FROM user_vertex_bridge_usage_daily WHERE bridge_id = ? AND day = ? LIMIT 1',
  )
    .bind(id, todayUtc())
    .first()
    .catch(() => null);

  return jsonResponse({
    bridge: formatBridgeRow(updated, todayUsage),
    apiKey,
    baseUrl: BRIDGE_PUBLIC_BASE_URL,
  });
}
