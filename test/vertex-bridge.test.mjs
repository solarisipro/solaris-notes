import test from 'node:test';
import assert from 'node:assert/strict';

import { signToken, SESSION_COOKIE_NAME, SESSION_TOKEN_VERSION } from '../functions/_lib/auth.js';
import { clearVertexSaTokenCache } from '../functions/_lib/vertex-sa-auth.js';
import {
  onRequestGet as userListBridges,
  onRequestPost as userCreateBridge,
} from '../functions/api/user/vertex-bridges.js';
import { onRequestPost as userRotateBridge } from '../functions/api/user/vertex-bridges/[id]/rotate.js';
import { onRequestDelete as userDeleteBridge } from '../functions/api/user/vertex-bridges/[id].js';
import {
  onRequestGet as adminListBridges,
} from '../functions/api/admin/vertex-bridges.js';
import {
  onRequestPatch as adminPatchBridge,
} from '../functions/api/admin/vertex-bridges/[id].js';
import {
  onRequestOptions as v1ChatOptions,
  onRequestPost as v1ChatPost,
} from '../functions/api/v1/chat/completions.js';
import { onRequestGet as v1ModelsGet } from '../functions/api/v1/models.js';
import {
  encryptSecret,
  forwardBridgeChatCompletion,
} from '../functions/_lib/vertex-bridge.js';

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

async function createTestServiceAccount(projectId = 'demo-gcp-300-proj') {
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
  return { saObj, saJson: JSON.stringify(saObj), privateKeyPem };
}

