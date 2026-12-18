import { jsonResponse } from '../../../_lib/auth.js';
import { timingSafeEqualStr } from '../../../_lib/ai-crypto.js';
import { listAvailableModels } from '../../../_lib/ai-gateway.js';

export async function onRequestGet({ request, env }) {
  const expectedToken = String(env?.INTERNAL_AI_TOKEN || '').trim();
  if (!expectedToken) {
    return jsonResponse({ error: 'INTERNAL_AI_TOKEN is not configured.' }, 503);
  }

  const authHeader = String(request.headers.get('Authorization') || '').trim();
  const prefix = 'Bearer ';
  const providedToken = authHeader.startsWith(prefix) ? authHeader.slice(prefix.length).trim() : '';
  if (!providedToken || !timingSafeEqualStr(providedToken, expectedToken)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  const models = await listAvailableModels(env);
  return jsonResponse({
    object: 'list',
    data: models,
  });
}
