import { jsonResponse } from '../../../_lib/auth.js';
import { encryptSecret, getEncryptionSecret } from '../../../_lib/ai-crypto.js';
import { normalizeOpsLinkIds, requireSuperAdmin } from '../../../_lib/rbac.js';
import {
  decryptOpsLinkRow,
  validateExpiresAt,
  validateOpsUrl,
  validateSortOrder,
} from '../../../_lib/ops-links.js';

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) {
    return jsonResponse({ error: 'Ops link ID is required.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT * FROM admin_ops_links WHERE id = ? LIMIT 1',
  )
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Ops link not found.' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  let nextTitleEnc = existing.title_enc;
  if (body?.title !== undefined) {
    const title = String(body.title || '').trim().slice(0, 80);
    if (!title) return jsonResponse({ error: 'title cannot be empty.' }, 400);
    nextTitleEnc = await encryptSecret(title, env);
  }

  let nextGroupName = existing.group_name || '控制台';
  if (body?.groupName !== undefined) {
    nextGroupName = String(body.groupName || '控制台').trim().slice(0, 40) || '控制台';
  }

  let nextUrlEnc = existing.url_enc;
  if (body?.url !== undefined) {
    const urlRes = validateOpsUrl(body.url);
    if (!urlRes.ok) return jsonResponse({ error: urlRes.error }, 400);
    nextUrlEnc = await encryptSecret(urlRes.value, env);
  }

  let nextNoteEnc = existing.note_enc ?? null;
  if (body?.note !== undefined) {
    const note = String(body.note || '').trim().slice(0, 300);
    nextNoteEnc = note ? await encryptSecret(note, env) : null;
  }

  let nextExpiresAt = existing.expires_at ?? null;
  if (body?.expiresAt !== undefined) {
    const expRes = validateExpiresAt(body.expiresAt);
    if (!expRes.ok) return jsonResponse({ error: expRes.error }, 400);
    nextExpiresAt = expRes.value;
  }

  let nextSortOrder = Number(existing.sort_order ?? 100);
  if (body?.sortOrder !== undefined) {
    const sortRes = validateSortOrder(body.sortOrder, nextSortOrder);
    if (!sortRes.ok) return jsonResponse({ error: sortRes.error }, 400);
    nextSortOrder = sortRes.value;
  }

  let nextSsoEnabled = Number(existing.sso_enabled || 0);
  if (body?.ssoEnabled !== undefined) {
    nextSsoEnabled = body.ssoEnabled === true || body.ssoEnabled === 1 ? 1 : 0;
  }

  let nextSsoSecretEnc = existing.sso_secret_enc ?? null;
  if (body?.clearSsoSecret === true) {
    nextSsoSecretEnc = null;
    nextSsoEnabled = 0;
  } else if (body?.ssoSecret !== undefined) {
    const rawSecret = String(body.ssoSecret || '').trim();
    if (rawSecret) {
      if (rawSecret.length < 16) {
        return jsonResponse({ error: 'ssoSecret must be at least 16 characters.' }, 400);
      }
      nextSsoSecretEnc = await encryptSecret(rawSecret, env);
    }
  }

  if (nextSsoEnabled === 1 && !nextSsoSecretEnc) {
    return jsonResponse(
      { error: 'ssoSecret is required when enabling SSO.' },
      400,
    );
  }

  const now = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE admin_ops_links
     SET title_enc = ?, group_name = ?, url_enc = ?, note_enc = ?, expires_at = ?,
         sso_enabled = ?, sso_secret_enc = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      nextTitleEnc,
      nextGroupName,
      nextUrlEnc,
      nextNoteEnc,
      nextExpiresAt,
      nextSsoEnabled,
      nextSsoSecretEnc,
      nextSortOrder,
      now,
      id,
    )
    .run();

  const updated = await env.DB.prepare(
    `SELECT id, title_enc, group_name, url_enc, note_enc, expires_at,
            sso_enabled, sso_secret_enc, sort_order, created_by, created_at, updated_at
     FROM admin_ops_links WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse({ link: await decryptOpsLinkRow(updated, env) });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const id = String(params?.id || '').trim();
  if (!id) {
    return jsonResponse({ error: 'Ops link ID is required.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT id FROM admin_ops_links WHERE id = ? LIMIT 1',
  )
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Ops link not found.' }, 404);
  }

  await env.DB.prepare('DELETE FROM admin_ops_links WHERE id = ?').bind(id).run();

  // Clean up dangling references in admin_members.allowed_ops_link_ids_json
  try {
    const membersRes = await env.DB.prepare(
      'SELECT email, allowed_ops_link_ids_json FROM admin_members',
    ).all();
    const now = new Date().toISOString();
    for (const member of membersRes?.results || []) {
      const ids = normalizeOpsLinkIds(member.allowed_ops_link_ids_json);
      if (ids.includes(id)) {
        const nextIds = ids.filter((item) => item !== id);
        await env.DB.prepare(
          'UPDATE admin_members SET allowed_ops_link_ids_json = ?, updated_at = ? WHERE email = ?',
        )
          .bind(JSON.stringify(nextIds), now, member.email)
          .run();
      }
    }
  } catch {
    // Non-fatal cleanup
  }

  return jsonResponse({ deleted: true, id });
}
