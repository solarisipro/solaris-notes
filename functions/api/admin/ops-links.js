import { jsonResponse, randomId } from '../../_lib/auth.js';
import { getEncryptionSecret } from '../../_lib/ai-crypto.js';
import { canAccessOpsLink, requireConsoleAuth, requireSuperAdmin } from '../../_lib/rbac.js';
import {
  decryptOpsLinkRow,
  encryptOpsLinkFields,
  validateExpiresAt,
  validateOpsUrl,
  validateSortOrder,
} from '../../_lib/ops-links.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireConsoleAuth(request, env, 'ops_links');
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  let rows = [];
  try {
    const res = await env.DB.prepare(
      `SELECT id, title_enc, group_name, url_enc, note_enc, expires_at,
              sso_enabled, sso_secret_enc, sort_order, created_by, created_at, updated_at
       FROM admin_ops_links
       ORDER BY sort_order ASC, updated_at DESC`,
    ).all();
    rows = res?.results || [];
  } catch {
    return jsonResponse(
      { error: 'Ops links table is not ready. Run migration 0009 first.' },
      503,
    );
  }

  const visibleRows = auth.user.isSuperAdmin
    ? rows
    : rows.filter((r) => canAccessOpsLink(auth.user, r.id));

  const nowMs = Date.now();
  const links = [];
  for (const row of visibleRows) {
    try {
      links.push(await decryptOpsLinkRow(row, env, nowMs));
    } catch {
      // Skip corrupted ciphertext row without crashing the entire board
    }
  }

  const summary = {
    total: links.length,
    expiringSoon: links.filter((l) => typeof l.daysLeft === 'number' && l.daysLeft <= 7).length,
    expiringMonth: links.filter(
      (l) => typeof l.daysLeft === 'number' && l.daysLeft > 7 && l.daysLeft <= 30,
    ).length,
    ssoCount: links.filter((l) => l.ssoEnabled && l.hasSsoSecret).length,
  };

  return jsonResponse({
    canManage: Boolean(auth.user.isSuperAdmin),
    summary,
    links,
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const title = String(body?.title || '').trim().slice(0, 80);
  if (!title) {
    return jsonResponse({ error: 'title is required.' }, 400);
  }

  const groupName = String(body?.groupName || '控制台').trim().slice(0, 40) || '控制台';

  const urlRes = validateOpsUrl(body?.url);
  if (!urlRes.ok) {
    return jsonResponse({ error: urlRes.error }, 400);
  }

  const note = String(body?.note || '').trim().slice(0, 300);

  const expRes = validateExpiresAt(body?.expiresAt);
  if (!expRes.ok) {
    return jsonResponse({ error: expRes.error }, 400);
  }

  const sortRes = validateSortOrder(body?.sortOrder, 100);
  if (!sortRes.ok) {
    return jsonResponse({ error: sortRes.error }, 400);
  }

  const ssoEnabled = body?.ssoEnabled === true || body?.ssoEnabled === 1 ? 1 : 0;
  const ssoSecret = String(body?.ssoSecret || '').trim();
  if (ssoEnabled === 1 && ssoSecret.length < 16) {
    return jsonResponse(
      { error: 'ssoSecret must be at least 16 characters when SSO is enabled.' },
      400,
    );
  }

  const { titleEnc, urlEnc, noteEnc, ssoSecretEnc } = await encryptOpsLinkFields(
    {
      title,
      url: urlRes.value,
      note,
      ssoSecret: ssoSecret || null,
    },
    env,
  );

  const id = randomId('ops');
  const now = new Date().toISOString();
  const createdBy = String(auth.user.email || auth.user.id || '').trim() || null;

  try {
    await env.DB.prepare(
      `INSERT INTO admin_ops_links (
         id, title_enc, group_name, url_enc, note_enc, expires_at,
         sso_enabled, sso_secret_enc, sort_order, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        titleEnc,
        groupName,
        urlEnc,
        noteEnc,
        expRes.value,
        ssoEnabled,
        ssoSecretEnc,
        sortRes.value,
        createdBy,
        now,
        now,
      )
      .run();
  } catch {
    return jsonResponse(
      { error: 'Failed to save ops link. Ensure migration 0009 has been applied.' },
      503,
    );
  }

  const created = await env.DB.prepare(
    `SELECT id, title_enc, group_name, url_enc, note_enc, expires_at,
            sso_enabled, sso_secret_enc, sort_order, created_by, created_at, updated_at
     FROM admin_ops_links WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse({ link: await decryptOpsLinkRow(created, env) }, 201);
}
