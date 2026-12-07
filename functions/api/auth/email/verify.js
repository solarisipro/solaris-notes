import {
  EMAIL_REGEX,
  createSessionForUser,
  jsonResponse,
  sha256Hex,
  upsertUser,
} from '../../../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Database or session secret is not ready.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const email = String(body?.email || '').trim().toLowerCase();
  const code = String(body?.code || '').trim();
  if (!EMAIL_REGEX.test(email) || !/^\d{6}$/.test(code)) {
    return jsonResponse({ error: 'Invalid email or 6-digit code.' }, 400);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const record = await env.DB.prepare(
    'SELECT id, code_hash, attempts, expires_at FROM email_otps WHERE email = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(email)
    .first();

  if (!record || Number(record.expires_at) < nowSec) {
    return jsonResponse({ error: 'Code expired or not found. Please request a new one.' }, 400);
  }

  if (Number(record.attempts) >= 5) {
    return jsonResponse({ error: 'Too many wrong attempts. Please request a new code.' }, 429);
  }

  const expectedHash = await sha256Hex(`${env.SESSION_SECRET}:${email}:${code}`);
  if (expectedHash !== record.code_hash) {
    await env.DB.prepare('UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?')
      .bind(record.id)
      .run();
    return jsonResponse({ error: 'Incorrect verification code.' }, 400);
  }

  await env.DB.prepare('DELETE FROM email_otps WHERE email = ?').bind(email).run();

  const user = await upsertUser(env, {
    email,
    name: email.split('@')[0],
  });
  const sessionCookie = await createSessionForUser(user.id, request, env);

  return jsonResponse({ user }, 200, { 'Set-Cookie': sessionCookie });
}
