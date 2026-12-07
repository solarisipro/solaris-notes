import {
  getAdminEmail,
  getClientIpHash,
  getCurrentUser,
  jsonResponse,
  randomId,
  verifyTurnstile,
} from '../_lib/auth.js';

const SLUG_REGEX = /^[a-z0-9-]{2,80}$/;

function formatCommentRow(row, currentUser, adminEmail) {
  const authorEmail = String(row.author_email || '').toLowerCase();
  const isAdminAuthor = Boolean(authorEmail && authorEmail === adminEmail);
  const canDelete = Boolean(
    currentUser && (currentUser.isAdmin || (row.user_id && row.user_id === currentUser.id)),
  );
  return {
    id: row.id,
    noteSlug: row.note_slug,
    authorName: row.author_name,
    authorAvatar: row.author_avatar || null,
    isGuest: Boolean(row.is_guest),
    isAdminAuthor,
    canDelete,
    body: row.body,
    createdAt: row.created_at,
  };
}

export async function onRequestGet({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ comments: [] });
  }
  const reqUrl = new URL(request.url);
  const slug = String(reqUrl.searchParams.get('slug') || '').trim();
  if (!SLUG_REGEX.test(slug)) {
    return jsonResponse({ error: 'Invalid note slug.' }, 400);
  }

  const currentUser = await getCurrentUser(request, env);
  const adminEmail = getAdminEmail(env);

  const { results } = await env.DB.prepare(
    `SELECT c.id, c.note_slug, c.user_id, c.author_name, c.author_avatar, c.is_guest, c.body, c.created_at, u.email AS author_email
     FROM comments c
     LEFT JOIN users u ON c.user_id = u.id
     WHERE c.note_slug = ? AND c.status = 'visible'
     ORDER BY c.created_at DESC
     LIMIT 100`,
  )
    .bind(slug)
    .all();

  const comments = (results || []).map((row) => formatCommentRow(row, currentUser, adminEmail));
  return jsonResponse({ comments });
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not ready.' }, 503);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  // Honeypot trap for simple bots
  if (payload?.website) {
    return jsonResponse({ error: 'Spam rejected.' }, 400);
  }

  const slug = String(payload?.slug || '').trim();
  const body = String(payload?.body || '').trim();
  if (!SLUG_REGEX.test(slug)) {
    return jsonResponse({ error: 'Invalid note slug.' }, 400);
  }
  if (body.length < 2 || body.length > 2000) {
    return jsonResponse({ error: 'Comment must be between 2 and 2000 characters.' }, 400);
  }

  const currentUser = await getCurrentUser(request, env);
  let authorName = '';
  let authorAvatar = null;
  let userId = null;
  let isGuest = 0;

  if (currentUser) {
    authorName = currentUser.name;
    authorAvatar = currentUser.avatarUrl;
    userId = currentUser.id;
  } else {
    authorName = String(payload?.guestName || '').trim();
    if (authorName.length < 1 || authorName.length > 32) {
      return jsonResponse({ error: 'Guest nickname must be 1 to 32 characters.' }, 400);
    }
    const turnstileOk = await verifyTurnstile(payload?.turnstileToken, request, env);
    if (!turnstileOk) {
      return jsonResponse({ error: 'Security check failed. Please retry.' }, 400);
    }
    isGuest = 1;
  }

  const ipHash = await getClientIpHash(request, env);
  const cooldownSec = isGuest ? 20 : 10;
  const hourlyLimit = isGuest ? 10 : 30;
  const cooldownCutoff = new Date(Date.now() - cooldownSec * 1000).toISOString();
  const hourCutoff = new Date(Date.now() - 3600 * 1000).toISOString();

  const latestByIp = await env.DB.prepare(
    'SELECT created_at FROM comments WHERE ip_hash = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(ipHash)
    .first();

  if (latestByIp && latestByIp.created_at > cooldownCutoff) {
    return jsonResponse({ error: `Please wait ${cooldownSec}s between comments.` }, 429);
  }

  const hourlyByIp = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM comments WHERE ip_hash = ? AND created_at > ?',
  )
    .bind(ipHash, hourCutoff)
    .first();

  if ((hourlyByIp?.cnt || 0) >= hourlyLimit) {
    return jsonResponse({ error: 'Comment rate limit reached. Please try again later.' }, 429);
  }

  const id = randomId('cmt');
  const createdAt = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO comments (id, note_slug, user_id, author_name, author_avatar, is_guest, body, ip_hash, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'visible', ?)`,
  )
    .bind(id, slug, userId, authorName, authorAvatar, isGuest, body, ipHash, createdAt)
    .run();

  const adminEmail = getAdminEmail(env);
  const comment = formatCommentRow(
    {
      id,
      note_slug: slug,
      user_id: userId,
      author_name: authorName,
      author_avatar: authorAvatar,
      is_guest: isGuest,
      body,
      created_at: createdAt,
      author_email: currentUser?.email || '',
    },
    currentUser,
    adminEmail,
  );

  return jsonResponse({ comment }, 201);
}
