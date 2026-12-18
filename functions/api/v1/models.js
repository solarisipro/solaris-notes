import { jsonResponse } from '../../_lib/auth.js';
import {
  authenticateBridgeRequest,
  buildOpenAiErrorResponse,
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
