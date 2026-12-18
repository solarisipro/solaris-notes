import { jsonResponse } from '../../../../_lib/auth.js';
import { timingSafeEqualStr } from '../../../../_lib/ai-crypto.js';
import { callAiChatCompletions } from '../../../../_lib/ai-gateway.js';

export async function onRequestPost(context) {
  const { request, env } = context;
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

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  if (!Array.isArray(body?.messages) || body.messages.length === 0) {
    return jsonResponse({ error: 'messages array is required.' }, 400);
  }

  const result = await callAiChatCompletions({
    env,
    waitUntil: context.waitUntil?.bind(context),
    messages: body.messages,
    model: body.model,
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
    responseFormat: body.response_format,
    timeoutMs: 60000,
  });

  if (!result.ok) {
    return jsonResponse(
      { error: { message: result.error, code: result.code } },
      result.status || 502,
    );
  }

  return new Response(JSON.stringify(result.payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Solaris-Provider': String(result.providerType || ''),
      'X-Solaris-Provider-Id': String(result.providerId || ''),
      'X-Solaris-Failover': result.failoveredFrom ? 'true' : 'false',
    },
  });
}
