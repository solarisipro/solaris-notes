import { getCurrentUser, jsonResponse } from '../../../../_lib/auth.js';
import { decryptSecret, getEncryptionSecret } from '../../../../_lib/ai-crypto.js';
import { canAccessOpsLink } from '../../../../_lib/rbac.js';
import {
  SSO_TICKET_TTL_MS,
  buildSsoLaunchUrl,
  signSsoTicket,
} from '../../../../_lib/ops-links.js';

export async function onRequestPost({ request, env, params }) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  const id = String(params?.id || '').trim();
  if (!id) {
    return jsonResponse({ error: 'Ops link ID is required.' }, 400);
  }

  if (!canAccessOpsLink(user, id)) {
    return jsonResponse({ error: 'Permission denied for this ops link.' }, 403);
  }

  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  const row = await env.DB.prepare(
    `SELECT id, url_enc, sso_enabled, sso_secret_enc
     FROM admin_ops_links
     WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  if (!row) {
    return jsonResponse({ error: 'Ops link not found.' }, 404);
  }

  let targetUrl;
  try {
    targetUrl = await decryptSecret(row.url_enc, env);
  } catch {
    return jsonResponse({ error: 'Failed to decrypt ops link URL.' }, 500);
  }

  if (Number(row.sso_enabled) === 1 && row.sso_secret_enc) {
    let ssoSecret;
    try {
      ssoSecret = await decryptSecret(row.sso_secret_enc, env);
    } catch {
      return jsonResponse({ error: 'Failed to decrypt SSO secret.' }, 500);
    }

    const { ticket, payload } = await signSsoTicket({
      subjectEmail: user.email,
      secret: ssoSecret,
      ttlMs: SSO_TICKET_TTL_MS,
    });

    return jsonResponse({
      mode: 'sso',
      launchUrl: buildSsoLaunchUrl(targetUrl, ticket),
      expiresAt: payload.exp,
    });
  }

  return jsonResponse({
    mode: 'direct',
    launchUrl: targetUrl,
  });
}
