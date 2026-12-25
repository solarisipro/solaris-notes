import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { SESSION_COOKIE_NAME, SESSION_TOKEN_VERSION, signToken } from '../functions/_lib/auth.js';
import { encryptSecret } from '../functions/_lib/ai-crypto.js';
import { clearVertexSaTokenCache } from '../functions/_lib/vertex-sa-auth.js';
import { onRequestPost as userCreateBridge } from '../functions/api/user/vertex-bridges.js';
import { onRequestPatch as userPatchBridge } from '../functions/api/user/vertex-bridges/[id].js';
import { onRequestGet as adminListBridges } from '../functions/api/admin/vertex-bridges.js';
import { onRequestPatch as adminPatchBridge } from '../functions/api/admin/vertex-bridges/[id].js';
import { onRequestPost as adminCreateClientKey } from '../functions/api/admin/client-keys.js';
import { onRequestPatch as adminPatchClientKey } from '../functions/api/admin/client-keys/[id].js';
import { onRequestGet as v1ModelsGet } from '../functions/api/v1/models.js';
import { onRequestPost as v1ChatPost } from '../functions/api/v1/chat/completions.js';

function createRealSqliteD1() {
  const db = new DatabaseSync(':memory:');
  const migDir = path.resolve(process.cwd(), 'migrations');
  for (const file of [
    '0001_init.sql',
    '0004_ai_providers.sql',
    '0005_ai_model_passthrough.sql',
    '0006_ai_pool_usage_models.sql',
    '0007_user_vertex_bridges.sql',
    '0008_ai_client_keys.sql',
    '0012_ai_budget_guard.sql',
    '0013_bridge_team_pool_and_key_models.sql',
  ]) {
    db.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
  }

  return {
    raw: db,
    prepare(sql) {
      let args = [];
      return {
        bind(...params) {
          args = params.map((v) => (v === undefined ? null : v));
          return this;
        },
        async first() {
          const stmt = db.prepare(sql);
          return stmt.get(...args) || null;
        },
        async all() {
          const stmt = db.prepare(sql);
          return { results: stmt.all(...args) };
        },
        async run() {
          const stmt = db.prepare(sql);
          const info = stmt.run(...args);
          return { meta: { changes: Number(info.changes || 0) } };
        },
      };
    },
  };
}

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

async function createTestSa(projectId) {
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
  return JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    private_key_id: `kid-${projectId}`,
    private_key: arrayBufferToPem(pkcs8, 'PRIVATE KEY'),
    client_email: `gw@${projectId}.iam.gserviceaccount.com`,
    token_uri: 'https://oauth2.googleapis.com/token',
  });
}

async function makeSessionCookie(userId, env) {
  const token = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: userId, exp: Date.now() + 3600 * 1000 },
    env.SESSION_SECRET,
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

