import { getCurrentUser, jsonResponse } from '../../../_lib/auth.js';
import { decryptSecret } from '../../../_lib/ai-crypto.js';
import {
  AI_PROVIDER_PRESETS,
  AI_PROVIDER_TYPES,
  fetchProviderModels,
  resolveModelsUrl,
} from '../../../_lib/ai-gateway.js';
import { normalizeVertexSaBaseUrl, parseVertexServiceAccountJson } from '../../../_lib/vertex-sa-auth.js';

async function requireAdmin(request, env) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return { error: jsonResponse({ error: 'Authentication required.' }, 401) };
  }
  if (!user.isAdmin) {
    return { error: jsonResponse({ error: 'Admin permission required.' }, 403) };
  }
  return { user };
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const profileId = String(body?.id || '').trim();
  let providerType = String(body?.providerType || '').trim();
  let baseUrl = String(body?.baseUrl || '').trim();
  let apiKey = String(body?.apiKey || '').trim();
  let savedRow = null;

  if (profileId) {
    if (!env?.DB) {
      return jsonResponse({ error: 'Database is not configured.' }, 503);
    }
    savedRow = await env.DB.prepare('SELECT * FROM ai_provider_profiles WHERE id = ? LIMIT 1')
      .bind(profileId)
      .first();
    if (!savedRow) {
      return jsonResponse({ error: 'Profile not found.' }, 404);
    }
    if (!providerType) providerType = savedRow.provider_type;
    if (!baseUrl) baseUrl = savedRow.base_url;
    if (!apiKey) {
      try {
        apiKey = await decryptSecret(savedRow.api_key_enc, env);
      } catch (err) {
        return jsonResponse({ error: `Failed to decrypt saved API key: ${err.message}` }, 500);
      }
    }
  }

  if (!AI_PROVIDER_TYPES.includes(providerType)) {
    return jsonResponse({ error: 'Invalid providerType.' }, 400);
  }
  if (!apiKey) {
    return jsonResponse(
      { error: providerType === 'vertex_sa' ? 'Service Account JSON is required.' : 'API key is required.' },
      400,
    );
  }
  if (providerType === 'vertex_sa') {
    try {
      baseUrl = normalizeVertexSaBaseUrl(baseUrl || AI_PROVIDER_PRESETS.vertex_sa.baseUrl);
      parseVertexServiceAccountJson(apiKey);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  } else {
    try {
      resolveModelsUrl(providerType, baseUrl);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  const result = await fetchProviderModels({
    providerType,
    baseUrl,
    apiKey,
  });

  if (result.ok && savedRow && env?.DB) {
    const fetchedAt = new Date().toISOString();
    try {
      await env.DB.prepare(
        `UPDATE ai_provider_profiles
         SET available_models_json = ?, models_fetched_at = ?
         WHERE id = ?`,
      )
        .bind(JSON.stringify(result.models), fetchedAt, savedRow.id)
        .run();
      result.fetchedAt = fetchedAt;
    } catch {
      // Non-fatal cache writeback
    }
  }

  return jsonResponse({ result }, 200);
}
