import { jsonResponse } from '../../../../_lib/auth.js';
import { timingSafeEqualStr } from '../../../../_lib/ai-crypto.js';
import {
  callAiChatCompletions,
  callAiChatCompletionsStream,
} from '../../../../_lib/ai-gateway.js';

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

  const commonParams = {
    env,
    waitUntil: context.waitUntil?.bind(context),
    messages: body.messages,
    model: body.model,
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
    maxCompletionTokens:
      typeof body.max_completion_tokens === 'number' ? body.max_completion_tokens : undefined,
    responseFormat: body.response_format,
    topP: typeof body.top_p === 'number' ? body.top_p : undefined,
    stop: body.stop,
    presencePenalty:
      typeof body.presence_penalty === 'number' ? body.presence_penalty : undefined,
    frequencyPenalty:
      typeof body.frequency_penalty === 'number' ? body.frequency_penalty : undefined,
    tools: Array.isArray(body.tools) ? body.tools : undefined,
    toolChoice: body.tool_choice,
    timeoutMs: 90000,
  };

  if (body.stream === true) {
    const result = await callAiChatCompletionsStream({
      ...commonParams,
      streamOptions: body.stream_options,
    });

    if (!result.ok) {
      return jsonResponse(
        { error: { message: result.error, code: result.code } },
        result.status || 502,
      );
    }

    const streamHeaders = {
      'Content-Type': result.contentType || 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Solaris-Provider': String(result.providerType || ''),
      'X-Solaris-Provider-Id': String(result.providerId || ''),
      'X-Solaris-Failover': result.failoveredFrom ? 'true' : 'false',
    };
    if (result.modelFallbackFrom) {
      streamHeaders['X-Solaris-Model-Fallback'] = `${result.modelFallbackFrom}->${result.modelUsed}`;
    }

    return new Response(result.stream, {
      status: 200,
      headers: streamHeaders,
    });
  }

  const result = await callAiChatCompletions(commonParams);

  if (!result.ok) {
    return jsonResponse(
      { error: { message: result.error, code: result.code } },
      result.status || 502,
    );
  }

  const jsonHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Solaris-Provider': String(result.providerType || ''),
    'X-Solaris-Provider-Id': String(result.providerId || ''),
    'X-Solaris-Failover': result.failoveredFrom ? 'true' : 'false',
  };
  if (result.modelFallbackFrom) {
    jsonHeaders['X-Solaris-Model-Fallback'] = `${result.modelFallbackFrom}->${result.modelUsed}`;
  }

  return new Response(JSON.stringify(result.payload), {
    status: 200,
    headers: jsonHeaders,
  });
}
