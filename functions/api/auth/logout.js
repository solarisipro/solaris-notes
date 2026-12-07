import { SESSION_COOKIE_NAME, clearCookie, jsonResponse } from '../../_lib/auth.js';

export async function onRequestPost({ request }) {
  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': clearCookie(SESSION_COOKIE_NAME, request) },
  );
}