function createMockBridgeDb({ users = [] } = {}) {
  const userMap = new Map(users.map((u) => [u.id, { ...u }]));
  const bridges = new Map();
  const usageDaily = new Map(); // key: `${bridge_id}|${day}`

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
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM user_vertex_bridges WHERE user_id = ?')) {
          let cnt = 0;
          for (const row of bridges.values()) {
            if (row.user_id === a[0]) cnt += 1;
          }
          return { cnt };
        }
        if (q.startsWith('SELECT * FROM user_vertex_bridges WHERE id = ? AND user_id = ?')) {
          const row = bridges.get(a[0]);
          return row && row.user_id === a[1] ? { ...row } : null;
        }
        if (q.startsWith('SELECT id FROM user_vertex_bridges WHERE id = ? AND user_id = ?')) {
          const row = bridges.get(a[0]);
          return row && row.user_id === a[1] ? { id: row.id } : null;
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
        if (q.startsWith('SELECT b.*, u.email AS owner_email, u.name AS owner_name FROM user_vertex_bridges b')) {
          const row = bridges.get(a[0]);
          if (!row) return null;
          const u = userMap.get(row.user_id);
          return { ...row, owner_email: u?.email || '', owner_name: u?.name || '' };
        }
        if (q.startsWith('SELECT requests, prompt_tokens, completion_tokens, errors FROM user_vertex_bridge_usage_daily WHERE bridge_id = ? AND day = ?')) {
          const row = usageDaily.get(`${a[0]}|${a[1]}`);
          return row ? { ...row } : null;
        }
        if (q.startsWith('INSERT INTO user_vertex_bridge_usage_daily') && q.includes('RETURNING requests')) {
          const [bridgeId, day, updatedAt, dailyLimit] = a;
          const key = `${bridgeId}|${day}`;
          const existing = usageDaily.get(key);
          if (!existing) {
            if (dailyLimit <= 0) return null;
            const created = {
              bridge_id: bridgeId,
              day,
              requests: 1,
              prompt_tokens: 0,
              completion_tokens: 0,
              errors: 0,
              updated_at: updatedAt,
            };
            usageDaily.set(key, created);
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
        if (q.startsWith('SELECT * FROM user_vertex_bridges WHERE user_id = ?')) {
          const list = Array.from(bridges.values())
            .filter((r) => r.user_id === a[0])
            .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))
            .map((r) => ({ ...r }));
          return { results: list };
        }
        if (q.includes('FROM user_vertex_bridge_usage_daily u INNER JOIN user_vertex_bridges b')) {
          const [userId, day] = a;
          const results = [];
          for (const u of usageDaily.values()) {
            const b = bridges.get(u.bridge_id);
            if (b && b.user_id === userId && u.day === day) {
              results.push({ ...u });
            }
          }
          return { results };
        }
        if (q.includes('FROM user_vertex_bridges b LEFT JOIN users u')) {
          const day = a[0];
          const results = Array.from(bridges.values())
            .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))
            .map((b) => {
              const u = userMap.get(b.user_id);
              const d = usageDaily.get(`${b.id}|${day}`);
              return {
                id: b.id,
                user_id: b.user_id,
                name: b.name,
                project_id: b.project_id,
                location: b.location,
                base_url: b.base_url,
                default_model: b.default_model,
                token_hint: b.token_hint,
                daily_limit: b.daily_limit,
                enabled: b.enabled,
                disabled_reason: b.disabled_reason,
                last_status: b.last_status,
                last_error: b.last_error,
                last_used_at: b.last_used_at,
                total_requests: b.total_requests,
                total_prompt_tokens: b.total_prompt_tokens,
                total_completion_tokens: b.total_completion_tokens,
                created_at: b.created_at,
                updated_at: b.updated_at,
                owner_email: u?.email || '',
                owner_name: u?.name || '',
                today_requests: d?.requests || 0,
                today_prompt_tokens: d?.prompt_tokens || 0,
                today_completion_tokens: d?.completion_tokens || 0,
                today_errors: d?.errors || 0,
              };
            });
          return { results };
        }
        throw new Error(`Unhandled mock DB all() SQL: ${q}`);
      },
      async run() {
        const a = this._args;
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
        if (q.startsWith('UPDATE user_vertex_bridges SET token_hash = ?')) {
          const [token_hash, token_hint, updated_at, id, userId] = a;
          const row = bridges.get(id);
          if (row && row.user_id === userId) {
            row.token_hash = token_hash;
            row.token_hint = token_hint;
            row.updated_at = updated_at;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (q.startsWith('UPDATE user_vertex_bridges SET enabled = ?')) {
          const [enabled, disabled_reason, daily_limit, updated_at, id] = a;
          const row = bridges.get(id);
          if (row) {
            row.enabled = enabled;
            row.disabled_reason = disabled_reason;
            row.daily_limit = daily_limit;
            row.updated_at = updated_at;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (q.startsWith('UPDATE user_vertex_bridge_usage_daily SET prompt_tokens =')) {
          const [pTokens, cTokens, updatedAt, bridgeId, day] = a;
          const row = usageDaily.get(`${bridgeId}|${day}`);
          if (row) {
            row.prompt_tokens += pTokens;
            row.completion_tokens += cTokens;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith('UPDATE user_vertex_bridge_usage_daily SET requests = MAX(0, requests - 1)')) {
          const [updatedAt, bridgeId, day] = a;
          const row = usageDaily.get(`${bridgeId}|${day}`);
          if (row) {
            row.requests = Math.max(0, row.requests - 1);
            row.errors += 1;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith('UPDATE user_vertex_bridges SET total_requests =')) {
          const [pTokens, cTokens, lastUsedAt, updatedAt, id] = a;
          const row = bridges.get(id);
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
        if (q.startsWith("UPDATE user_vertex_bridges SET last_status = 'error'")) {
          const [lastError, lastUsedAt, updatedAt, id] = a;
          const row = bridges.get(id);
          if (row) {
            row.last_status = 'error';
            row.last_error = lastError;
            row.last_used_at = lastUsedAt;
            row.updated_at = updatedAt;
          }
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (q.startsWith('DELETE FROM user_vertex_bridge_usage_daily WHERE bridge_id = ?')) {
          let changes = 0;
          for (const key of Array.from(usageDaily.keys())) {
            if (key.startsWith(`${a[0]}|`)) {
              usageDaily.delete(key);
              changes += 1;
            }
          }
          return { meta: { changes } };
        }
        if (q.startsWith('DELETE FROM user_vertex_bridges WHERE id = ? AND user_id = ?')) {
          const row = bridges.get(a[0]);
          if (row && row.user_id === a[1]) {
            bridges.delete(a[0]);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        throw new Error(`Unhandled mock DB run() SQL: ${q}`);
      },
    };
  }

  return { prepare, _bridges: bridges, _usageDaily: usageDaily };
}

async function makeSessionCookie(userId, secret) {
  const token = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: userId, exp: Date.now() + 60_000 },
    secret,
  );
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

test('Vertex Bridge: user create (validation, encryption, sk-sn- key, max 2 limit), rotate & physical delete', async () => {
  clearVertexSaTokenCache();
  const db = createMockBridgeDb({
    users: [{ id: 'usr_alice', email: 'alice@example.com', name: 'Alice', avatar_url: null }],
  });
  const env = {
    DB: db,
    SESSION_SECRET: 'test-session-secret-vertex-bridge',
    AI_KEY_ENCRYPTION_SECRET: 'test-enc-secret-vertex-bridge',
    ADMIN_EMAIL: 'admin@example.com',
  };
  const cookie = await makeSessionCookie('usr_alice', env.SESSION_SECRET);
  const { saJson, privateKeyPem } = await createTestServiceAccount('alice-gcp-300');

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'ya29.mock-alice-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    // 1. Invalid SA JSON returns 400
    const badRes = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad', saJson: '{"not_sa": true}' }),
      }),
      env,
    });
    assert.equal(badRes.status, 400);

    // 2. Create 1st bridge
    const res1 = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Alice Bridge 1',
          baseUrl: 'https://us-central1-aiplatform.googleapis.com',
          defaultModel: 'gemini-2.5-flash',
          saJson,
        }),
      }),
      env,
    });
    assert.equal(res1.status, 201);
    const data1 = await res1.json();
    assert.ok(data1.apiKey.startsWith('sk-sn-'));
    assert.equal(data1.baseUrl, 'https://solaris-sub.xyz/api/v1');
    assert.equal(data1.bridge.projectId, 'alice-gcp-300');
    assert.equal(data1.bridge.sa_json_enc, undefined);
    assert.equal(data1.bridge.token_hash, undefined);

    // Verify DB stores encrypted SA JSON and hashed key (no plaintext)
    const storedRow = db._bridges.get(data1.bridge.id);
    assert.ok(storedRow.sa_json_enc.startsWith('v1:'));
    assert.ok(!storedRow.sa_json_enc.includes(privateKeyPem));
    assert.notEqual(storedRow.token_hash, data1.apiKey);

    // 3. Create 2nd bridge succeeds
    const res2 = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Alice Bridge 2', saJson }),
      }),
      env,
    });
    assert.equal(res2.status, 201);

    // 4. Create 3rd bridge blocked by per-user max limit (2)
    const res3 = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Alice Bridge 3', saJson }),
      }),
      env,
    });
    assert.equal(res3.status, 400);

    // 5. Rotate key on bridge 1 -> old key 401, new key 200
    const oldKey = data1.apiKey;
    const rotRes = await userRotateBridge({
      request: new Request(`https://solaris-sub.xyz/api/user/vertex-bridges/${data1.bridge.id}/rotate`, {
        method: 'POST',
        headers: { Cookie: cookie },
      }),
      env,
      params: { id: data1.bridge.id },
    });
    assert.equal(rotRes.status, 200);
    const rotData = await rotRes.json();
    assert.ok(rotData.apiKey.startsWith('sk-sn-'));
    assert.notEqual(rotData.apiKey, oldKey);

    const oldModelRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${oldKey}` },
      }),
      env,
    });
    assert.equal(oldModelRes.status, 401);

    const newModelRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${rotData.apiKey}` },
      }),
      env,
    });
    assert.equal(newModelRes.status, 200);
    const modelsJson = await newModelRes.json();
    assert.equal(modelsJson.object, 'list');
    assert.ok(modelsJson.data.some((m) => m.id === 'solaris-default'));
    assert.ok(modelsJson.data.some((m) => m.id === 'gemini-2.5-flash'));

    // 6. Physical delete -> DB cleared & key returns 401
    const delRes = await userDeleteBridge({
      request: new Request(`https://solaris-sub.xyz/api/user/vertex-bridges/${data1.bridge.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookie },
      }),
      env,
      params: { id: data1.bridge.id },
    });
    assert.equal(delRes.status, 200);
    assert.equal(db._bridges.has(data1.bridge.id), false);

    const afterDelRes = await v1ModelsGet({
      request: new Request('https://solaris-sub.xyz/api/v1/models', {
        headers: { Authorization: `Bearer ${rotData.apiKey}` },
      }),
      env,
    });
    assert.equal(afterDelRes.status, 401);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Vertex Bridge: /api/v1/chat/completions (non-stream & SSE stream), google/ prefix, daily 429 limit & admin disable 403', async () => {
  clearVertexSaTokenCache();
  const db = createMockBridgeDb({
    users: [
      { id: 'usr_bob', email: 'bob@example.com', name: 'Bob', avatar_url: null },
      { id: 'usr_admin', email: 'admin@example.com', name: 'Admin', avatar_url: null },
    ],
  });
  const env = {
    DB: db,
    SESSION_SECRET: 'test-session-secret-v2',
    AI_KEY_ENCRYPTION_SECRET: 'test-enc-secret-v2',
    ADMIN_EMAIL: 'admin@example.com',
  };
  const bobCookie = await makeSessionCookie('usr_bob', env.SESSION_SECRET);
  const adminCookie = await makeSessionCookie('usr_admin', env.SESSION_SECRET);
  const { saJson } = await createTestServiceAccount('bob-gcp-300');

  const seenUpstreamBodies = [];
  const seenUpstreamUrls = [];
  const pendingWaitUntils = [];
  const waitUntil = (p) => pendingWaitUntils.push(Promise.resolve(p));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'ya29.bob-live-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.includes('/endpoints/openapi/chat/completions')) {
      seenUpstreamUrls.push(urlStr);
      const parsedBody = JSON.parse(String(init.body || '{}'));
      seenUpstreamBodies.push(parsedBody);
      assert.equal(init.headers?.Authorization, 'Bearer ya29.bob-live-token');

      if (parsedBody.stream === true) {
        const sse = [
          'data: {"id":"cmpl-1","choices":[{"delta":{"content":"Stream "}}]}\n\n',
          'data: {"id":"cmpl-1","choices":[{"delta":{"content":"OK"}}],"usage":{"prompt_tokens":11,"completion_tokens":7}}\n\n',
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
          id: 'chatcmpl-bob-1',
          model: parsedBody.model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'Hello Bob' } }],
          usage: { prompt_tokens: 15, completion_tokens: 9 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`);
  };

  try {
    // CORS preflight
    const optRes = await v1ChatOptions();
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');

    // Create bridge for Bob
    const createRes = await userCreateBridge({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        method: 'POST',
        headers: { Cookie: bobCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bob Vertex Bridge',
          baseUrl: 'https://us-central1-aiplatform.googleapis.com',
          defaultModel: 'gemini-2.5-flash',
          saJson,
        }),
      }),
      env,
    });
    assert.equal(createRes.status, 201);
    const { bridge, apiKey } = await createRes.json();

    // Lower daily_limit to 2 via admin PATCH to verify atomic 429 enforcement
    const limitPatchRes = await adminPatchBridge({
      request: new Request(`https://solaris-sub.xyz/api/admin/vertex-bridges/${bridge.id}`, {
        method: 'PATCH',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dailyLimit: 2 }),
      }),
      env,
      params: { id: bridge.id },
    });
    assert.equal(limitPatchRes.status, 200);
    assert.equal((await limitPatchRes.json()).bridge.dailyLimit, 2);

    // Request 1: non-streaming with virtual model 'auto' -> resolves to 'google/gemini-2.5-flash'
    const chatRes1 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'auto',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      }),
      env,
      waitUntil,
    });
    assert.equal(chatRes1.status, 200);
    assert.equal(chatRes1.headers.get('X-Solaris-Bridge-Project'), 'bob-gcp-300');
    const chatJson1 = await chatRes1.json();
    assert.equal(chatJson1.choices[0].message.content, 'Hello Bob');
    assert.equal(seenUpstreamBodies[0].model, 'google/gemini-2.5-flash');
    assert.equal(
      seenUpstreamUrls[0],
      'https://us-central1-aiplatform.googleapis.com/v1beta1/projects/bob-gcp-300/locations/us-central1/endpoints/openapi/chat/completions',
    );

    // Request 2: streaming with 'gemini-2.5-pro' -> resolves to 'google/gemini-2.5-pro'
    const chatRes2 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-2.5-pro',
          stream: true,
          messages: [{ role: 'user', content: 'Stream test' }],
        }),
      }),
      env,
      waitUntil,
    });
    assert.equal(chatRes2.status, 200);
    const streamText = await chatRes2.text();
    assert.ok(streamText.includes('Stream '));
    assert.ok(streamText.includes('[DONE]'));
    assert.equal(seenUpstreamBodies[1].model, 'google/gemini-2.5-pro');

    await Promise.all(pendingWaitUntils);

    // Check recorded usage via user GET
    const listRes = await userListBridges({
      request: new Request('https://solaris-sub.xyz/api/user/vertex-bridges', {
        headers: { Cookie: bobCookie },
      }),
      env,
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.bridges.length, 1);
    assert.equal(listData.bridges[0].usage.todayRequests, 2);
    assert.equal(listData.bridges[0].usage.todayPromptTokens, 26);
    assert.equal(listData.bridges[0].usage.todayCompletionTokens, 16);
    assert.equal(listData.bridges[0].usage.totalRequests, 2);

    // Request 3: exceeds daily_limit=2 -> atomic 429
    const chatRes3 = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          messages: [{ role: 'user', content: 'Should hit 429' }],
        }),
      }),
      env,
      waitUntil,
    });
    assert.equal(chatRes3.status, 429);
    const err429 = await chatRes3.json();
    assert.equal(err429.error.code, 'daily_limit_exceeded');

    // Non-admin cannot access admin bridge list
    const nonAdminRes = await adminListBridges({
      request: new Request('https://solaris-sub.xyz/api/admin/vertex-bridges', {
        headers: { Cookie: bobCookie },
      }),
      env,
    });
    assert.equal(nonAdminRes.status, 403);

    // Admin GET returns full summary without sensitive fields
    const adminGetRes = await adminListBridges({
      request: new Request('https://solaris-sub.xyz/api/admin/vertex-bridges', {
        headers: { Cookie: adminCookie },
      }),
      env,
    });
    assert.equal(adminGetRes.status, 200);
    const adminData = await adminGetRes.json();
    assert.equal(adminData.summary.totalUsers, 1);
    assert.equal(adminData.summary.totalBridges, 1);
    assert.equal(adminData.summary.todayRequests, 2);
    assert.equal(adminData.summary.todayTokens, 42);
    assert.equal(adminData.bridges[0].ownerEmail, 'bob@example.com');
    assert.equal(adminData.bridges[0].sa_json_enc, undefined);
    assert.equal(adminData.bridges[0].token_hash, undefined);

    // Admin disables bridge -> subsequent requests return 403
    const disableRes = await adminPatchBridge({
      request: new Request(`https://solaris-sub.xyz/api/admin/vertex-bridges/${bridge.id}`, {
        method: 'PATCH',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false, disabledReason: 'Abuse detected' }),
      }),
      env,
      params: { id: bridge.id },
    });
    assert.equal(disableRes.status, 200);

    const blockedRes = await v1ChatPost({
      request: new Request('https://solaris-sub.xyz/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          messages: [{ role: 'user', content: 'Blocked' }],
        }),
      }),
      env,
      waitUntil,
    });
    assert.equal(blockedRes.status, 403);
    const blockedJson = await blockedRes.json();
    assert.equal(blockedJson.error.message, 'Abuse detected');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Vertex Bridge: streaming TTFB-only timeout lets slow SSE finish past timeoutMs', async () => {
  clearVertexSaTokenCache();
  const db = createMockBridgeDb({ users: [{ id: 'usr_stream', email: 's@example.com', name: 'S' }] });
  const env = {
    DB: db,
    AI_KEY_ENCRYPTION_SECRET: 'test-enc-secret-stream-ttfb',
  };
  const { saJson } = await createTestServiceAccount('stream-proj-ttfb');
  const saEnc = await encryptSecret(saJson, env);
  const encoder = new TextEncoder();

  const mockFetch = async (url, init = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'ya29.mock-stream-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const stream = new ReadableStream({
      start(controller) {
        init.signal?.addEventListener('abort', () => controller.error(new Error('ABORTED_MID_STREAM')));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"bridge-1-"}}]}\n\n'));
        setTimeout(() => {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"bridge-2"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }, 90);
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  };

  const pending = [];
  const res = await forwardBridgeChatCompletion({
    env,
    waitUntil: (p) => pending.push(p),
    bridge: {
      id: 'br_slow_sse',
      project_id: 'stream-proj-ttfb',
      base_url: 'https://us-central1-aiplatform.googleapis.com',
      default_model: 'gemini-3.8-flash',
      sa_json_enc: saEnc,
    },
    body: { stream: true, messages: [{ role: 'user', content: 'long output' }] },
    fetchImpl: mockFetch,
    timeoutMs: 40,
  });
  assert.equal(res.ok, true);
  const text = await new Response(res.stream).text();
  await Promise.all(pending);
  assert.ok(text.includes('bridge-1-'));
  assert.ok(text.includes('bridge-2'));
});
