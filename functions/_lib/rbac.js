/**
 * Fine-grained RBAC permission helpers for the admin console.
 */

import { getAdminEmail, getCurrentUser, jsonResponse } from './auth.js';

export const ADMIN_PERMISSIONS = [
  'ai_gateway',
  'client_keys',
  'vertex_bridges',
  'ops_links',
  'team_subs',
];

const PERMISSION_SET = new Set(ADMIN_PERMISSIONS);

export function normalizePermissions(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const val = String(item || '').trim();
    if (!PERMISSION_SET.has(val) || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function normalizeOpsLinkIds(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const val = String(item || '').trim().slice(0, 80);
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export async function resolveUserAccess(user, env) {
  if (!user || !user.email) {
    return {
      isSuperAdmin: false,
      isAdmin: false,
      hasConsoleAccess: false,
      permissions: [],
      allowedOpsLinkIds: [],
    };
  }

  const email = String(user.email).trim().toLowerCase();
  if (email === getAdminEmail(env)) {
    return {
      isSuperAdmin: true,
      isAdmin: true,
      hasConsoleAccess: true,
      permissions: [...ADMIN_PERMISSIONS],
      allowedOpsLinkIds: ['*'],
    };
  }

  if (!env?.DB) {
    return {
      isSuperAdmin: false,
      isAdmin: false,
      hasConsoleAccess: false,
      permissions: [],
      allowedOpsLinkIds: [],
    };
  }

  try {
    const row = await env.DB.prepare(
      `SELECT email, display_name, permissions_json, allowed_ops_link_ids_json, enabled
       FROM admin_members
       WHERE email = ? LIMIT 1`,
    )
      .bind(email)
      .first();

    if (row && Number(row.enabled) === 1) {
      const permissions = normalizePermissions(row.permissions_json);
      const allowedOpsLinkIds = normalizeOpsLinkIds(row.allowed_ops_link_ids_json);
      return {
        isSuperAdmin: false,
        isAdmin: false,
        hasConsoleAccess: permissions.length > 0,
        permissions,
        allowedOpsLinkIds,
      };
    }
  } catch {
    // Graceful fallback when admin_members table is not yet migrated or mocked
  }

  return {
    isSuperAdmin: false,
    isAdmin: false,
    hasConsoleAccess: false,
    permissions: [],
    allowedOpsLinkIds: [],
  };
}

export function hasPermission(user, perm) {
  return Boolean(
    user &&
      (user.isSuperAdmin ||
        (Array.isArray(user.permissions) && user.permissions.includes(perm))),
  );
}

export function canAccessOpsLink(user, linkId) {
  if (!user || !linkId) return false;
  if (user.isSuperAdmin) return true;
  return Boolean(
    hasPermission(user, 'ops_links') &&
      Array.isArray(user.allowedOpsLinkIds) &&
      user.allowedOpsLinkIds.includes(String(linkId)),
  );
}

export async function requireConsoleAuth(request, env, perm) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return { errorResponse: jsonResponse({ error: 'Authentication required.' }, 401) };
  }
  if (perm ? !hasPermission(user, perm) : !(user.isSuperAdmin || user.hasConsoleAccess)) {
    return { errorResponse: jsonResponse({ error: 'Permission denied.' }, 403) };
  }
  return { user };
}

export async function requireSuperAdmin(request, env) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return { errorResponse: jsonResponse({ error: 'Authentication required.' }, 401) };
  }
  if (!user.isSuperAdmin) {
    return { errorResponse: jsonResponse({ error: 'Super admin permission required.' }, 403) };
  }
  return { user };
}
