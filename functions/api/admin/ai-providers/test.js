import { jsonResponse } from '../../../_lib/auth.js';
import { requireConsoleAuth } from '../../../_lib/rbac.js';
import { decryptSecret } from '../../../_lib/ai-crypto.js';
import { AI_PROVIDER_PRESETS, AI_PROVIDER_TYPES, testProviderConnection } from '../../../_lib/ai-gateway.js';
import { normalizeVertexSaBaseUrl, parseVertexServiceAccountJson } from '../../../_lib/vertex-sa-auth.js';
import { parseVertexApiKey } from '../../../_lib/vertex-express.js';

export async function onRequestPost({ request, env }) {
  const auth = await requireConsoleAuth(request, env, 'ai_gateway');
  if (auth.errorResponse) return auth.errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const id = String(body?.id || '').trim();
  const hasInlineFields = Boolean(body?.providerType || body?.baseUrl || body?.defaultModel);

  let storedRow = null;
  if (id && env?.DB) {
    storedRow = await env.DB.prepare(
      'SELECT * FROM ai_provider_profiles WHERE id = ? LIMIT 1',
    )
      .bind(id)
      .first();
    if (!storedRow && !hasInlineFields) {
      return jsonResponse({ error: 'Profile not found.' }, 404);
    }
  }

  const providerType = String(body?.providerType || storedRow?.provider_type || '').trim();
  let baseUrl = String(body?.baseUrl || storedRow?.base_url || '').trim();
  const model = String(body?.defaultModel || storedRow?.default_model || '').trim();
  let apiKey = String(body?.apiKey || '').trim();

  if (!AI_PROVIDER_TYPES.includes(providerType)) {
    return jsonResponse({ error: 'Invalid providerType.' }, 400);
  }
  if (!baseUrl && (providerType === 'vertex_sa' || providerType === 'vertex_api_key')) {
    baseUrl = AI_PROVIDER_PRESETS[providerType].baseUrl;
  }
  if (!baseUrl) {
    return jsonResponse({ error: 'Base URL is required.' }, 400);
  }

  if (!apiKey) {
    if (!storedRow?.api_key_enc) {
      return jsonResponse(
        { error: providerType === 'vertex_sa' ? 'Service Account JSON is required.' : 'API key is required.' },
        400,
      );
    }
    try {
      apiKey = await decryptSecret(storedRow.api_key_enc, env);
    } catch {
      return jsonResponse({ error: 'Failed to decrypt stored API key.' }, 500);
    }
  }

  if (providerType === 'vertex_api_key') {
    try {
      baseUrl = normalizeVertexSaBaseUrl(baseUrl);
      parseVertexApiKey(apiKey);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  } else if (providerType === 'vertex_sa') {
    try {
      baseUrl = normalizeVertexSaBaseUrl(baseUrl);
      parseVertexServiceAccountJson(apiKey);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  let result;
  try {
    result = await testProviderConnection({ providerType, baseUrl, apiKey, model });
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Invalid provider configuration.' }, 400);
  }

  // Persist health check result when testing a saved profile directly; clear cooldown on success
  if (storedRow && !hasInlineFields && env?.DB) {
    const checkedAt = new Date().toISOString();
    if (result.ok) {
      await env.DB.prepare(
        `UPDATE ai_provider_profiles
         SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?, cooldown_until = NULL
         WHERE id = ?`,
      )
        .bind('ok', null, result.latencyMs, checkedAt, storedRow.id)
        .run()
        .catch(() => {});
    } else {
      await env.DB.prepare(
        `UPDATE ai_provider_profiles
         SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?
         WHERE id = ?`,
      )
        .bind('error', result.error, result.latencyMs, checkedAt, storedRow.id)
        .run()
        .catch(() => {});
    }
  }

  return jsonResponse({ result });
}
