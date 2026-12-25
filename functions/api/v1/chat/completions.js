import {
  authenticateTeamClientKey,
  isTeamClientKeyToken,
  normalizeModelId,
  parseAllowedModelsJson,
  recordTeamKeyCompletionUsage,
  reserveTeamKeyDailyQuota,
  wrapTeamKeyStreamWithUsageAccounting,
} from '../../../_lib/ai-client-keys.js';
import {
  callAiChatCompletions,
  callAiChatCompletionsStream,
} from '../../../_lib/ai-gateway.js';
import {
  authenticateBridgeRequest,
  buildOpenAiErrorResponse,
  extractBridgeApiKey,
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

async function handleTeamClientCompletion(context) {
  const { request, env } = context;
  const waitUntil = context.waitUntil?.bind(context);

  const auth = await authenticateTeamClientKey(request, env);
  if (!auth.ok) {
    return buildOpenAiErrorResponse(auth.error, auth.status, {
      type: auth.status === 401 ? 'authentication_error' : 'permission_error',
      code: auth.code || (auth.status === 401 ? 'invalid_api_key' : 'key_disabled'),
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

  const allowedModels = parseAllowedModelsJson(auth.clientKey.allowed_models_json);
  let effectiveAllowOverride = Number(auth.clientKey.allow_model_override || 0) === 1;
  let forwardModel = effectiveAllowOverride ? body.model : undefined;

  if (allowedModels.length > 0) {
    const rawRequested = String(body?.model || '').trim();
    const isVirtualDefault =
      !rawRequested || ['auto', 'default', 'solaris-default'].includes(rawRequested.toLowerCase());
    if (isVirtualDefault) {
      forwardModel = allowedModels[0];
    } else {
      const normalizedReq = normalizeModelId(rawRequested).toLowerCase();
      const matched = allowedModels.find(
        (m) => normalizeModelId(m).toLowerCase() === normalizedReq,
      );
      if (!matched) {
        return buildOpenAiErrorResponse(
          `Model "${rawRequested}" is not allowed for this team access key. Allowed models: ${allowedModels.join(', ')}.`,
          403,
          {
            type: 'permission_error',
            code: 'model_not_allowed',
          },
        );
      }
      forwardModel = matched;
    }
    effectiveAllowOverride = true;
  }

  const quota = await reserveTeamKeyDailyQuota(env, auth.clientKey.id, auth.clientKey.daily_limit);
  if (!quota.allowed) {
    return buildOpenAiErrorResponse(
      `Daily request limit (${auth.clientKey.daily_limit}) reached for this team access key. Quota resets at 00:00 UTC.`,
      429,
      {
        type: 'rate_limit_error',
        code: 'daily_limit_exceeded',
      },
    );
  }

  const commonParams = {
    env,
    waitUntil,
    messages: body.messages,
    model: forwardModel,
    callerAllowOverride: effectiveAllowOverride,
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
      streamOptions:
        body.stream_options && typeof body.stream_options === 'object'
          ? body.stream_options
          : undefined,
    });

    if (!result.ok) {
      await recordTeamKeyCompletionUsage(env, auth.clientKey.id, {
        ok: false,
        error: result.error,
      });
      return buildOpenAiErrorResponse(result.error, result.status || 502, {
        type: 'upstream_error',
        code: result.code || 'upstream_error',
      });
    }

    const wrappedStream = wrapTeamKeyStreamWithUsageAccounting(result.stream, {
      env,
      waitUntil,
      keyId: auth.clientKey.id,
    });

    const streamHeaders = {
      ...getBridgeCorsHeaders(),
      'Content-Type': result.contentType || 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Solaris-Key-Scope': 'team',
      'X-Solaris-Provider': String(result.providerType || ''),
      'X-Solaris-Provider-Id': String(result.providerId || ''),
      'X-Solaris-Failover': result.failoveredFrom ? 'true' : 'false',
    };
    if (result.modelFallbackFrom) {
      streamHeaders['X-Solaris-Model-Fallback'] = `${result.modelFallbackFrom}->${result.modelUsed}`;
    }

    return new Response(wrappedStream, {
      status: 200,
      headers: streamHeaders,
    });
  }

  const result = await callAiChatCompletions(commonParams);
  if (!result.ok) {
    await recordTeamKeyCompletionUsage(env, auth.clientKey.id, {
      ok: false,
      error: result.error,
    });
    return buildOpenAiErrorResponse(result.error, result.status || 502, {
      type: 'upstream_error',
      code: result.code || 'upstream_error',
    });
  }

  const usage = result.payload?.usage || {};
  const recordPromise = recordTeamKeyCompletionUsage(env, auth.clientKey.id, {
    ok: true,
    promptTokens: usage.prompt_tokens || 0,
    completionTokens: usage.completion_tokens || 0,
  });
  if (typeof waitUntil === 'function') {
    waitUntil(recordPromise.catch(() => {}));
  } else {
    await recordPromise;
  }

  const jsonHeaders = {
    ...getBridgeCorsHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Solaris-Key-Scope': 'team',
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

export async function onRequestPost(context) {
  const { request, env } = context;

  const token = extractBridgeApiKey(request);
  if (isTeamClientKeyToken(token)) {
    return handleTeamClientCompletion(context);
  }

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
        'X-Accel-Buffering': 'no',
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
