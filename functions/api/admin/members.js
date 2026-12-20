import { EMAIL_REGEX, getAdminEmail, jsonResponse } from '../../_lib/auth.js';
import {
  normalizeOpsLinkIds,
  normalizePermissions,
  requireSuperAdmin,
} from '../../_lib/rbac.js';

function formatMemberRow(row) {
  return {
    email: row.email,
    displayName: row.display_name || '',
    note: row.note || '',
    permissions: normalizePermissions(row.permissions_json),
    allowedOpsLinkIds: normalizeOpsLinkIds(row.allowed_ops_link_ids_json),
    enabled: Number(row.enabled) === 1,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  let rows = [];
  try {
    const res = await env.DB.prepare(
      `SELECT email, display_name, note, permissions_json, allowed_ops_link_ids_json,
              enabled, created_by, created_at, updated_at
       FROM admin_members
       ORDER BY enabled DESC, updated_at DESC`,
    ).all();
    rows = res?.results || [];
  } catch {
    return jsonResponse(
      { error: 'Admin members table is not ready. Run migration 0009 first.' },
      503,
    );
  }

  return jsonResponse({
    superAdminEmail: getAdminEmail(env),
    members: rows.map(formatMemberRow),
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const email = String(body?.email || '').trim().toLowerCase();
  if (!email || !EMAIL_REGEX.test(email) || email.length > 120) {
    return jsonResponse({ error: 'A valid member email is required.' }, 400);
  }

  if (email === getAdminEmail(env)) {
    return jsonResponse(
      { error: 'Cannot add or modify the super admin email in admin_members.' },
      400,
    );
  }

  const displayName = String(body?.displayName || '').trim().slice(0, 60) || null;
  const note = String(body?.note || '').trim().slice(0, 200) || null;
  const permissions = normalizePermissions(body?.permissions);
  const allowedOpsLinkIds = permissions.includes('ops_links')
    ? normalizeOpsLinkIds(body?.allowedOpsLinkIds)
    : [];
  const enabled = body?.enabled === false || body?.enabled === 0 ? 0 : 1;
  const now = new Date().toISOString();
  const createdBy = String(auth.user.email || auth.user.id || '').trim() || null;

  try {
    const existing = await env.DB.prepare(
      'SELECT email FROM admin_members WHERE email = ? LIMIT 1',
    )
      .bind(email)
      .first();

    if (existing) {
      await env.DB.prepare(
        `UPDATE admin_members
         SET display_name = ?, note = ?, permissions_json = ?, allowed_ops_link_ids_json = ?,
             enabled = ?, updated_at = ?
         WHERE email = ?`,
      )
        .bind(
          displayName,
          note,
          JSON.stringify(permissions),
          JSON.stringify(allowedOpsLinkIds),
          enabled,
          now,
          email,
        )
        .run();
    } else {
      await env.DB.prepare(
        `INSERT INTO admin_members (
           email, display_name, note, permissions_json, allowed_ops_link_ids_json,
           enabled, created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          email,
          displayName,
          note,
          JSON.stringify(permissions),
          JSON.stringify(allowedOpsLinkIds),
          enabled,
          createdBy,
          now,
          now,
        )
        .run();
    }
  } catch {
    return jsonResponse(
      { error: 'Failed to save member. Ensure migration 0009 has been applied.' },
      503,
    );
  }

  const saved = await env.DB.prepare(
    `SELECT email, display_name, note, permissions_json, allowed_ops_link_ids_json,
            enabled, created_by, created_at, updated_at
     FROM admin_members WHERE email = ? LIMIT 1`,
  )
    .bind(email)
    .first();

  return jsonResponse({ member: formatMemberRow(saved) }, 201);
}
