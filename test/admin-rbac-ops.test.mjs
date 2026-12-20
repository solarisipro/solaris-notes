import test from 'node:test';
import assert from 'node:assert/strict';

import {
  signToken,
  verifyToken,
  SESSION_COOKIE_NAME,
  SESSION_TOKEN_VERSION,
} from '../functions/_lib/auth.js';
import { onRequestGet as authMeGet } from '../functions/api/auth/me.js';
import { onRequestGet as adminListAiProviders } from '../functions/api/admin/ai-providers.js';
import { onRequestGet as adminListClientKeys } from '../functions/api/admin/client-keys.js';
import { onRequestGet as adminListVertexBridges } from '../functions/api/admin/vertex-bridges.js';
import {
  onRequestGet as adminListOpsLinks,
  onRequestPost as adminCreateOpsLink,
} from '../functions/api/admin/ops-links.js';
import {
  onRequestPatch as adminPatchOpsLink,
  onRequestDelete as adminDeleteOpsLink,
} from '../functions/api/admin/ops-links/[id].js';
import { onRequestPost as adminLaunchOpsLink } from '../functions/api/admin/ops-links/[id]/launch.js';
import {
  onRequestGet as adminListMembers,
  onRequestPost as adminUpsertMember,
} from '../functions/api/admin/members.js';
import {
  onRequestPatch as adminPatchMember,
  onRequestDelete as adminDeleteMember,
} from '../functions/api/admin/members/[email].js';

function createMockDb({ users = [] } = {}) {
  const userMap = new Map(users.map((u) => [u.id, { ...u }]));
  const members = new Map();
  const opsLinks = new Map();

  function prepare(sql) {
    const q = sql.replace(/\s+/g, ' ').trim();
    return {
      _args: [],
      bind(...args) {
        this._args = args;
        return this;
      },
      async first() {
        const a = this._args;
        if (q.startsWith('SELECT id, email, name, avatar_url FROM users WHERE id = ?')) {
          return userMap.get(a[0]) || null;
        }
        if (q.includes('FROM admin_members WHERE email = ?')) {
          const row = members.get(String(a[0]).toLowerCase());
          return row ? { ...row } : null;
        }
        if (q.includes('FROM admin_ops_links WHERE id = ?')) {
          const row = opsLinks.get(a[0]);
          return row ? { ...row } : null;
        }
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM')) {
          return { cnt: 0 };
        }
        return null;
      },
      async all() {
        if (q.includes('FROM admin_ops_links')) {
          const list = Array.from(opsLinks.values())
            .sort((x, y) => (x.sort_order - y.sort_order) || String(y.updated_at).localeCompare(String(x.updated_at)))
            .map((r) => ({ ...r }));
          return { results: list };
        }
        if (q.includes('FROM admin_members')) {
          const list = Array.from(members.values())
            .sort((x, y) => (Number(y.enabled) - Number(x.enabled)) || String(y.updated_at).localeCompare(String(x.updated_at)))
            .map((r) => ({ ...r }));
          return { results: list };
        }
        if (
          q.includes('FROM ai_provider_profiles') ||
          q.includes('FROM ai_provider_usage_daily') ||
          q.includes('FROM ai_client_keys') ||
          q.includes('FROM user_vertex_bridges') ||
          q.includes('FROM bookmarks')
        ) {
          return { results: [] };
        }
        throw new Error(`Unhandled mock DB all() SQL: ${q}`);
      },
      async run() {
        const a = this._args;
        if (q.startsWith('INSERT INTO admin_ops_links')) {
          const [
            id,
            title_enc,
            group_name,
            url_enc,
            note_enc,
            expires_at,
            sso_enabled,
            sso_secret_enc,
            sort_order,
            created_by,
            created_at,
            updated_at,
          ] = a;
          opsLinks.set(id, {
            id,
            title_enc,
            group_name,
            url_enc,
            note_enc,
            expires_at,
            sso_enabled,
            sso_secret_enc,
            sort_order,
            created_by,
            created_at,
            updated_at,
          });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE admin_ops_links SET title_enc = ?')) {
          const [
            title_enc,
            group_name,
            url_enc,
            note_enc,
            expires_at,
            sso_enabled,
            sso_secret_enc,
            sort_order,
            updated_at,
            id,
          ] = a;
          const row = opsLinks.get(id);
          if (!row) return { meta: { changes: 0 } };
          Object.assign(row, {
            title_enc,
            group_name,
            url_enc,
            note_enc,
            expires_at,
            sso_enabled,
            sso_secret_enc,
            sort_order,
            updated_at,
          });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('DELETE FROM admin_ops_links WHERE id = ?')) {
          return { meta: { changes: opsLinks.delete(a[0]) ? 1 : 0 } };
        }
        if (q.startsWith('INSERT INTO admin_members')) {
          const [
            email,
            display_name,
            note,
            permissions_json,
            allowed_ops_link_ids_json,
            enabled,
            created_by,
            created_at,
            updated_at,
          ] = a;
          const key = String(email).toLowerCase();
          const prev = members.get(key);
          members.set(key, {
            email: key,
            display_name,
            note,
            permissions_json,
            allowed_ops_link_ids_json,
            enabled,
            created_by: prev?.created_by || created_by,
            created_at: prev?.created_at || created_at,
            updated_at,
          });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE admin_members SET allowed_ops_link_ids_json = ?')) {
          const [allowed_ops_link_ids_json, updated_at, email] = a;
          const row = members.get(String(email).toLowerCase());
          if (!row) return { meta: { changes: 0 } };
          row.allowed_ops_link_ids_json = allowed_ops_link_ids_json;
          row.updated_at = updated_at;
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE admin_members SET display_name = ?')) {
          const [
            display_name,
            note,
            permissions_json,
            allowed_ops_link_ids_json,
            enabled,
            updated_at,
            email,
          ] = a;
          const row = members.get(String(email).toLowerCase());
          if (!row) return { meta: { changes: 0 } };
          Object.assign(row, {
            display_name,
            note,
            permissions_json,
            allowed_ops_link_ids_json,
            enabled,
            updated_at,
          });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('DELETE FROM admin_members WHERE email = ?')) {
          return { meta: { changes: members.delete(String(a[0]).toLowerCase()) ? 1 : 0 } };
        }
        throw new Error(`Unhandled mock DB run() SQL: ${q}`);
      },
    };
  }

  return { prepare, _members: members, _opsLinks: opsLinks };
}