test('shared employee Vertex bridges join team pool with balancing, 429 cooldown failover, L2 fallback, and unshare', async () => {
  clearVertexSaTokenCache();
  const d1 = createRealSqliteD1();
  const env = {
    DB: d1,
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    AI_ENCRYPTION_KEY: 'test-encryption-key-0123456789abcdef',
    ADMIN_EMAIL: 'admin@solaris-sub.xyz',
  };
  const now = new Date().toISOString();
  for (const [id, email, name] of [
    ['u_admin', 'admin@solaris-sub.xyz', 'Admin'],
    ['u_emp1', 'emp1@company.test', 'Emp One'],
    ['u_emp2', 'emp2@company.test', 'Emp Two'],
  ]) {
    d1.raw
      .prepare('INSERT INTO users (id, email, name, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, email, name, '', now, now);
  }

  // Add company fallback profile in ai_provider_profiles
  const fallbackEnc = await encryptSecret('sk-fallback-key', env);
  d1.raw
    .prepare(
      `INSERT INTO ai_provider_profiles (
         id, name, provider_type, base_url, api_key_enc, key_hint, default_model,
         role, enabled, last_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'ok', ?, ?)`,
    )
    .run(
      'prov_company_fb',
      'Company Paid Fallback',
      'openai',
      'https://api.openai.com/v1',
      fallbackEnc,
      'sk-...key',
      'gpt-4o-mini',
      'fallback',
      now,
      now,
    );

  const adminCookie = await makeSessionCookie('u_admin', env);
  const emp1Cookie = await makeSessionCookie('u_emp1', env);
  const emp2Cookie = await makeSessionCookie('u_emp2', env);
  const sa1 = await createTestSa('emp-proj-1');
  const sa2 = await createTestSa('emp-proj-2');

  const pending = [];
  const waitUntil = (p) => pending.push(p);

  const hitOrder = [];
  let emp1Mode = 200;
  let emp2Mode = 200;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      const bodyStr = String(init.body || '');
      const assertion = new URLSearchParams(bodyStr).get('assertion') || '';
      const claims = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString('utf8'));
      const proj = claims.iss.includes('emp-proj-1') ? 'emp-proj-1' : 'emp-proj-2';
      return new Response(JSON.stringify({ access_token: `tok-${proj}`, expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/projects/emp-proj-1/')) {
      hitOrder.push('emp-proj-1');
      if (emp1Mode === 429) {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          id: 'c1',
          model: 'gemini-2.5-flash',
          choices: [{ message: { role: 'assistant', content: 'from-emp1' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/projects/emp-proj-2/')) {
      hitOrder.push('emp-proj-2');
      if (emp2Mode === 429) {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          id: 'c2',
          model: 'gemini-2.5-flash',
          choices: [{ message: { role: 'assistant', content: 'from-emp2' } }],
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('api.openai.com/v1/chat/completions')) {
      hitOrder.push('company-fb');
      return new Response(
        JSON.stringify({
          id: 'cfb',
          model: 'gpt-4o-mini',
          choices: [{ message: { role: 'assistant', content: 'from-fallback' } }],
          usage: { prompt_tokens: 20, completion_tokens: 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch URL: ${u}`);
  };

  try {
    // 1. Emp 1 creates bridge already shared to pool
    const b1Res = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: emp1Cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Emp1 GCP',
          defaultModel: 'gemini-2.5-flash',
          saJson: sa1,
          sharedToPool: true,
        }),
      }),
      env,
    });
    assert.equal(b1Res.status, 201);
    const b1Data = await b1Res.json();
    assert.equal(b1Data.bridge.sharedToPool, true);

    // 2. Emp 2 creates bridge private first, then shares via PATCH
    const b2Res = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: emp2Cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Emp2 GCP',
          defaultModel: 'gemini-2.5-flash',
          saJson: sa2,
          sharedToPool: false,
        }),
      }),
      env,
    });
    assert.equal(b2Res.status, 201);
    const b2Data = await b2Res.json();
    assert.equal(b2Data.bridge.sharedToPool, false);

    const shareRes = await userPatchBridge({
      request: new Request(`https://solaris-sub.xyz/api/user/vertex-bridges/${b2Data.bridge.id}`, {
        method: 'PATCH',
        headers: { Cookie: emp2Cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sharedToPool: true }),
      }),
      env,
      params: { id: b2Data.bridge.id },
    });
    assert.equal(shareRes.status, 200);
    assert.equal((await shareRes.json()).bridge.sharedToPool, true);

    // Admin sees sharedBridges = 2
    const admList = await adminListBridges({
      request: new Request('https://solaris-sub.xyz/api/admin/vertex-bridges', {
        headers: { Cookie: adminCookie },
      }),
      env,
    });
    assert.equal(admList.status, 200);
    const admJson = await admList.json();
    assert.equal(admJson.summary.sharedBridges, 2);

    // 3. Issue team key for QA member with model allowlist
    const tkRes = await adminCreateClientKey({
      request: new Request('https://solaris-sub.xyz/api/admin/client-keys', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'QA Alice',
          ownerEmail: 'alice@company.test',
          dailyLimit: 20,
          allowedModels: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
        }),
      }),
      env,
    });
    assert.equal(tkRes.status, 201);
    const tkData = await tkRes.json();
    assert.deepEqual(tkData.key.allowedModels, ['gemini-2.5-flash', 'gemini-2.5-flash-lite']);

    // /api/v1/models returns ONLY allowedModels
    const modelsRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${tkData.apiKey}` },
      }),
      env,
    });
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.deepEqual(
      modelsJson.data.map((m) => m.id),
      ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    );

    // Disallowed model returns 403 WITHOUT consuming daily quota
    const forbidRes = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tkData.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-pro', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(forbidRes.status, 403);
    assert.equal((await forbidRes.json()).error.code, 'model_not_allowed');
    const usageRowAfter403 = d1.raw
      .prepare('SELECT requests FROM ai_client_key_usage_daily WHERE key_id = ?')
      .get(tkData.key.id);
    assert.equal(usageRowAfter403, undefined);

    // 4. Two allowed requests balance across emp1 and emp2 (least today_requests)
    const r1 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tkData.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: '1' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(r1.status, 200);
    await Promise.all(pending.splice(0));

    const r2 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tkData.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: '2' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(r2.status, 200);
    await Promise.all(pending.splice(0));

    assert.equal(new Set(hitOrder.slice(0, 2)).size, 2);
    const bridgeUsage = d1.raw.prepare('SELECT bridge_id, requests FROM user_vertex_bridge_usage_daily').all();
    assert.equal(bridgeUsage.length, 2);
    assert.equal(bridgeUsage[0].requests, 1);
    assert.equal(bridgeUsage[1].requests, 1);

    // 5. Both employee bridges return 429 -> seamlessly spills over to company fallback
    emp1Mode = 429;
    emp2Mode = 429;
    const r3 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tkData.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: '3' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(r3.status, 200);
    assert.equal((await r3.json()).choices[0].message.content, 'from-fallback');
    await Promise.all(pending.splice(0));

    // Both employee bridges now have pool_cooldown_until set
    const cooldownRows = d1.raw
      .prepare('SELECT id, pool_cooldown_until FROM user_vertex_bridges')
      .all();
    for (const row of cooldownRows) {
      assert.ok(row.pool_cooldown_until);
    }

    // 6. Admin removes emp1 from team pool; personal sk-sn-... key still works
    const unshareAdm = await adminPatchBridge({
      request: new Request(`https://solaris-sub.xyz/api/admin/vertex-bridges/${b1Data.bridge.id}`, {
        method: 'PATCH',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sharedToPool: false }),
      }),
      env,
      params: { id: b1Data.bridge.id },
    });
    assert.equal(unshareAdm.status, 200);
    assert.equal((await unshareAdm.json()).bridge.sharedToPool, false);

    emp1Mode = 200;
    const personalRes = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${b1Data.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'mine' }] }),
      }),
      env,
      waitUntil,
    });
    assert.equal(personalRes.status, 200);
    assert.equal((await personalRes.json()).choices[0].message.content, 'from-emp1');

    // Patch client key allowedModels to allow gemini-2.5-pro
    const patchKeyRes = await adminPatchClientKey({
      request: new Request(`https://solaris-sub.xyz/api/admin/client-keys/${tkData.key.id}`, {
        method: 'PATCH',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowedModels: ['gemini-2.5-pro'] }),
      }),
      env,
      params: { id: tkData.key.id },
    });
    assert.equal(patchKeyRes.status, 200);
    assert.deepEqual((await patchKeyRes.json()).key.allowedModels, ['gemini-2.5-pro']);
  } finally {
    globalThis.fetch = origFetch;
    d1.raw.close();
  }
});
