import { getCurrentUser, jsonResponse } from '../../_lib/auth.js';

export async function onRequestDelete({ params, request, env }) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not ready.' }, 503);
  }

  const currentUser = await getCurrentUser(request, env);
  if (!currentUser) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  const commentId = String(params?.id || '').trim();
  if (!commentId) {
    return jsonResponse({ error: 'Missing comment id.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT id, user_id, status FROM comments WHERE id = ? LIMIT 1',
  )
    .bind(commentId)
    .first();

  if (!existing || existing.status === 'deleted') {
    return jsonResponse({ error: 'Comment not found.' }, 404);
  }

  const canDelete = currentUser.isAdmin || (existing.user_id && existing.user_id === currentUser.id);
  if (!canDelete) {
    return jsonResponse({ error: 'Permission denied.' }, 403);
  }

  await env.DB.prepare("UPDATE comments SET status = 'deleted' WHERE id = ?")
    .bind(commentId)
    .run();

  return jsonResponse({ ok: true, id: commentId });
}
