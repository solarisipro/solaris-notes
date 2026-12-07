import { getCurrentUser, jsonResponse } from '../../_lib/auth.js';

export async function onRequestDelete({ params, request, env }) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not ready.' }, 503);
  }
  const currentUser = await getCurrentUser(request, env);
  if (!currentUser) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  const recordId = String(params?.id || '').trim();
  if (!recordId) {
    return jsonResponse({ error: 'Missing record id.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT id, user_id FROM tool_records WHERE id = ? LIMIT 1',
  )
    .bind(recordId)
    .first();

  if (!existing) {
    return jsonResponse({ error: 'Record not found.' }, 404);
  }
  if (existing.user_id !== currentUser.id) {
    return jsonResponse({ error: 'Permission denied.' }, 403);
  }

  await env.DB.prepare('DELETE FROM tool_records WHERE id = ? AND user_id = ?')
    .bind(recordId, currentUser.id)
    .run();

  return jsonResponse({ ok: true, id: recordId });
}
