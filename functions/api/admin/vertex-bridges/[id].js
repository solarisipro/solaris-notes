import { getCurrentUser, jsonResponse } from '../../../_lib/auth.js';
import { formatBridgeRow, todayUtc } from '../../../_lib/vertex-bridge.js';

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }
  if (!user.isAdmin) {
    return jsonResponse({ error: 'Admin access required.' }, 403);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) {
    return jsonResponse({ error: 'Bridge ID is required.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT * FROM user_vertex_bridges WHERE id = ? LIMIT 1',
  )
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Bridge not found.' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  let nextEnabled = Number(existing.enabled);
  if (typeof body?.enabled === 'boolean') {
    nextEnabled = body.enabled ? 1 : 0;
  }

  let nextDisabledReason = existing.disabled_reason || null;
  if (body?.disabledReason !== undefined) {
    const trimmed = String(body.disabledReason || '').trim().slice(0, 200);
    nextDisabledReason = trimmed || null;
  } else if (nextEnabled === 1) {
    nextDisabledReason = null;
  }

  let nextDailyLimit = Number(existing.daily_limit || 300);
  if (body?.dailyLimit !== undefined) {
    const parsed = Number.parseInt(String(body.dailyLimit), 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10000) {
      return jsonResponse({ error: 'dailyLimit must be an integer between 1 and 10000.' }, 400);
    }
    nextDailyLimit = parsed;
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE user_vertex_bridges
     SET enabled = ?, disabled_reason = ?, daily_limit = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(nextEnabled, nextDisabledReason, nextDailyLimit, nowIso, id)
    .run();

  const updated = await env.DB.prepare(
    `SELECT b.*, u.email AS owner_email, u.name AS owner_name
     FROM user_vertex_bridges b
     LEFT JOIN users u ON u.id = b.user_id
     WHERE b.id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  const todayUsage = await env.DB.prepare(
    'SELECT requests, prompt_tokens, completion_tokens, errors FROM user_vertex_bridge_usage_daily WHERE bridge_id = ? AND day = ? LIMIT 1',
  )
    .bind(id, todayUtc())
    .first()
    .catch(() => null);

  return jsonResponse({
    bridge: formatBridgeRow(updated, todayUsage),
  });
}
