import test from 'node:test';
import assert from 'node:assert/strict';

import { signToken, SESSION_COOKIE_NAME, SESSION_TOKEN_VERSION } from '../functions/_lib/auth.js';
import { encryptSecret } from '../functions/_lib/ai-crypto.js';
import { clearVertexSaTokenCache } from '../functions/_lib/vertex-sa-auth.js';
import {
  onRequestGet as adminListClientKeys,
  onRequestPost as adminCreateClientKey,
} from '../functions/api/admin/client-keys.js';
import {
  onRequestPatch as adminPatchClientKey,
  onRequestDelete as adminDeleteClientKey,
} from '../functions/api/admin/client-keys/[id].js';
import { onRequestPost as adminRotateClientKey } from '../functions/api/admin/client-keys/[id]/rotate.js';
import { onRequestPost as userCreateBridge } from '../functions/api/user/vertex-bridges.js';
import { onRequestPost as v1ChatPost } from '../functions/api/v1/chat/completions.js';
import { onRequestGet as v1ModelsGet } from '../functions/api/v1/models.js';

function arrayBufferToPem(buffer, label) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`;
}

async function createTestServiceAccount(projectId = 'compat-gcp-proj') {
  const kp = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
  const privateKeyPem = arrayBufferToPem(pkcs8, 'PRIVATE KEY');
  const saObj = {
    type: 'service_account',
    project_id: projectId,
    private_key_id: `kid-${projectId}`,
    private_key: privateKeyPem,
    client_email: `vertex-caller@${projectId}.iam.gserviceaccount.com`,
    token_uri: 'https://oauth2.googleapis.com/token',
  };
  return { saObj, saJson: JSON.stringify(saObj) };
}

function createMockDb({ users = [], providers = [] } = {}) {
  const userMap = new Map(users.map((u) => [u.id, { ...u }]));
  const providerMap = new Map(providers.map((p) => [p.id, { ...p }]));
  const providerUsageDaily = new Map();
  const clientKeys = new Map();
  const clientKeyUsageDaily = new Map();
  const bridges = new Map();
  const bridgeUsageDaily = new Map();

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
        if (q.includes('FROM ai_client_keys WHERE id = ?')) {
          const row = clientKeys.get(a[0]);
          return row ? { ...row } : null;
        }
        if (q.startsWith('SELECT id FROM ai_client_keys WHERE id = ?')) {
          const row = clientKeys.get(a[0]);
          return row ? { id: row.id } : null;
        }
        if (q.startsWith('SELECT * FROM ai_client_keys WHERE token_hash = ?')) {
          for (const row of clientKeys.values()) {
            if (row.token_hash === a[0]) return { ...row };
          }
          return null;
        }
        if (
          q.startsWith(
            'SELECT requests, prompt_tokens, completion_tokens, errors FROM ai_client_key_usage_daily WHERE key_id = ? AND day = ?',
          )
        ) {
          const row = clientKeyUsageDaily.get(`${a[0]}|${a[1]}`);
          return row ? { ...row } : null;
        }
        if (
          q.startsWith('INSERT INTO ai_client_key_usage_daily') &&
          q.includes('RETURNING requests')
        ) {
          const hasLimit = q.includes('WHERE ai_client_key_usage_daily.requests < ?');
          const keyId = a[0];
          const day = a[1];
          const updatedAt = a[2];
          const dailyLimit = hasLimit ? a[3] : null;
          const key = `${keyId}|${day}`;
          const existing = clientKeyUsageDaily.get(key);
          if (!existing) {
            if (hasLimit && dailyLimit <= 0) return null;
            const created = {
              key_id: keyId,
              day,
              requests: 1,
              prompt_tokens: 0,
              completion_tokens: 0,
              errors: 0,
              updated_at: updatedAt,
            };
            clientKeyUsageDaily.set(key, created);
            return { requests: 1 };
          }
          if (!hasLimit || existing.requests < dailyLimit) {
            existing.requests += 1;
            existing.updated_at = updatedAt;
            return { requests: existing.requests };
          }
          return null;
        }

        // Vertex bridge compatibility queries
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM user_vertex_bridges WHERE user_id = ?')) {
          let cnt = 0;
          for (const row of bridges.values()) {
            if (row.user_id === a[0]) cnt += 1;
          }
          return { cnt };
        }
        if (q.startsWith('SELECT * FROM user_vertex_bridges WHERE id = ?')) {
          const row = bridges.get(a[0]);
          return row ? { ...row } : null;
        }
        if (q.startsWith('SELECT * FROM user_vertex_bridges WHERE token_hash = ?')) {
          for (const row of bridges.values()) {
            if (row.token_hash === a[0]) return { ...row };
          }
          return null;
        }
        if (
          q.startsWith('INSERT INTO user_vertex_bridge_usage_daily') &&
          q.includes('RETURNING requests')
        ) {
          const [bridgeId, day, updatedAt, dailyLimit] = a;
          const key = `${bridgeId}|${day}`;
          const existing = bridgeUsageDaily.get(key);
          if (!existing) {
            if (dailyLimit <= 0) return null;
            bridgeUsageDaily.set(key, {
              bridge_id: bridgeId,
              day,
              requests: 1,
              prompt_tokens: 0,
              completion_tokens: 0,
              errors: 0,
              updated_at: updatedAt,
            });
            return { requests: 1 };
          }
          if (existing.requests < dailyLimit) {
            existing.requests += 1;
            existing.updated_at = updatedAt;
            return { requests: existing.requests };
          }
          return null;
        }

        throw new Error(`Unhandled mock DB first() SQL: ${q}`);
      },
      async all() {
        const a = this._args;

        if (q.includes('FROM ai_client_keys k LEFT JOIN ai_client_key_usage_daily u')) {
          const day = a[0];
          const results = Array.from(clientKeys.values())
            .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))
            .map((k) => {
              const u = clientKeyUsageDaily.get(`${k.id}|${day}`);
              return {
                ...k,
                today_requests: u?.requests || 0,
                today_prompt_tokens: u?.prompt_tokens || 0,
                today_completion_tokens: u?.completion_tokens || 0,
                today_errors: u?.errors || 0,
              };
            });
          return { results };
        }
        if (q.includes('FROM ai_provider_profiles WHERE enabled = 1')) {
          let list = Array.from(providerMap.values()).filter((p) => Number(p.enabled) === 1);
          if (q.includes("role = 'primary'")) {
            list = list.filter((p) => p.role === 'primary');
          } else if (q.includes("role IN ('primary', 'fallback')")) {
            list = list.filter((p) => p.role === 'primary' || p.role === 'fallback');
          }
          return { results: list.map((p) => ({ ...p })) };
        }
        if (q.includes('FROM ai_provider_usage_daily WHERE day = ?')) {
          const day = a[0];
          const results = [];
          for (const row of providerUsageDaily.values()) {
            if (row.day === day) results.push({ ...row });
          }
          return { results };
        }
        throw new Error(`Unhandled mock DB all() SQL: ${q}`);
      },
      async run() {
        const a = this._args;

        if (q.startsWith('INSERT INTO ai_client_keys')) {
          const hasAllowedModels = q.includes('allowed_models_json');
          const id = a[0];
          const name = a[1];
          const owner_email = a[2];
          const note = a[3];
          const token_hash = a[4];
          const token_hint = a[5];
          const daily_limit = a[6];
          const allow_model_override = a[7];
          const allowed_models_json = hasAllowedModels ? a[8] : null;
          const offset = hasAllowedModels ? 1 : 0;
          const expires_at = a[8 + offset];
          const created_by = a[9 + offset];
          const created_at = a[10 + offset];
          const updated_at = a[11 + offset];
          clientKeys.set(id, {
            id,
            name,
            owner_email,
            note,
            token_hash,
            token_hint,
            daily_limit,
            allow_model_override,
            allowed_models_json,
            enabled: 1,
            disabled_reason: null,
            expires_at,
            last_status: 'unknown',
            last_error: null,
            last_used_at: null,
            total_requests: 0,
            total_prompt_tokens: 0,
            total_completion_tokens: 0,
            created_by,
            created_at,
            updated_at,
          });
          return { meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE ai_client_keys SET name = ?')) {
          const hasAllowedModels = q.includes('allowed_models_json');
          const name = a[0];
          const owner_email = a[1];
          const note = a[2];
          const daily_limit = a[3];
          const allow_model_override = a[4];
          const allowed_models_json = hasAllowedModels ? a[5] : undefined;
          const offset = hasAllowedModels ? 1 : 0;
          const enabled = a[5 + offset];
          const disabled_reason = a[6 + offset];
          const expires_at = a[7 + offset];
          const updated_at = a[8 + offset];
          const id = a[9 + offset];
          const row = clientKeys.get(id);
          if (row) {
            Object.assign(row, {
              name,
              owner_email,
              note,
              daily_limit,
              allow_model_override,
              ...(hasAllowedModels ? { allowed_models_json } : {}),
              enabled,
              disabled_reason,
              expires_at,
              updated_at,
            });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (q.startsWith('UPDATE ai_client_keys SET token_hash = ?')) {
          const [token_hash, token_hint, updated_at, id] = a;
          const row = clientKeys.get(id);
          if (row) {
            row.token_hash = token_hash;
            row.token_hint = token_hint;
            row.updated_at = updated_at;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (q.startsWith('UPDATE ai_client_key_usage_daily SET prompt_tokens =')) {
          const [pTokens, cTokens, updatedAt, keyId, day] = a;
          const row = clientKeyUsageDaily.get(`${keyId}|${day}`);
          if (row) {
            row.prompt_tokens += pTokens;
            row.completion_tokens += cTokens;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith('UPDATE ai_client_key_usage_daily SET requests = MAX(0, requests - 1)')) {
          const [updatedAt, keyId, day] = a;
          const row = clientKeyUsageDaily.get(`${keyId}|${day}`);
          if (row) {
            row.requests = Math.max(0, row.requests - 1);
            row.errors += 1;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith('UPDATE ai_client_keys SET total_requests =')) {
          const [pTokens, cTokens, lastUsedAt, updatedAt, id] = a;
          const row = clientKeys.get(id);
          if (row) {
            row.total_requests += 1;
            row.total_prompt_tokens += pTokens;
            row.total_completion_tokens += cTokens;
            row.last_status = 'ok';
            row.last_error = null;
            row.last_used_at = lastUsedAt;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith("UPDATE ai_client_keys SET last_status = 'error'")) {
          const [lastError, lastUsedAt, updatedAt, id] = a;
          const row = clientKeys.get(id);
          if (row) {
            row.last_status = 'error';
            row.last_error = lastError;
            row.last_used_at = lastUsedAt;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith('DELETE FROM ai_client_key_usage_daily WHERE key_id = ?')) {
          let changes = 0;
          for (const key of Array.from(clientKeyUsageDaily.keys())) {
            if (key.startsWith(`${a[0]}|`)) {
              clientKeyUsageDaily.delete(key);
              changes += 1;
            }
          }
          return { meta: { changes } };
        }
        if (q.startsWith('DELETE FROM ai_client_keys WHERE id = ?')) {
          const deleted = clientKeys.delete(a[0]);
          return { meta: { changes: deleted ? 1 : 0 } };
        }

        // Provider telemetry updates (non-fatal in ai-gateway)
        if (
          q.startsWith('UPDATE ai_provider_profiles') ||
          q.startsWith('INSERT INTO ai_provider_usage_daily')
        ) {
          return { meta: { changes: 1 } };
        }

        // Vertex bridge compatibility writes
        if (q.startsWith('INSERT INTO user_vertex_bridges')) {
          const [
            id,
            user_id,
            name,
            project_id,
            location,
            base_url,
            default_model,
            sa_json_enc,
            token_hash,
            token_hint,
            daily_limit,
            created_at,
            updated_at,
          ] = a;
          bridges.set(id, {
            id,
            user_id,
            name,
            project_id,
            location,
            base_url,
            default_model,
            sa_json_enc,
            token_hash,
            token_hint,
            daily_limit,
            enabled: 1,
            disabled_reason: null,
            last_status: 'ok',
            last_error: null,
            last_used_at: null,
            total_requests: 0,
            total_prompt_tokens: 0,
            total_completion_tokens: 0,
            created_at,
            updated_at,
          });
          return { meta: { changes: 1 } };
        }
        if (
          q.startsWith('UPDATE user_vertex_bridge_usage_daily') ||
          q.startsWith('UPDATE user_vertex_bridges')
        ) {
          return { meta: { changes: 1 } };
        }

        throw new Error(`Unhandled mock DB run() SQL: ${q}`);
      },
    };
  }

  return {
    prepare,
    _clientKeys: clientKeys,
    _clientKeyUsageDaily: clientKeyUsageDaily,
    _providers: providerMap,
    _bridges: bridges,
  };
}

async function makeSessionCookie(userId, secret) {
  const token = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: userId, exp: Date.now() + 60_000 },
    secret,
  );
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

async function setupBaseEnv() {
  const secretEnv = {
    SESSION_SECRET: 'test-session-secret-team-keys',
    AI_KEY_ENCRYPTION_SECRET: 'test-enc-secret-team-keys',
    ADMIN_EMAIL: 'admin@example.com',
  };
  const primaryEnc = await encryptSecret('sk-upstream-primary-secret-key', secretEnv);
  const fallbackEnc = await encryptSecret('sk-upstream-fallback-secret-key', secretEnv);
  const now = new Date().toISOString();

  const db = createMockDb({
    users: [
      { id: 'usr_admin', email: 'admin@example.com', name: 'Admin', avatar_url: null },
      { id: 'usr_member', email: 'member@example.com', name: 'Member', avatar_url: null },
    ],
    providers: [
      {
        id: 'prov_primary_1',
        name: '主力通道·上海',
        provider_type: 'google_aistudio',
        base_url: 'https://primary.example.com/v1',
        api_key_enc: primaryEnc,
        key_hint: 'sk-u...tkey',
        default_model: 'gemini-2.5-flash',
        role: 'primary',
        enabled: 1,
        allow_model_override: 0,
        available_models_json: JSON.stringify(['gemini-2.5-flash', 'gemini-2.5-pro']),
        created_at: now,
        updated_at: now,
      },
      {
        id: 'prov_fallback_1',
        name: '备用兜底·DeepSeek',
        provider_type: 'deepseek',
        base_url: 'https://fallback.example.com/v1',
        api_key_enc: fallbackEnc,
        key_hint: 'sk-f...tkey',
        default_model: 'deepseek-chat',
        role: 'fallback',
        enabled: 1,
        allow_model_override: 0,
        available_models_json: JSON.stringify(['deepseek-chat']),
        created_at: now,
        updated_at: now,
      },
    ],
  });

  const env = { ...secretEnv, DB: db };
  const adminCookie = await makeSessionCookie('usr_admin', env.SESSION_SECRET);
  const memberCookie = await makeSessionCookie('usr_member', env.SESSION_SECRET);
  return { env, db, adminCookie, memberCookie };
}

test('Team Client Keys: auth boundaries (401/403), creation, anti-leakage & input validation', async () => {
  const { env, db, adminCookie, memberCookie } = await setupBaseEnv();

  // 1. Unauthenticated -> 401
  const unauthGet = await adminListClientKeys({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys'),
    env,
  });
  assert.equal(unauthGet.status, 401);

  const unauthPost = await adminCreateClientKey({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice' }),
    }),
    env,
  });
  assert.equal(unauthPost.status, 401);

  // 2. Non-admin -> 403
  const nonAdminGet = await adminListClientKeys({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
      headers: { Cookie: memberCookie },
    }),
    env,
  });
  assert.equal(nonAdminGet.status, 403);

  const nonAdminPatch = await adminPatchClientKey({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys/ck_1', {
      method: 'PATCH',
      headers: { Cookie: memberCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    }),
    env,
    params: { id: 'ck_1' },
  });
  assert.equal(nonAdminPatch.status, 403);

  const nonAdminDel = await adminDeleteClientKey({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys/ck_1', {
      method: 'DELETE',
      headers: { Cookie: memberCookie },
    }),
    env,
    params: { id: 'ck_1' },
  });
  assert.equal(nonAdminDel.status, 403);

  const nonAdminRot = await adminRotateClientKey({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys/ck_1/rotate', {
      method: 'POST',
      headers: { Cookie: memberCookie },
    }),
    env,
    params: { id: 'ck_1' },
  });
  assert.equal(nonAdminRot.status, 403);

  // 3. Invalid dailyLimit & expiresAt -> 400
  for (const badBody of [
    { name: 'BadLimitNeg', dailyLimit: -1 },
    { name: 'BadLimitHuge', dailyLimit: 100001 },
    { name: 'BadLimitStr', dailyLimit: 'abc' },
    { name: 'BadDate1', expiresAt: '2026-02-30' },
    { name: 'BadDate2', expiresAt: 'not-a-date' },
  ]) {
    const r = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(badBody),
      }),
      env,
    });
    assert.equal(r.status, 400, `Expected 400 for ${JSON.stringify(badBody)}`);
  }

  // 4. Valid creation -> 201, sk-sn-team- prefix, D1 stores hash only, GET/PATCH never leak plaintext or token_hash
  const createRes = await adminCreateClientKey({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '张三（研发部）',
        ownerEmail: 'zhangsan@example.com',
        note: 'Cursor 专用',
        dailyLimit: 200,
      }),
    }),
    env,
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(created.apiKey.startsWith('sk-sn-team-'));
  assert.equal(created.baseUrl, 'https://solaris-sub.xyz/api/v1');
  assert.equal(created.key.token_hash, undefined);

  const dbRow = db._clientKeys.get(created.key.id);
  assert.ok(dbRow);
  assert.notEqual(dbRow.token_hash, created.apiKey);
  assert.equal(dbRow.token_hash.length, 64);

  const listRes = await adminListClientKeys({
    request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
      headers: { Cookie: adminCookie },
    }),
    env,
  });
  assert.equal(listRes.status, 200);
  const listRaw = await listRes.text();
  assert.ok(!listRaw.includes(created.apiKey), 'GET list leaked plaintext apiKey');
  assert.ok(!listRaw.includes(dbRow.token_hash), 'GET list leaked token_hash');

  const patchRes = await adminPatchClientKey({
    request: new Request(`https://solaris-sub.xyz/api/admin/client-keys/${created.key.id}`, {
      method: 'PATCH',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Cursor + Cherry Studio' }),
    }),
    env,
    params: { id: created.key.id },
  });
  assert.equal(patchRes.status, 200);
  const patchRaw = await patchRes.text();
  assert.ok(!patchRaw.includes(created.apiKey), 'PATCH leaked plaintext apiKey');
  assert.ok(!patchRaw.includes(dbRow.token_hash), 'PATCH leaked token_hash');
});

