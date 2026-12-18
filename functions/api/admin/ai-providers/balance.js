import { getCurrentUser, jsonResponse } from '../../../_lib/auth.js';
import { decryptSecret } from '../../../_lib/ai-crypto.js';
import { fetchProviderRemoteBalance } from '../../../_lib/ai-gateway.js';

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
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const profileId = String(body?.id || '').trim();
  if (!profileId) {
    return jsonResponse({ error: 'Profile ID is required.' }, 400);
  }

  const savedRow = await env.DB.prepare('SELECT * FROM ai_provider_profiles WHERE id = ? LIMIT 1')
    .bind(profileId)
    .first();
  if (!savedRow) {
    return jsonResponse({ error: 'Profile not found.' }, 404);
  }

  let apiKey;
  try {
    apiKey = await decryptSecret(savedRow.api_key_enc, env);
  } catch (err) {
    return jsonResponse({ error: `Failed to decrypt saved API key: ${err.message}` }, 500);
  }

  const result = await fetchProviderRemoteBalance({
    providerType: savedRow.provider_type,
    baseUrl: savedRow.base_url,
    apiKey,
  });

  if (result.ok && result.supported) {
    try {
      await env.DB.prepare(
        'UPDATE ai_provider_profiles SET remote_balance_json = ? WHERE id = ?',
      )
        .bind(
          JSON.stringify({
            display: result.display,
            rawSummary: result.rawSummary,
            checkedAt: result.checkedAt,
          }),
          savedRow.id,
        )
        .run();
    } catch {
      // Non-fatal cache writeback
    }
  }

  return jsonResponse({ result }, 200);
}
