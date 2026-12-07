import {
  OAUTH_STATE_COOKIE_NAME,
  clearCookie,
  createSessionForUser,
  parseCookies,
  sanitizeReturnTo,
  upsertUser,
  verifyToken,
} from '../../../_lib/auth.js';

function redirectWithError(origin, returnTo, code) {
  const dest = new URL(sanitizeReturnTo(returnTo), origin);
  dest.searchParams.set('auth_error', code);
  return Response.redirect(dest.toString(), 302);
}

export async function onRequestGet({ request, env }) {
  const reqUrl = new URL(request.url);
  const code = reqUrl.searchParams.get('code');
  const stateParam = reqUrl.searchParams.get('state');
  const errorParam = reqUrl.searchParams.get('error');

  if (!env?.DB || !env?.SESSION_SECRET || !env?.GOOGLE_CLIENT_ID || !env?.GOOGLE_CLIENT_SECRET) {
    return redirectWithError(reqUrl.origin, '/', 'oauth_unconfigured');
  }

  const cookies = parseCookies(request);
  const statePayload = await verifyToken(cookies[OAUTH_STATE_COOKIE_NAME], env.SESSION_SECRET);
  const returnTo = sanitizeReturnTo(statePayload?.returnTo || '/');

  if (errorParam || !code || !stateParam || !statePayload || statePayload.nonce !== stateParam) {
    return redirectWithError(reqUrl.origin, returnTo, errorParam || 'invalid_state');
  }

  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    return redirectWithError(reqUrl.origin, returnTo, 'token_exchange_failed');
  }

  const tokenData = await tokenRes.json();
  if (!tokenData?.access_token) {
    return redirectWithError(reqUrl.origin, returnTo, 'missing_access_token');
  }

  const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userInfoRes.ok) {
    return redirectWithError(reqUrl.origin, returnTo, 'userinfo_failed');
  }

  const profile = await userInfoRes.json();
  if (!profile?.email || !profile?.email_verified) {
    return redirectWithError(reqUrl.origin, returnTo, 'email_not_verified');
  }

  const user = await upsertUser(env, {
    email: profile.email,
    name: profile.name || profile.given_name || profile.email.split('@')[0],
    avatarUrl: profile.picture || null,
    googleSub: profile.sub || null,
  });

  const sessionCookie = await createSessionForUser(user.id, request, env);
  const clearStateCookie = clearCookie(OAUTH_STATE_COOKIE_NAME, request);
  const dest = new URL(returnTo, reqUrl.origin);

  const headers = new Headers({
    Location: dest.toString(),
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', sessionCookie);
  headers.append('Set-Cookie', clearStateCookie);

  return new Response(null, { status: 302, headers });
}
