import { getAdminEmail, jsonResponse } from '../../../_lib/auth.js';
import {
  normalizeOpsLinkIds,
  normalizePermissions,
  requireSuperAdmin,
} from '../../../_lib/rbac.js';

function decodeEmailParam(raw) {
  try {
    return decodeURIComponent(String(raw || '')).trim().toLowerCase();
  } catch {
    return String(raw || '').trim().toLowerCase();
  }
}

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

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const email = decodeEmailParam(params?.email);
  if (!email) {
    return jsonResponse({ error: 'Member email is required.' }, 400);
  }
  if (email === getAdminEmail(env)) {
    return jsonResponse(
      { error: 'Cannot modify the super admin account via admin_members.' },
      400,
    );
  }

  const existing = await env.DB.prepare(
    'SELECT * FROM admin_members WHERE email = ? LIMIT 1',
  )
    .bind(email)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Member not found.' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const displayName =
    body?.displayName !== undefined
      ? String(body.displayName || '').trim().slice(0, 60) || null
      : existing.display_name ?? null;
  const note =
    body?.note !== undefined
      ? String(body.note || '').trim().slice(0, 200) || null
      : existing.note ?? null;
  const permissions =
    body?.permissions !== undefined
      ? normalizePermissions(body.permissions)
      : normalizePermissions(existing.permissions_json);
  const rawOpsIds =
    body?.allowedOpsLinkIds !== undefined
      ? normalizeOpsLinkIds(body.allowedOpsLinkIds)
      : normalizeOpsLinkIds(existing.allowed_ops_link_ids_json);
  const allowedOpsLinkIds = permissions.includes('ops_links') ? rawOpsIds : [];
  const enabled =
    body?.enabled !== undefined
      ? body.enabled === false || body.enabled === 0
        ? 0
        : 1
      : Number(existing.enabled);

  const now = new Date().toISOString();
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

  const updated = await env.DB.prepare(
    `SELECT email, display_name, note, permissions_json, allowed_ops_link_ids_json,
            enabled, created_by, created_at, updated_at
     FROM admin_members WHERE email = ? LIMIT 1`,
  )
    .bind(email)
    .first();

  return jsonResponse({ member: formatMemberRow(updated) });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const email = decodeEmailParam(params?.email);
  if (!email) {
    return jsonResponse({ error: 'Member email is required.' }, 400);
  }
  if (email === getAdminEmail(env)) {
    return jsonResponse(
      { error: 'Cannot delete the super admin account.' },
      400,
    );
  }

  const existing = await env.DB.prepare(
    'SELECT email FROM admin_members WHERE email = ? LIMIT 1',
  )
    .bind(email)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Member not found.' }, 404);
  }

  await env.DB.prepare('DELETE FROM admin_members WHERE email = ?').bind(email).run();
  return jsonResponse({ deleted: true, email });
}