async function makeSessionCookie(userId, secret) {
  const token = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: userId, exp: Date.now() + 60_000 },
    secret,
  );
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

async function setupEnv() {
  const db = createMockDb({
    users: [
      { id: 'u_super', email: 'super@example.com', name: 'Super Admin', avatar_url: null },
      { id: 'u_collab_a', email: 'collab-a@example.com', name: 'Collab A', avatar_url: null },
      { id: 'u_collab_b', email: 'collab-b@example.com', name: 'Collab B', avatar_url: null },
      { id: 'u_reader', email: 'reader@example.com', name: 'Reader', avatar_url: null },
    ],
  });
  const env = {
    SESSION_SECRET: 'test-rbac-session-secret-0123456789',
    AI_KEY_ENCRYPTION_SECRET: 'test-rbac-enc-secret-0123456789',
    ADMIN_EMAIL: 'super@example.com',
    DB: db,
  };
  const cookies = {
    super: await makeSessionCookie('u_super', env.SESSION_SECRET),
    collabA: await makeSessionCookie('u_collab_a', env.SESSION_SECRET),
    collabB: await makeSessionCookie('u_collab_b', env.SESSION_SECRET),
    reader: await makeSessionCookie('u_reader', env.SESSION_SECRET),
  };
  return { env, db, cookies };
}

const BASE = 'https://solaris-sub.xyz';
const OPS_TARGET_BASE = 'https://example.com';

