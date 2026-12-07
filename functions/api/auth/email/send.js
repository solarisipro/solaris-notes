import {
  EMAIL_REGEX,
  getClientIpHash,
  jsonResponse,
  randomId,
  randomOtpCode,
  sha256Hex,
  verifyTurnstile,
} from '../../../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env?.DB || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Database or session secret is not ready.' }, 503);
  }
  if (!env?.RESEND_API_KEY) {
    return jsonResponse({ error: 'Email verification login is not configured yet.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const email = String(body?.email || '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(email) || email.length > 160) {
    return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
  }

  const turnstileOk = await verifyTurnstile(body?.turnstileToken, request, env);
  if (!turnstileOk) {
    return jsonResponse({ error: 'Security check failed. Please retry.' }, 400);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const ipHash = await getClientIpHash(request, env);

  const recentEmail = await env.DB.prepare(
    'SELECT created_at FROM email_otps WHERE email = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(email)
    .first();

  if (recentEmail && nowSec - Number(recentEmail.created_at) < 60) {
    const wait = 60 - (nowSec - Number(recentEmail.created_at));
    return jsonResponse({ error: `Please wait ${wait}s before requesting another code.` }, 429);
  }

  const hourAgo = nowSec - 3600;
  const emailHourly = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM email_otps WHERE email = ? AND created_at > ?',
  )
    .bind(email, hourAgo)
    .first();
  const ipHourly = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM email_otps WHERE ip_hash = ? AND created_at > ?',
  )
    .bind(ipHash, hourAgo)
    .first();

  if ((emailHourly?.cnt || 0) >= 5 || (ipHourly?.cnt || 0) >= 8) {
    return jsonResponse({ error: 'Too many code requests. Please try again later.' }, 429);
  }

  const code = randomOtpCode();
  const codeHash = await sha256Hex(`${env.SESSION_SECRET}:${email}:${code}`);
  const id = randomId('otp');
  const expiresAt = nowSec + 600; // 10 minutes

  await env.DB.prepare(
    'INSERT INTO email_otps (id, email, code_hash, ip_hash, attempts, expires_at, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
  )
    .bind(id, email, codeHash, ipHash, expiresAt, nowSec)
    .run();

  const fromAddr = env.RESEND_FROM || 'Solaris Notes <noreply@solaris-sub.xyz>';
  const resendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddr,
      to: [email],
      subject: `${code} is your Solaris Notes sign-in code`,
      text: [
        `Your Solaris Notes verification code is: ${code}`,
        '',
        'This code expires in 10 minutes. If you did not request this, you can safely ignore this email.',
        '',
        `您的 Solaris Notes 登录验证码为：${code}（10 分钟内有效，如非本人操作请忽略）。`,
      ].join('\n'),
    }),
  });

  if (!resendRes.ok) {
    await env.DB.prepare('DELETE FROM email_otps WHERE id = ?').bind(id).run();
    return jsonResponse({ error: 'Failed to send verification email. Please check mail service configuration.' }, 502);
  }

  return jsonResponse({ ok: true, expiresIn: 600 });
}
