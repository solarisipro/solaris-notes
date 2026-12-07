import {
  OAUTH_STATE_COOKIE_NAME,
  buildCookie,
  jsonResponse,
  randomId,
  sanitizeReturnTo,
  signToken,
} from '../../../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  if (!env?.GOOGLE_CLIENT_ID || !env?.GOOGLE_CLIENT_SECRET || !env?.SESSION_SECRET) {
    return jsonResponse({ error: 'Google login is not configured yet.' }, 503);
  }

  const reqUrl = new URL(request.url);
  const returnTo = sanitizeReturnTo(reqUrl.searchParams.get('returnTo'));
  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;
  const nonce = randomId('st');
  const stateToken = await signToken(
    { nonce, returnTo, exp: Date.now() + 10 * 60 * 1000 },
    env.SESSION_SECRET,
  );

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', nonce);
  authUrl.searchParams.set('prompt', 'select_account');

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': buildCookie(OAUTH_STATE_COOKIE_NAME, stateToken, 600, request),
      'Cache-Control': 'no-store',
    },
  });
}
