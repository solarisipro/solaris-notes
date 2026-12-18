import {
  authenticateTeamClientKey,
  isTeamClientKeyToken,
  listTeamKeyAvailableModels,
} from '../../_lib/ai-client-keys.js';
import { jsonResponse } from '../../_lib/auth.js';
import {
  authenticateBridgeRequest,
  buildOpenAiErrorResponse,
  extractBridgeApiKey,
  getBridgeCorsHeaders,
  listBridgeModels,
} from '../../_lib/vertex-bridge.js';

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: getBridgeCorsHeaders(),
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const token = extractBridgeApiKey(request);
  if (isTeamClientKeyToken(token)) {
    const auth = await authenticateTeamClientKey(request, env);
    if (!auth.ok) {
      return buildOpenAiErrorResponse(auth.error, auth.status, {
        type: auth.status === 401 ? 'authentication_error' : 'permission_error',
        code: auth.code || (auth.status === 401 ? 'invalid_api_key' : 'key_disabled'),
      });
    }

    const models = await listTeamKeyAvailableModels(env, auth.clientKey);
    return jsonResponse(
      {
        object: 'list',
        data: models,
      },
      200,
      {
        ...getBridgeCorsHeaders(),
        'X-Solaris-Key-Scope': 'team',
      },
    );
  }

  const auth = await authenticateBridgeRequest(request, env);
  if (!auth.ok) {
    return buildOpenAiErrorResponse(auth.error, auth.status, {
      type: auth.status === 401 ? 'authentication_error' : 'permission_error',
      code: auth.status === 401 ? 'invalid_api_key' : 'bridge_disabled',
    });
  }

  return jsonResponse(
    {
      object: 'list',
      data: listBridgeModels(auth.bridge),
    },
    200,
    {
      ...getBridgeCorsHeaders(),
      'X-Solaris-Bridge-Project': String(auth.bridge.project_id || ''),
    },
  );
}