test('RBAC & Ops Links: super admin full access, D1 AES-GCM encryption, no secret leak & self-lock protection', async () => {
  const { env, db, cookies } = await setupEnv();

  // 1. Super admin can access all 5 admin modules
  for (const [handler, path] of [
    [adminListAiProviders, '/api/admin/ai-providers'],
    [adminListClientKeys, '/api/admin/client-keys'],
    [adminListVertexBridges, '/api/admin/vertex-bridges'],
    [adminListOpsLinks, '/api/admin/ops-links'],
    [adminListMembers, '/api/admin/members'],
  ]) {
    const res = await handler({
      request: new Request(`${BASE}${path}`, { headers: { Cookie: cookies.super } }),
      env,
    });
    assert.equal(res.status, 200, `Super admin should get 200 on ${path}`);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  }

  // 2. Super admin creates an encrypted Ops Link with SSO secret
  const ssoSecretPlain = 'sso-shared-secret-32-bytes-demo-abcdef1234567890';
  const createRes = await adminCreateOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links`, {
      method: 'POST',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '核心业务控制台',
        groupName: '控制台',
        url: `${OPS_TARGET_BASE}/ops-console/admin`,
        note: '主站加密托管的运维地址',
        expiresAt: '2026-12-25',
        ssoEnabled: true,
        ssoSecret: ssoSecretPlain,
        sortOrder: 10,
      }),
    }),
    env,
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.headers.get('Cache-Control'), 'no-store');
  const createdJson = await createRes.json();
  assert.equal(createdJson.link.hasSsoSecret, true);
  assert.equal(createdJson.link.ssoSecret, undefined);
  assert.ok(!JSON.stringify(createdJson).includes(ssoSecretPlain));

  // Verify D1 stores AES-256-GCM ciphertext (v1:...) with zero plaintext
  const storedRow = db._opsLinks.get(createdJson.link.id);
  assert.ok(storedRow);
  assert.ok(storedRow.title_enc.startsWith('v1:'));
  assert.ok(storedRow.url_enc.startsWith('v1:'));
  assert.ok(storedRow.note_enc.startsWith('v1:'));
  assert.ok(storedRow.sso_secret_enc.startsWith('v1:'));
  assert.ok(!storedRow.title_enc.includes('核心业务控制台'));
  assert.ok(!storedRow.url_enc.includes('ops-console'));
  assert.ok(!storedRow.note_enc.includes('运维地址'));
  assert.ok(!storedRow.sso_secret_enc.includes(ssoSecretPlain));

  // Verify URL protocol validation rejects non-http(s) XSS schemes
  const badUrlRes = await adminCreateOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links`, {
      method: 'POST',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Bad XSS',
        url: 'java' + 'script:alert(1)',
      }),
    }),
    env,
  });
  assert.equal(badUrlRes.status, 400);

  // 3. Super admin cannot add, patch, or delete ADMIN_EMAIL self (400 self-lock protection)
  const selfPost = await adminUpsertMember({
    request: new Request(`${BASE}/api/admin/members`, {
      method: 'POST',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'SUPER@example.com',
        permissions: ['client_keys'],
      }),
    }),
    env,
  });
  assert.equal(selfPost.status, 400);

  const selfPatch = await adminPatchMember({
    request: new Request(`${BASE}/api/admin/members/super%40example.com`, {
      method: 'PATCH',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    }),
    env,
    params: { email: 'super%40example.com' },
  });
  assert.equal(selfPatch.status, 400);

  const selfDel = await adminDeleteMember({
    request: new Request(`${BASE}/api/admin/members/super%40example.com`, {
      method: 'DELETE',
      headers: { Cookie: cookies.super },
    }),
    env,
    params: { email: 'super%40example.com' },
  });
  assert.equal(selfDel.status, 400);
});

