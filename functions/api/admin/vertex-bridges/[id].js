import { jsonResponse } from '../../../_lib/auth.js';
import { requireConsoleAuth } from '../../../_lib/rbac.js';
import { formatBridgeRow, todayUtc } from '../../../_lib/vertex-bridge.js';

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const auth = await requireConsoleAuth(request, env, 'vertex_bridges');
  if (auth.errorResponse) return auth.errorResponse;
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

  let nextSharedToPool = Number(existing.shared_to_pool || 0);
  const hasSharedUpdate = typeof body?.sharedToPool === 'boolean';
  if (hasSharedUpdate) {
    nextSharedToPool = body.sharedToPool ? 1 : 0;
  }

  const nowIso = new Date().toISOString();
  if (hasSharedUpdate) {
    try {
      await env.DB.prepare(
        `UPDATE user_vertex_bridges
         SET enabled = ?, shared_to_pool = ?, disabled_reason = ?, daily_limit = ?,
             pool_cooldown_until = CASE WHEN ? = 1 THEN NULL ELSE pool_cooldown_until END,
             updated_at = ?
         WHERE id = ?`,
      )
        .bind(nextEnabled, nextSharedToPool, nextDisabledReason, nextDailyLimit, nextSharedToPool, nowIso, id)
        .run();
    } catch (err) {
      if (/no such column|shared_to_pool|pool_cooldown_until/i.test(String(err?.message || ''))) {
        return jsonResponse(
          { error: 'Shared team pool column is not ready. Apply migration 0013 first.' },
          503,
        );
      }
      throw err;
    }
  } else {
    await env.DB.prepare(
      `UPDATE user_vertex_bridges
       SET enabled = ?, disabled_reason = ?, daily_limit = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(nextEnabled, nextDisabledReason, nextDailyLimit, nowIso, id)
      .run();
  }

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
