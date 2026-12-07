import { getCurrentUser, jsonResponse } from '../_lib/auth.js';

const SLUG_REGEX = /^[a-z0-9-]{2,80}$/;

export async function onRequestGet({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ slugs: [] });
  }
  const currentUser = await getCurrentUser(request, env);
  if (!currentUser) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  const { results } = await env.DB.prepare(
    'SELECT note_slug, created_at FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC',
  )
    .bind(currentUser.id)
    .all();

  const items = results || [];
  return jsonResponse({
    slugs: items.map((r) => r.note_slug),
    items: items.map((r) => ({ slug: r.note_slug, createdAt: r.created_at })),
  });
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not ready.' }, 503);
  }
  const currentUser = await getCurrentUser(request, env);
  if (!currentUser) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const slug = String(body?.slug || '').trim();
  if (!SLUG_REGEX.test(slug)) {
    return jsonResponse({ error: 'Invalid note slug.' }, 400);
  }

  const now = new Date().toISOString();
  await env.DB.prepare(
    'INSERT OR IGNORE INTO bookmarks (user_id, note_slug, created_at) VALUES (?, ?, ?)',
  )
    .bind(currentUser.id, slug, now)
    .run();

  return jsonResponse({ ok: true, slug, bookmarked: true });
}

export async function onRequestDelete({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not ready.' }, 503);
  }
  const currentUser = await getCurrentUser(request, env);
  if (!currentUser) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  const reqUrl = new URL(request.url);
  let slug = String(reqUrl.searchParams.get('slug') || '').trim();
  if (!slug) {
    try {
      const body = await request.json();
      slug = String(body?.slug || '').trim();
    } catch {
      slug = '';
    }
  }

  if (!SLUG_REGEX.test(slug)) {
    return jsonResponse({ error: 'Invalid note slug.' }, 400);
  }

  await env.DB.prepare('DELETE FROM bookmarks WHERE user_id = ? AND note_slug = ?')
    .bind(currentUser.id, slug)
    .run();

  return jsonResponse({ ok: true, slug, bookmarked: false });
}
