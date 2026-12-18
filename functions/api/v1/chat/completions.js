import {
  authenticateBridgeRequest,
  buildOpenAiErrorResponse,
  forwardBridgeChatCompletion,
  getBridgeCorsHeaders,
  reserveBridgeDailyQuota,
} from '../../../_lib/vertex-bridge.js';

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: getBridgeCorsHeaders(),
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const auth = await authenticateBridgeRequest(request, env);
  if (!auth.ok) {
    return buildOpenAiErrorResponse(auth.error, auth.status, {
      type: auth.status === 401 ? 'authentication_error' : 'permission_error',
      code: auth.status === 401 ? 'invalid_api_key' : 'bridge_disabled',
    });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return buildOpenAiErrorResponse('Invalid JSON request body.', 400, {
      type: 'invalid_request_error',
      code: 'invalid_json',
    });
  }

  if (!Array.isArray(body?.messages) || body.messages.length === 0) {
    return buildOpenAiErrorResponse('messages array is required.', 400, {
      type: 'invalid_request_error',
      code: 'missing_messages',
    });
  }

  const quota = await reserveBridgeDailyQuota(env, auth.bridge.id, auth.bridge.daily_limit);
  if (!quota.allowed) {
    return buildOpenAiErrorResponse(
      `Daily request limit (${auth.bridge.daily_limit}) reached for this Vertex Bridge key. Quota resets at 00:00 UTC.`,
      429,
      {
        type: 'rate_limit_error',
        code: 'daily_limit_exceeded',
      },
    );
  }

  const result = await forwardBridgeChatCompletion({
    env,
    waitUntil: context.waitUntil?.bind(context),
    bridge: auth.bridge,
    body,
  });

  if (!result.ok) {
    return buildOpenAiErrorResponse(result.error, result.status || 502, {
      type: 'upstream_error',
      code: result.code || 'upstream_error',
    });
  }

  const baseHeaders = {
    ...getBridgeCorsHeaders(),
    'X-Solaris-Bridge-Project': String(result.projectId || ''),
  };

  if (body.stream === true) {
    return new Response(result.stream, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Type': result.contentType || 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  }

  return new Response(JSON.stringify(result.payload), {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