test('Team Client Keys: instant offboarding disable, multi-member isolation, expiry & Chinese header safety', async () => {
  const { env, adminCookie } = await setupBaseEnv();
  const pendingWaitUntils = [];
  const waitUntil = (p) => pendingWaitUntils.push(Promise.resolve(p));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const parsed = JSON.parse(String(init.body || '{}'));
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-team-1',
        model: parsed.model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'OK' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    // Create Member A (Chinese name) and Member B
    const resA = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '张三（离职测试）', dailyLimit: 50 }),
      }),
      env,
    });
    const dataA = await resA.json();

    const resB = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '李四（在职成员）', dailyLimit: 50 }),
      }),
      env,
    });
    const dataB = await resB.json();

    // Member A works initially (verifies Chinese member + Chinese provider names produce pure ASCII headers)
    const okA = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${dataA.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(okA.status, 200);
    assert.equal(okA.headers.get('X-Solaris-Key-Scope'), 'team');
    assert.equal(okA.headers.get('X-Solaris-Provider'), 'google_aistudio');
    assert.equal(okA.headers.get('X-Solaris-Provider-Id'), 'prov_primary_1');

    // Disable Member A -> 403 key_disabled on chat & models; Member B still 200
    const disRes = await adminPatchClientKey({
      request: new Request(`https://solaris-sub.xyz/api/admin/client-keys/${dataA.key.id}`, {
        method: 'PATCH',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false, disabledReason: '员工已离职' }),
      }),
      env,
      params: { id: dataA.key.id },
    });
    assert.equal(disRes.status, 200);

    const blockedChatA = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${dataA.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(blockedChatA.status, 403);
    const blockedChatAJson = await blockedChatA.json();
    assert.equal(blockedChatAJson.error.code, 'key_disabled');
    assert.equal(blockedChatAJson.error.message, '员工已离职');

    const blockedModelsA = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${dataA.apiKey}` },
      }),
      env,
    });
    assert.equal(blockedModelsA.status, 403);
    assert.equal((await blockedModelsA.json()).error.code, 'key_disabled');

    // Member B unaffected -> 200 on both
    const okChatB = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${dataB.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(okChatB.status, 200);

    const okModelsB = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${dataB.apiKey}` },
      }),
      env,
    });
    assert.equal(okModelsB.status, 200);

    // Re-enable Member A -> restores 200 and clears disabledReason
    const reEnableRes = await adminPatchClientKey({
      request: new Request(`https://solaris-sub.xyz/api/admin/client-keys/${dataA.key.id}`, {
        method: 'PATCH',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      }),
      env,
      params: { id: dataA.key.id },
    });
    assert.equal(reEnableRes.status, 200);
    assert.equal((await reEnableRes.json()).key.disabledReason, null);

    const restoredA = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${dataA.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'back' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(restoredA.status, 200);

    // Past expiry date -> 403 key_expired
    const expiredCreate = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Expired Member', expiresAt: '2020-01-01' }),
      }),
      env,
    });
    const expiredData = await expiredCreate.json();
    assert.equal(expiredData.key.expiresAt, '2020-01-01T23:59:59.999Z');
    assert.equal(expiredData.key.isExpired, true);

    const expRes = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${expiredData.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(expRes.status, 403);
    assert.equal((await expRes.json()).error.code, 'key_expired');

    // Today YYYY-MM-DD normalized to T23:59:59.999Z remains valid
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayCreate = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Today Valid Member', expiresAt: todayStr }),
      }),
      env,
    });
    const todayData = await todayCreate.json();
    assert.equal(todayData.key.expiresAt, `${todayStr}T23:59:59.999Z`);
    assert.equal(todayData.key.isExpired, false);

    const todayChat = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${todayData.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(todayChat.status, 200);

    await Promise.all(pendingWaitUntils);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Team Client Keys: dailyLimit atomic 429, rollback on failure, unlimited (0), rotate & physical delete', async () => {
  const { env, db, adminCookie } = await setupBaseEnv();
  const pendingWaitUntils = [];
  const waitUntil = (p) => pendingWaitUntils.push(Promise.resolve(p));

  let failUpstream = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (failUpstream) {
      return new Response(JSON.stringify({ error: { message: 'Upstream 500' } }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const parsed = JSON.parse(String(init.body || '{}'));
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-lim',
        model: parsed.model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'OK' } }],
        usage: { prompt_tokens: 8, completion_tokens: 4 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    // 1. dailyLimit = 2
    const cRes = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Limited Member', dailyLimit: 2 }),
      }),
      env,
    });
    const { key: limKey, apiKey: limToken } = await cRes.json();

    // Upstream failure rolls back reserved quota and increments errors
    failUpstream = true;
    const failRes = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${limToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'fail' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(failRes.status, 500);
    await Promise.all(pendingWaitUntils.splice(0));

    const today = new Date().toISOString().slice(0, 10);
    const afterFailUsage = db._clientKeyUsageDaily.get(`${limKey.id}|${today}`);
    assert.equal(afterFailUsage.requests, 0);
    assert.equal(afterFailUsage.errors, 1);

    // Now succeed twice -> 3rd call hits 429
    failUpstream = false;
    for (let i = 0; i < 2; i += 1) {
      const r = await v1ChatPost({
        request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${limToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: `ok ${i}` }] }),
        }),
        env,
        waitUntil,
      });
      assert.equal(r.status, 200);
    }
    const r3 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${limToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'over' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(r3.status, 429);
    assert.equal((await r3.json()).error.code, 'daily_limit_exceeded');

    // 2. dailyLimit = 0 (unlimited)
    const uRes = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Unlimited Member', dailyLimit: 0 }),
      }),
      env,
    });
    const { key: unlimKey, apiKey: unlimToken } = await uRes.json();

    for (let i = 0; i < 4; i += 1) {
      const r = await v1ChatPost({
        request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${unlimToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: `unlim ${i}` }] }),
        }),
        env,
        waitUntil,
      });
      assert.equal(r.status, 200);
    }
    await Promise.all(pendingWaitUntils.splice(0));
    const unlimDaily = db._clientKeyUsageDaily.get(`${unlimKey.id}|${today}`);
    assert.equal(unlimDaily.requests, 4);
    assert.equal(db._clientKeys.get(unlimKey.id).total_requests, 4);

    // 3. Rotate -> old key 401, new key 200
    const rotRes = await adminRotateClientKey({
      request: new Request(`https://solaris-sub.xyz/api/admin/client-keys/${unlimKey.id}/rotate`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      }),
      env,
      params: { id: unlimKey.id },
    });
    assert.equal(rotRes.status, 200);
    const { apiKey: rotatedToken } = await rotRes.json();
    assert.ok(rotatedToken.startsWith('sk-sn-team-'));
    assert.notEqual(rotatedToken, unlimToken);

    const oldAuthRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${unlimToken}` },
      }),
      env,
    });
    assert.equal(oldAuthRes.status, 401);

    const newAuthRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${rotatedToken}` },
      }),
      env,
    });
    assert.equal(newAuthRes.status, 200);

    // 4. Physical delete -> clears key and daily usage, immediately 401
    const delRes = await adminDeleteClientKey({
      request: new Request(`https://solaris-sub.xyz/api/admin/client-keys/${unlimKey.id}`, {
        method: 'DELETE',
        headers: { Cookie: adminCookie },
      }),
      env,
      params: { id: unlimKey.id },
    });
    assert.equal(delRes.status, 200);
    assert.equal(db._clientKeys.has(unlimKey.id), false);
    assert.equal(db._clientKeyUsageDaily.has(`${unlimKey.id}|${today}`), false);

    const afterDelRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${rotatedToken}` },
      }),
      env,
    });
    assert.equal(afterDelRes.status, 401);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Team Client Keys: model takeover vs override, failover safety & SSE stream usage accounting', async () => {
  const { env, db, adminCookie } = await setupBaseEnv();
  const pendingWaitUntils = [];
  const waitUntil = (p) => pendingWaitUntils.push(Promise.resolve(p));

  const seenCalls = [];
  let forcePrimary429 = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    const body = JSON.parse(String(init.body || '{}'));
    seenCalls.push({ url: urlStr, model: body.model, stream: Boolean(body.stream) });

    if (forcePrimary429 && urlStr.includes('primary.example.com')) {
      return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (body.stream === true) {
      const sse = [
        'data: {"id":"cmpl-sse","choices":[{"delta":{"content":"Hello "}}]}\n\n',
        'data: {"id":"cmpl-sse","choices":[{"delta":{"content":"Team"}}],"usage":{"prompt_tokens":21,"completion_tokens":13}}\n\n',
        'data: [DONE]\n\n',
      ].join('');
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sse));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }

    return new Response(
      JSON.stringify({
        id: 'chatcmpl-route',
        model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content: `from ${body.model}` } }],
        usage: { prompt_tokens: 12, completion_tokens: 6 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    // 1. allowModelOverride = false -> ignores gpt-999, uses primary default_model
    const k1Res = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Takeover Member', allowModelOverride: false }),
      }),
      env,
    });
    const { apiKey: takeoverToken } = await k1Res.json();

    const r1 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${takeoverToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-999', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(r1.status, 200);
    assert.equal(seenCalls[0].model, 'gemini-2.5-flash');

    // 2. allowModelOverride = true -> primary gets requested model, /models includes available_models_json
    const k2Res = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Override Member', allowModelOverride: true }),
      }),
      env,
    });
    const { key: overrideKey, apiKey: overrideToken } = await k2Res.json();

    const modelsRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${overrideToken}` },
      }),
      env,
    });
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.ok(modelsJson.data.some((m) => m.id === 'gemini-2.5-pro'));

    const r2 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${overrideToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-pro', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(r2.status, 200);
    assert.equal(seenCalls[1].model, 'gemini-2.5-pro');

    // 3. Primary 429 failover -> fallback MUST force fallback default_model ('deepseek-chat')
    forcePrimary429 = true;
    const r3 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${overrideToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-pro', messages: [{ role: 'user', content: 'failover' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(r3.status, 200);
    assert.equal(r3.headers.get('X-Solaris-Failover'), 'true');
    assert.equal(r3.headers.get('X-Solaris-Provider'), 'deepseek');
    assert.equal(seenCalls[2].url.includes('primary.example.com'), true);
    assert.equal(seenCalls[2].model, 'gemini-2.5-pro');
    assert.equal(seenCalls[3].url.includes('fallback.example.com'), true);
    assert.equal(seenCalls[3].model, 'deepseek-chat');

    // 4. SSE streaming passthrough & usage accounting
    forcePrimary429 = false;
    const sseRes = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${overrideToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-2.5-pro',
          stream: true,
          messages: [{ role: 'user', content: 'stream me' }],
        }),
      }),
      env,
      waitUntil,
    });
    assert.equal(sseRes.status, 200);
    assert.equal(sseRes.headers.get('X-Solaris-Key-Scope'), 'team');
    const sseText = await sseRes.text();
    assert.ok(sseText.includes('Hello '));
    assert.ok(sseText.includes('Team'));
    assert.ok(sseText.includes('[DONE]'));

    await Promise.all(pendingWaitUntils.splice(0));
    const today = new Date().toISOString().slice(0, 10);
    const daily = db._clientKeyUsageDaily.get(`${overrideKey.id}|${today}`);
    // 2 non-stream (12+6 each) + 1 stream (21+13) = 45 prompt, 25 completion, 3 requests
    assert.equal(daily.requests, 3);
    assert.equal(daily.prompt_tokens, 45);
    assert.equal(daily.completion_tokens, 25);
    assert.equal(db._clientKeys.get(overrideKey.id).total_requests, 3);
    assert.equal(db._clientKeys.get(overrideKey.id).total_prompt_tokens, 45);
    assert.equal(db._clientKeys.get(overrideKey.id).total_completion_tokens, 25);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Backward compatibility: non-team sk-sn-... token still routes to Vertex Bridge on /api/v1', async () => {
  clearVertexSaTokenCache();
  const { env, memberCookie } = await setupBaseEnv();
  const { saJson } = await createTestServiceAccount('compat-gcp-proj');
  const pendingWaitUntils = [];
  const waitUntil = (p) => pendingWaitUntils.push(Promise.resolve(p));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'ya29.compat-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.includes('/endpoints/openapi/chat/completions')) {
      const body = JSON.parse(String(init.body || '{}'));
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-vb-compat',
          model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'Vertex Bridge OK' } }],
          usage: { prompt_tokens: 5, completion_tokens: 3 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  try {
    const bRes = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: memberCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Compat Bridge',
          baseUrl: 'https://aiplatform.googleapis.com',
          defaultModel: 'gemini-2.5-flash',
          saJson,
        }),
      }),
      env,
    });
    assert.equal(bRes.status, 201);
    const { apiKey: vbKey } = await bRes.json();
    assert.ok(vbKey.startsWith('sk-sn-'));
    assert.ok(!vbKey.startsWith('sk-sn-team-'));

    const mRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${vbKey}` },
      }),
      env,
    });
    assert.equal(mRes.status, 200);
    assert.equal(mRes.headers.get('X-Solaris-Key-Scope'), null);

    const cRes = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${vbKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(cRes.status, 200);
    assert.equal(cRes.headers.get('X-Solaris-Bridge-Project'), 'compat-gcp-proj');
    assert.equal(cRes.headers.get('X-Solaris-Key-Scope'), null);
    await Promise.all(pendingWaitUntils.splice(0));
  } finally {
    globalThis.fetch = origFetch;
  }
});
