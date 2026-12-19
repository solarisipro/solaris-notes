import {
  SESSION_COOKIE_NAME,
  clearCookie,
  getCurrentSession,
  getProviders,
  jsonResponse,
} from '../../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  const { user, expiresAt, hasInvalidCookie } = await getCurrentSession(request, env);
  const extraHeaders = hasInvalidCookie
    ? { 'Set-Cookie': clearCookie(SESSION_COOKIE_NAME, request) }
    : {};
  return jsonResponse(
    {
      user,
      sessionExpiresAt: expiresAt,
      providers: getProviders(env),
    },
    200,
    extraHeaders,
  );
}
