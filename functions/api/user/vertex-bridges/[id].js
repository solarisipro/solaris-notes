import { getCurrentUser, jsonResponse } from '../../../_lib/auth.js';
import { formatBridgeRow, todayUtc } from '../../../_lib/vertex-bridge.js';

export async function onRequestPatch(context) {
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

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  let nextSharedToPool = Number(existing.shared_to_pool || 0);
  let clearCooldown = false;
  if (typeof body?.sharedToPool === 'boolean') {
    nextSharedToPool = body.sharedToPool ? 1 : 0;
    if (nextSharedToPool === 1) clearCooldown = true;
  }

  let nextDailyLimit = Number(existing.daily_limit || 300);
  if (body?.dailyLimit !== undefined) {
    const parsed = Number.parseInt(String(body.dailyLimit), 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10000) {
      return jsonResponse({ error: 'dailyLimit must be an integer between 1 and 10000.' }, 400);
    }
    nextDailyLimit = parsed;
  }

  let nextDefaultModel = String(existing.default_model || '').trim();
  if (body?.defaultModel !== undefined) {
    const trimmed = String(body.defaultModel || '').trim().slice(0, 120);
    if (!trimmed) {
      return jsonResponse({ error: 'defaultModel cannot be empty.' }, 400);
    }
    nextDefaultModel = trimmed;
  }

  const nowIso = new Date().toISOString();
  try {
    if (clearCooldown) {
      await env.DB.prepare(
        `UPDATE user_vertex_bridges
         SET shared_to_pool = ?, daily_limit = ?, default_model = ?, pool_cooldown_until = NULL, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
        .bind(nextSharedToPool, nextDailyLimit, nextDefaultModel, nowIso, id, user.id)
        .run();
    } else {
      await env.DB.prepare(
        `UPDATE user_vertex_bridges
         SET shared_to_pool = ?, daily_limit = ?, default_model = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
        .bind(nextSharedToPool, nextDailyLimit, nextDefaultModel, nowIso, id, user.id)
        .run();
    }
  } catch (err) {
    if (/no such column|shared_to_pool|pool_cooldown_until/i.test(String(err?.message || ''))) {
      return jsonResponse(
        { error: 'Shared team pool column is not ready. Apply migration 0013 first.' },
        503,
      );
    }
    throw err;
  }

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
  });
}

export async function onRequestDelete(context) {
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
    'SELECT id FROM user_vertex_bridges WHERE id = ? AND user_id = ? LIMIT 1',
  )
    .bind(id, user.id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Bridge not found.' }, 404);
  }

  await env.DB.prepare('DELETE FROM user_vertex_bridge_usage_daily WHERE bridge_id = ?')
    .bind(id)
    .run();
  await env.DB.prepare('DELETE FROM user_vertex_bridges WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run();

  return jsonResponse({ deleted: true, id });
}