test('RBAC: collaborator module isolation, per-ops-link authorization, 30s SSO launch & instant revoke', async () => {
  const { env, db, cookies } = await setupEnv();

  // Create two Ops Links (ops1 with SSO, ops2 direct)
  const ssoSecret1 = 'secret-for-ops-one-99887766554433221100';
  const r1 = await adminCreateOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links`, {
      method: 'POST',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '入口一号',
        groupName: '控制台',
        url: `${OPS_TARGET_BASE}/ops-one/panel#oldhash`,
        ssoEnabled: true,
        ssoSecret: ssoSecret1,
      }),
    }),
    env,
  });
  const ops1 = (await r1.json()).link;

  const r2 = await adminCreateOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links`, {
      method: 'POST',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '入口二号（高敏）',
        groupName: '云资源',
        url: `${OPS_TARGET_BASE}/ops-two/billing`,
        ssoEnabled: false,
      }),
    }),
    env,
  });
  const ops2 = (await r2.json()).link;

  // Grant Collaborator A ONLY client_keys
  const addA = await adminUpsertMember({
    request: new Request(`${BASE}/api/admin/members`, {
      method: 'POST',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'collab-a@example.com',
        displayName: '成员A',
        permissions: ['client_keys'],
        allowedOpsLinkIds: [],
        enabled: true,
      }),
    }),
    env,
  });
  assert.equal(addA.status, 201);

  // Grant Collaborator B ONLY ops_links + allowedOpsLinkIds: [ops1.id]
  const addB = await adminUpsertMember({
    request: new Request(`${BASE}/api/admin/members`, {
      method: 'POST',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'collab-b@example.com',
        displayName: '成员B',
        permissions: ['ops_links'],
        allowedOpsLinkIds: [ops1.id],
        enabled: true,
      }),
    }),
    env,
  });
  assert.equal(addB.status, 201);

  // Check /api/auth/me exposes RBAC fields for Collaborator A and ordinary reader
  const meA = await authMeGet({
    request: new Request(`${BASE}/api/auth/me`, {
      headers: { Cookie: cookies.collabA },
    }),
    env,
  });
  const meAJson = await meA.json();
  assert.equal(meAJson.user.isSuperAdmin, false);
  assert.equal(meAJson.user.hasConsoleAccess, true);
  assert.deepEqual(meAJson.user.permissions, ['client_keys']);

  const meReader = await authMeGet({
    request: new Request(`${BASE}/api/auth/me`, {
      headers: { Cookie: cookies.reader },
    }),
    env,
  });
  const meReaderJson = await meReader.json();
  assert.equal(meReaderJson.user.isSuperAdmin, false);
  assert.equal(meReaderJson.user.hasConsoleAccess, false);
  assert.deepEqual(meReaderJson.user.permissions, []);

  // Collaborator A: 200 on client-keys, 403 on ai-providers, ops-links, members, vertex-bridges
  const aClientKeys = await adminListClientKeys({
    request: new Request(`${BASE}/api/admin/client-keys`, {
      headers: { Cookie: cookies.collabA },
    }),
    env,
  });
  assert.equal(aClientKeys.status, 200);

  for (const [handler, path] of [
    [adminListAiProviders, '/api/admin/ai-providers'],
    [adminListOpsLinks, '/api/admin/ops-links'],
    [adminListMembers, '/api/admin/members'],
    [adminListVertexBridges, '/api/admin/vertex-bridges'],
  ]) {
    const res = await handler({
      request: new Request(`${BASE}${path}`, { headers: { Cookie: cookies.collabA } }),
      env,
    });
    assert.equal(res.status, 403, `Collab A must receive 403 on ${path}`);
  }

  // Collaborator B: 403 on client-keys and super-admin-only POST ops-links
  const bClientKeys = await adminListClientKeys({
    request: new Request(`${BASE}/api/admin/client-keys`, {
      headers: { Cookie: cookies.collabB },
    }),
    env,
  });
  assert.equal(bClientKeys.status, 403);

  const bCreateOps = await adminCreateOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links`, {
      method: 'POST',
      headers: { Cookie: cookies.collabB, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Unauthorized', url: `${OPS_TARGET_BASE}/blocked` }),
    }),
    env,
  });
  assert.equal(bCreateOps.status, 403);

  // Collaborator B: GET /api/admin/ops-links returns ONLY ops1, never ops2, never ssoSecret plaintext
  const bOpsRes = await adminListOpsLinks({
    request: new Request(`${BASE}/api/admin/ops-links`, {
      headers: { Cookie: cookies.collabB },
    }),
    env,
  });
  assert.equal(bOpsRes.status, 200);
  const bOpsRaw = await bOpsRes.text();
  assert.ok(!bOpsRaw.includes(ssoSecret1), 'Response must never leak ssoSecret');
  assert.ok(!bOpsRaw.includes(ops2.id), 'Response must not leak unauthorized ops2');
  const bOpsJson = JSON.parse(bOpsRaw);
  assert.equal(bOpsJson.links.length, 1);
  assert.equal(bOpsJson.links[0].id, ops1.id);
  assert.equal(bOpsJson.links[0].hasSsoSecret, true);

  // Collaborator B: POST launch ops1 -> 200 with valid 30s HMAC-SHA256 #sso_ticket=...
  const bLaunch1 = await adminLaunchOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links/${ops1.id}/launch`, {
      method: 'POST',
      headers: { Cookie: cookies.collabB },
    }),
    env,
    params: { id: ops1.id },
  });
  assert.equal(bLaunch1.status, 200);
  const launchData = await bLaunch1.json();
  assert.equal(launchData.mode, 'sso');
  assert.ok(launchData.launchUrl.startsWith(`${OPS_TARGET_BASE}/ops-one/panel#sso_ticket=`));
  assert.ok(!launchData.launchUrl.includes('#oldhash'));
  const ticketEncoded = launchData.launchUrl.split('#sso_ticket=')[1];
  const ticket = decodeURIComponent(ticketEncoded);
  const verifiedPayload = await verifyToken(ticket, ssoSecret1);
  assert.ok(verifiedPayload);
  assert.equal(verifiedPayload.v, 1);
  assert.equal(verifiedPayload.iss, 'yc-admin-hub');
  assert.equal(verifiedPayload.sub, 'collab-b@example.com');
  assert.ok(typeof verifiedPayload.nonce === 'string' && verifiedPayload.nonce.length >= 8);
  assert.ok(verifiedPayload.exp - verifiedPayload.iat === 30_000);

  // Collaborator B: POST launch ops2 -> 403
  const bLaunch2 = await adminLaunchOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links/${ops2.id}/launch`, {
      method: 'POST',
      headers: { Cookie: cookies.collabB },
    }),
    env,
    params: { id: ops2.id },
  });
  assert.equal(bLaunch2.status, 403);

  // Instant disable Collaborator B -> immediately 403 on ops-links & launch
  const disableB = await adminPatchMember({
    request: new Request(`${BASE}/api/admin/members/collab-b%40example.com`, {
      method: 'PATCH',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    }),
    env,
    params: { email: 'collab-b%40example.com' },
  });
  assert.equal(disableB.status, 200);

  const bOpsDisabled = await adminListOpsLinks({
    request: new Request(`${BASE}/api/admin/ops-links`, {
      headers: { Cookie: cookies.collabB },
    }),
    env,
  });
  assert.equal(bOpsDisabled.status, 403);

  const bLaunchDisabled = await adminLaunchOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links/${ops1.id}/launch`, {
      method: 'POST',
      headers: { Cookie: cookies.collabB },
    }),
    env,
    params: { id: ops1.id },
  });
  assert.equal(bLaunchDisabled.status, 403);

  // Re-enable Collaborator B but remove ops1 from allowedOpsLinkIds -> launch ops1 returns 403
  const revokeOps1 = await adminPatchMember({
    request: new Request(`${BASE}/api/admin/members/collab-b%40example.com`, {
      method: 'PATCH',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, allowedOpsLinkIds: [] }),
    }),
    env,
    params: { email: 'collab-b%40example.com' },
  });
  assert.equal(revokeOps1.status, 200);

  const bLaunchRevoked = await adminLaunchOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links/${ops1.id}/launch`, {
      method: 'POST',
      headers: { Cookie: cookies.collabB },
    }),
    env,
    params: { id: ops1.id },
  });
  assert.equal(bLaunchRevoked.status, 403);

  // Super admin deletes ops1 -> cleans up residual allowed_ops_link_ids_json references
  await adminPatchMember({
    request: new Request(`${BASE}/api/admin/members/collab-b%40example.com`, {
      method: 'PATCH',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowedOpsLinkIds: [ops1.id, ops2.id] }),
    }),
    env,
    params: { email: 'collab-b%40example.com' },
  });

  const delOps1 = await adminDeleteOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links/${ops1.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookies.super },
    }),
    env,
    params: { id: ops1.id },
  });
  assert.equal(delOps1.status, 200);
  const memberBRow = db._members.get('collab-b@example.com');
  assert.deepEqual(JSON.parse(memberBRow.allowed_ops_link_ids_json), [ops2.id]);

  // Patch ops2 preserves or clears ssoSecret cleanly
  const patchOps2 = await adminPatchOpsLink({
    request: new Request(`${BASE}/api/admin/ops-links/${ops2.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookies.super, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '入口二号（已改名）', ssoEnabled: true, ssoSecret: 'new-secret-1234567890' }),
    }),
    env,
    params: { id: ops2.id },
  });
  assert.equal(patchOps2.status, 200);
  const patched2 = await patchOps2.json();
  assert.equal(patched2.link.hasSsoSecret, true);
});
