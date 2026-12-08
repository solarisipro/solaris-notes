import { jsonResponse, sha256Hex } from '../_lib/auth.js';

const SLUG_REGEX = /^[a-z0-9-]{2,80}$/;
const DEDUP_WINDOW_SEC = 60 * 60 * 6; // 6 hours

async function getVisitorHash(request, env) {
  const ip =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '0.0.0.0';
  const ua = String(request.headers.get('User-Agent') || '').slice(0, 120);
  const salt = env?.SESSION_SECRET || 'solaris-notes-views-salt';
  return sha256Hex(`${salt}:${ip}:${ua}`);
}

export async function onRequestGet({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ counts: {} });
  }
  const reqUrl = new URL(request.url);
  const slug = String(reqUrl.searchParams.get('slug') || '').trim();
  const counts = {};

  if (slug) {
    if (!SLUG_REGEX.test(slug)) {
      return jsonResponse({ error: 'Invalid note slug.' }, 400);
    }
    const row = await env.DB.prepare('SELECT note_slug, views FROM note_views WHERE note_slug = ? LIMIT 1')
      .bind(slug)
      .first();
    if (row) counts[row.note_slug] = Number(row.views || 0);
    return jsonResponse({ counts });
  }

  const { results } = await env.DB.prepare('SELECT note_slug, views FROM note_views').all();
  for (const row of results || []) {
    counts[row.note_slug] = Number(row.views || 0);
  }
  return jsonResponse({ counts });
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ slug: '', views: 0, counted: false });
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

  const visitorHash = await getVisitorHash(request, env);
  const nowSec = Math.floor(Date.now() / 1000);
  const nowIso = new Date().toISOString();

  const recent = await env.DB.prepare(
    'SELECT last_viewed_at FROM note_view_events WHERE note_slug = ? AND visitor_hash = ? LIMIT 1',
  )
    .bind(slug, visitorHash)
    .first();

  if (recent && nowSec - Number(recent.last_viewed_at || 0) < DEDUP_WINDOW_SEC) {
    const existing = await env.DB.prepare('SELECT views FROM note_views WHERE note_slug = ? LIMIT 1')
      .bind(slug)
      .first();
    return jsonResponse({
      slug,
      views: Number(existing?.views || 0),
      counted: false,
    });
  }

  await env.DB.prepare(
    `INSERT INTO note_view_events (note_slug, visitor_hash, last_viewed_at)
     VALUES (?, ?, ?)
     ON CONFLICT(note_slug, visitor_hash) DO UPDATE SET last_viewed_at = excluded.last_viewed_at`,
  )
    .bind(slug, visitorHash, nowSec)
    .run();

  await env.DB.prepare(
    `INSERT INTO note_views (note_slug, views, updated_at)
     VALUES (?, 1, ?)
     ON CONFLICT(note_slug) DO UPDATE SET views = note_views.views + 1, updated_at = excluded.updated_at`,
  )
    .bind(slug, nowIso)
    .run();

  const updated = await env.DB.prepare('SELECT views FROM note_views WHERE note_slug = ? LIMIT 1')
    .bind(slug)
    .first();

  return jsonResponse({
    slug,
    views: Number(updated?.views || 1),
    counted: true,
  });
}
