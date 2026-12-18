import { getCurrentUser, jsonResponse } from '../../../_lib/auth.js';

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
