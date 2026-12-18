import test from 'node:test';
import assert from 'node:assert/strict';

import {
  decryptSecret,
  encryptSecret,
  maskApiKey,
  timingSafeEqualStr,
} from '../functions/_lib/ai-crypto.js';
import {
  callAiChatCompletions,
  resolveChatCompletionsUrl,
  resolveTargetModel,
} from '../functions/_lib/ai-gateway.js';
import { onRequestPost as internalChatCompletionsPost } from '../functions/api/internal/ai/chat/completions.js';
import { onRequestGet as internalModelsGet } from '../functions/api/internal/ai/models.js';

function createMockDb(initialRows = []) {
  const rows = initialRows.map((r) => ({ ...r }));

  return {
    rows,
    prepare(sql) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          if (normalized.includes("role = 'primary'")) {
            return (
              rows
                .filter((r) => r.enabled === 1 && r.role === 'primary')
                .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] || null
            );
          }
          if (normalized.includes("role IN ('primary', 'fallback')")) {
            const match = rows.find(
              (r) => r.enabled === 1 && (r.role === 'primary' || r.role === 'fallback'),
            );
            return match ? { id: match.id } : null;
          }
          return null;
        },
        async all() {
          if (normalized.includes("role = 'fallback'")) {
            const results = rows
              .filter((r) => r.enabled === 1 && r.role === 'fallback')
              .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
            return { results };
          }
          if (normalized.includes("role IN ('primary', 'fallback')")) {
            const rank = (role) => (role === 'primary' ? 0 : 1);
            const results = rows
              .filter((r) => r.enabled === 1 && (r.role === 'primary' || r.role === 'fallback'))
              .sort((a, b) => {
                const diff = rank(a.role) - rank(b.role);
                if (diff !== 0) return diff;
                return String(b.updated_at).localeCompare(String(a.updated_at));
              });
            return { results };
          }
          return { results: [] };
        },
        async run() {
          if (normalized.startsWith('UPDATE ai_provider_profiles SET last_status =')) {
            const [status, error, latencyMs, checkedAt, id] = bound;
            const target = rows.find((r) => r.id === id);
            if (target) {
              target.last_status = status;
              target.last_error = error;
              target.last_latency_ms = latencyMs;
              target.last_checked_at = checkedAt;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (normalized.startsWith('UPDATE ai_provider_profiles SET last_alerted_at =')) {
            const [alertedAt, id, cutoffIso] = bound;
            const target = rows.find((r) => r.id === id);
            if (
              target &&
              (!cutoffIso ||
                target.last_alerted_at === null ||
                target.last_alerted_at === undefined ||
                String(target.last_alerted_at) <= String(cutoffIso))
            ) {
              target.last_alerted_at = alertedAt;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
}

test('ai-crypto: AES-256-GCM round-trip, random IV, wrong-key failure, masking, timing-safe eq', async () => {
  const envA = { AI_KEY_ENCRYPTION_SECRET: 'unit-test-encryption-secret-alpha' };
  const envB = { AI_KEY_ENCRYPTION_SECRET: 'unit-test-encryption-secret-beta' };
  const envFallback = { SESSION_SECRET: 'unit-test-session-secret-fallback' };
  const plaintext = 'sk-test-fake-key-1234567890abcdef';

  const enc1 = await encryptSecret(plaintext, envA);
  const enc2 = await encryptSecret(plaintext, envA);

  assert.ok(enc1.startsWith('v1:'), 'ciphertext should start with v1:');
  assert.notEqual(enc1, enc2, 'random IV must produce distinct ciphertexts');

  const dec1 = await decryptSecret(enc1, envA);
  assert.equal(dec1, plaintext);

  await assert.rejects(() => decryptSecret(enc1, envB), 'wrong secret must fail decryption');

  const encFallback = await encryptSecret(plaintext, envFallback);
  assert.equal(await decryptSecret(encFallback, envFallback), plaintext);

  await assert.rejects(() => encryptSecret(plaintext, {}), /AI_KEY_ENCRYPTION_SECRET|SESSION_SECRET/);

  assert.equal(maskApiKey('sk-solaris-99887766a9f2'), 'sk-s...a9f2');
  assert.equal(maskApiKey('short99'), '****99');
  assert.equal(maskApiKey(''), '****');

  assert.equal(timingSafeEqualStr('token-abc-123', 'token-abc-123'), true);
  assert.equal(timingSafeEqualStr('token-abc-123', 'token-abc-124'), false);
  assert.equal(timingSafeEqualStr('short', 'much-longer-token'), false);
});

test('resolveChatCompletionsUrl: handles all 6 provider presets (including openai) and blocks insecure URLs', () => {
  assert.equal(
    resolveChatCompletionsUrl('vertex_gateway', 'https://gw.example.run.app/'),
    'https://gw.example.run.app/v1/chat/completions',
  );
  assert.equal(
    resolveChatCompletionsUrl('vertex_gateway', 'https://gw.example.run.app/v1'),
    'https://gw.example.run.app/v1/chat/completions',
  );
  assert.equal(
    resolveChatCompletionsUrl('openai', 'https://api.openai.com/v1'),
    'https://api.openai.com/v1/chat/completions',
  );
  assert.equal(
    resolveChatCompletionsUrl('google_aistudio', 'https://generativelanguage.googleapis.com/v1beta/openai'),
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  );
  assert.equal(
    resolveChatCompletionsUrl('deepseek', 'https://api.deepseek.com'),
    'https://api.deepseek.com/chat/completions',
  );
  assert.equal(
    resolveChatCompletionsUrl('openrouter', 'https://openrouter.ai/api/v1/'),
    'https://openrouter.ai/api/v1/chat/completions',
  );
  assert.equal(
    resolveChatCompletionsUrl('openai_compat', 'https://proxy.example.com/v1/chat/completions'),
    'https://proxy.example.com/v1/chat/completions',
  );

  assert.equal(
    resolveChatCompletionsUrl('openai_compat', 'http://localhost:8787/v1'),
    'http://localhost:8787/v1/chat/completions',
  );

  assert.throws(() => resolveChatCompletionsUrl('openai_compat', 'http://insecure.example.com/v1'));
  assert.throws(() => resolveChatCompletionsUrl('openai_compat', 'ftp://insecure.example.com/v1'));
  assert.throws(() => resolveChatCompletionsUrl('openai_compat', 'not-a-url'));
});

test('resolveTargetModel & callAiChatCompletions: seamless model takeover vs optional override', async () => {
  const lockedPrimary = {
    default_model: 'gemini-3.8-flash',
    allow_model_override: 0,
    isEnvFallback: false,
  };
  const overridePrimary = {
    default_model: 'gpt-4o-mini',
    allow_model_override: 1,
    isEnvFallback: false,
  };

  // Default allow_model_override = 0: always forces profile default_model
  assert.equal(
    resolveTargetModel({ candidate: lockedPrimary, isPrimaryAttempt: true, requestedModel: 'gpt-4o' }),
    'gemini-3.8-flash',
  );

  // allow_model_override = 1: passes through explicit model, ignores virtual aliases, falls back on failover
  assert.equal(
    resolveTargetModel({ candidate: overridePrimary, isPrimaryAttempt: true, requestedModel: 'gpt-4o' }),
    'gpt-4o',
  );
  assert.equal(
    resolveTargetModel({ candidate: overridePrimary, isPrimaryAttempt: true, requestedModel: 'solaris-default' }),
    'gpt-4o-mini',
  );
  assert.equal(
    resolveTargetModel({ candidate: overridePrimary, isPrimaryAttempt: true, requestedModel: 'AUTO' }),
    'gpt-4o-mini',
  );
  assert.equal(
    resolveTargetModel({ candidate: overridePrimary, isPrimaryAttempt: false, requestedModel: 'gpt-4o' }),
    'gpt-4o-mini',
  );

  // Integration check via callAiChatCompletions
  const secretEnv = { AI_KEY_ENCRYPTION_SECRET: 'test-secret-model-takeover' };
  const encKey = await encryptSecret('sk-deepseek-key-3333', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-ds',
      name: 'DeepSeek 主线',
      provider_type: 'deepseek',
      base_url: 'https://api.deepseek.com',
      api_key_enc: encKey,
      key_hint: 'sk-d...3333',
      default_model: 'deepseek-chat',
      allow_model_override: 0,
      role: 'primary',
      enabled: 1,
      last_status: 'unknown',
      last_error: null,
      last_latency_ms: null,
      last_checked_at: null,
      last_alerted_at: null,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
  ]);

  const sentBodies = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    sentBodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-ds',
        model: 'deepseek-chat',
        choices: [{ message: { role: 'assistant', content: 'OK' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    // 1) Locked profile ignores external model='gpt-4o'
    const res1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      messages: [{ role: 'user', content: 'hi' }],
      model: 'gpt-4o',
    });
    assert.equal(res1.ok, true);
    assert.equal(sentBodies[0].model, 'deepseek-chat');

    // 2) Override enabled passes through explicit model, but ignores 'solaris-default'
    db.rows[0].allow_model_override = 1;
    await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      messages: [{ role: 'user', content: 'hi' }],
      model: 'gpt-4o',
    });
    assert.equal(sentBodies[1].model, 'gpt-4o');

    await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      messages: [{ role: 'user', content: 'hi' }],
      model: 'solaris-default',
    });
    assert.equal(sentBodies[2].model, 'deepseek-chat');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('callAiChatCompletions: primary success records last_status=ok in D1', async () => {
  const secretEnv = { AI_KEY_ENCRYPTION_SECRET: 'test-secret-primary-ok' };
  const encKey = await encryptSecret('sk-primary-test-key-0001', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-primary',
      name: 'GCP Primary',
      provider_type: 'vertex_gateway',
      base_url: 'https://primary.example.test',
      api_key_enc: encKey,
      key_hint: 'sk-p...0001',
      default_model: 'gemini-3.8-flash',
      allow_model_override: 0,
      role: 'primary',
      enabled: 1,
      last_status: 'unknown',
      last_error: null,
      last_latency_ms: null,
      last_checked_at: null,
      last_alerted_at: null,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
  ]);

  const originalFetch = globalThis.fetch;
  const pending = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://primary.example.test/v1/chat/completions');
    assert.equal(init.headers.Authorization, 'Bearer sk-primary-test-key-0001');
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-1',
        model: 'gemini-3.8-flash',
        choices: [{ message: { role: 'assistant', content: 'OK from primary' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const result = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'ping' }],
    });
    await Promise.all(pending);

    assert.equal(result.ok, true);
    assert.equal(result.content, 'OK from primary');
    assert.equal(result.providerId, 'prof-primary');
    assert.equal(result.failoveredFrom, null);
    assert.equal(db.rows[0].last_status, 'ok');
    assert.equal(db.rows[0].last_error, null);
    assert.ok(db.rows[0].last_checked_at);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('callAiChatCompletions: 429/403 failover to fallback + Resend alert with atomic 24h dedup', async () => {
  const secretEnv = {
    AI_KEY_ENCRYPTION_SECRET: 'test-secret-failover',
    RESEND_API_KEY: 're_test_dummy_key',
    ADMIN_EMAIL: 'admin@example.test',
    SITE_URL: 'https://solaris-sub.xyz',
  };
  const primaryEnc = await encryptSecret('sk-primary-fail-1111', secretEnv);
  const fallbackEnc = await encryptSecret('sk-fallback-good-2222', secretEnv);

  const db = createMockDb([
    {
      id: 'prof-primary',
      name: 'GCP $300 Primary',
      provider_type: 'vertex_gateway',
      base_url: 'https://primary-fail.example.test',
      api_key_enc: primaryEnc,
      key_hint: 'sk-p...1111',
      default_model: 'gemini-3.8-flash',
      allow_model_override: 0,
      role: 'primary',
      enabled: 1,
      last_status: 'ok',
      last_error: null,
      last_latency_ms: 120,
      last_checked_at: null,
      last_alerted_at: null,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
    {
      id: 'prof-fallback',
      name: 'AI Studio Fallback',
      provider_type: 'google_aistudio',
      base_url: 'https://fallback-ok.example.test/v1beta/openai',
      api_key_enc: fallbackEnc,
      key_hint: 'sk-f...2222',
      default_model: 'gemini-2.5-flash',
      allow_model_override: 0,
      role: 'fallback',
      enabled: 1,
      last_status: 'unknown',
      last_error: null,
      last_latency_ms: null,
      last_checked_at: null,
      last_alerted_at: null,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
  ]);

  const originalFetch = globalThis.fetch;
  let primaryStatusToReturn = 429;
  const resendCalls = [];
  const pending = [];

  globalThis.fetch = async (url, init) => {
    if (url === 'https://primary-fail.example.test/v1/chat/completions') {
      return new Response(`Quota exceeded (${primaryStatusToReturn})`, {
        status: primaryStatusToReturn,
      });
    }
    if (url === 'https://fallback-ok.example.test/v1beta/openai/chat/completions') {
      assert.equal(init.headers.Authorization, 'Bearer sk-fallback-good-2222');
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-fb',
          model: 'gemini-2.5-flash',
          choices: [{ message: { role: 'assistant', content: 'Recovered by fallback' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://api.resend.com/emails') {
      resendCalls.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: 'email-1' }), { status: 200 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const res1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hello 1' }],
    });
    await Promise.all(pending.splice(0));

    assert.equal(res1.ok, true);
    assert.equal(res1.providerId, 'prof-fallback');
    assert.equal(res1.failoveredFrom, 'GCP $300 Primary');
    assert.equal(db.rows[0].last_status, 'error');
    assert.match(db.rows[0].last_error, /HTTP 429/);
    assert.equal(db.rows[1].last_status, 'ok');
    assert.ok(db.rows[0].last_alerted_at, 'last_alerted_at should be recorded');
    assert.equal(resendCalls.length, 1);
    assert.deepEqual(resendCalls[0].to, ['admin@example.test']);
    assert.match(resendCalls[0].subject, /GCP \$300 Primary/);

    primaryStatusToReturn = 403;
    const res2 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hello 2' }],
    });
    await Promise.all(pending.splice(0));

    assert.equal(res2.ok, true);
    assert.equal(res2.providerId, 'prof-fallback');
    assert.equal(res2.failoveredFrom, 'GCP $300 Primary');
    assert.match(db.rows[0].last_error, /HTTP 403/);
    assert.equal(resendCalls.length, 1, '24h alert dedup must prevent duplicate Resend emails');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('callAiChatCompletions: empty D1 seamlessly falls back to VERTEX_GATEWAY env vars', async () => {
  const db = createMockDb([]);
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://env-gw.example.test/v1/chat/completions');
    assert.equal(init.headers.Authorization, 'Bearer sk-env-fallback-9999');
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-env',
        model: 'gemini-3.8-flash',
        choices: [{ message: { role: 'assistant', content: 'OK from env fallback' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const res = await callAiChatCompletions({
      env: {
        DB: db,
        VERTEX_GATEWAY_URL: 'https://env-gw.example.test',
        VERTEX_GATEWAY_API_KEY: 'sk-env-fallback-9999',
        VERTEX_GATEWAY_MODEL: 'gemini-3.8-flash',
      },
      messages: [{ role: 'user', content: 'ping env' }],
    });

    assert.equal(res.ok, true);
    assert.equal(res.providerId, '__env_fallback__');
    assert.equal(res.content, 'OK from env fallback');
    assert.equal(res.failoveredFrom, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('internal proxy onRequestPost: handles Chinese profile name without ByteString TypeError and rejects invalid token with 401', async () => {
  const secretEnv = {
    AI_KEY_ENCRYPTION_SECRET: 'test-secret-internal-proxy',
    INTERNAL_AI_TOKEN: 'internal-secret-token-xyz',
  };
  const encKey = await encryptSecret('sk-chinese-profile-key-7777', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-cn-primary',
      name: 'GCP $300 主线',
      provider_type: 'vertex_gateway',
      base_url: 'https://cn-primary.example.test',
      api_key_enc: encKey,
      key_hint: 'sk-c...7777',
      default_model: 'gemini-3.8-flash',
      allow_model_override: 0,
      role: 'primary',
      enabled: 1,
      last_status: 'unknown',
      last_error: null,
      last_latency_ms: null,
      last_checked_at: null,
      last_alerted_at: null,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
  ]);

  const originalFetch = globalThis.fetch;
  const pending = [];
  globalThis.fetch = async (url) => {
    assert.equal(url, 'https://cn-primary.example.test/v1/chat/completions');
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-cn',
        model: 'gemini-3.8-flash',
        choices: [{ message: { role: 'assistant', content: 'OK' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const okReq = new Request('https://solaris-sub.xyz/api/internal/ai/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer internal-secret-token-xyz',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'solaris-default',
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
    });

    const okRes = await internalChatCompletionsPost({
      request: okReq,
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
    });
    await Promise.all(pending.splice(0));

    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('X-Solaris-Provider'), 'vertex_gateway');
    assert.equal(okRes.headers.get('X-Solaris-Provider-Id'), 'prof-cn-primary');
    assert.equal(okRes.headers.get('X-Solaris-Failover'), 'false');
    const body = await okRes.json();
    assert.equal(body?.choices?.[0]?.message?.content, 'OK');

    const badReq = new Request('https://solaris-sub.xyz/api/internal/ai/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wrong-token-123',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
    });

    const badRes = await internalChatCompletionsPost({
      request: badReq,
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
    });
    assert.equal(badRes.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('internal proxy onRequestPost (stream: true): fails over on 429 and streams SSE chunks', async () => {
  const secretEnv = {
    AI_KEY_ENCRYPTION_SECRET: 'test-secret-stream',
    INTERNAL_AI_TOKEN: 'stream-token-abc',
  };
  const primaryEnc = await encryptSecret('sk-stream-primary-1111', secretEnv);
  const fallbackEnc = await encryptSecret('sk-stream-fallback-2222', secretEnv);

  const db = createMockDb([
    {
      id: 'prof-stream-primary',
      name: '主线限流测试',
      provider_type: 'vertex_gateway',
      base_url: 'https://stream-primary.example.test',
      api_key_enc: primaryEnc,
      key_hint: 'sk-s...1111',
      default_model: 'gemini-3.8-flash',
      allow_model_override: 0,
      role: 'primary',
      enabled: 1,
      last_status: 'ok',
      last_error: null,
      last_latency_ms: 80,
      last_checked_at: null,
      last_alerted_at: null,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
    {
      id: 'prof-stream-fallback',
      name: 'OpenAI 备用流式',
      provider_type: 'openai',
      base_url: 'https://api.openai.com/v1',
      api_key_enc: fallbackEnc,
      key_hint: 'sk-s...2222',
      default_model: 'gpt-4o-mini',
      allow_model_override: 1,
      role: 'fallback',
      enabled: 1,
      last_status: 'unknown',
      last_error: null,
      last_latency_ms: null,
      last_checked_at: null,
      last_alerted_at: null,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
  ]);

  const originalFetch = globalThis.fetch;
  const pending = [];
  const sseChunks = [
    'data: {"id":"cmpl-1","choices":[{"delta":{"content":"Hello "}}]}\n\n',
    'data: {"id":"cmpl-1","choices":[{"delta":{"content":"Solaris"}}]}\n\n',
    'data: [DONE]\n\n',
  ];

  globalThis.fetch = async (url, init) => {
    const parsedBody = JSON.parse(init.body);
    assert.equal(parsedBody.stream, true);

    if (url === 'https://stream-primary.example.test/v1/chat/completions') {
      return new Response('Rate limit exceeded', { status: 429 });
    }
    if (url === 'https://api.openai.com/v1/chat/completions') {
      // Failover must always use fallback's default_model even if caller passed gpt-4o
      assert.equal(parsedBody.model, 'gpt-4o-mini');
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of sseChunks) {
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const req = new Request('https://solaris-sub.xyz/api/internal/ai/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer stream-token-abc',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        stream: true,
        messages: [{ role: 'user', content: 'Say hi' }],
      }),
    });

    const res = await internalChatCompletionsPost({
      request: req,
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
    });
    await Promise.all(pending.splice(0));

    assert.equal(res.status, 200);
    assert.match(res.headers.get('Content-Type') || '', /text\/event-stream/);
    assert.equal(res.headers.get('X-Solaris-Provider'), 'openai');
    assert.equal(res.headers.get('X-Solaris-Provider-Id'), 'prof-stream-fallback');
    assert.equal(res.headers.get('X-Solaris-Failover'), 'true');

    const text = await res.text();
    assert.equal(text, sseChunks.join(''));
    assert.equal(db.rows[0].last_status, 'error');
    assert.equal(db.rows[1].last_status, 'ok');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('internal models onRequestGet: rejects invalid token with 401 and lists aliases + active profile models', async () => {
  const db = createMockDb([
    {
      id: 'prof-p',
      provider_type: 'vertex_gateway',
      default_model: 'gemini-3.8-flash',
      role: 'primary',
      enabled: 1,
      updated_at: '2026-12-17T02:00:00.000Z',
    },
    {
      id: 'prof-f',
      provider_type: 'openai',
      default_model: 'gpt-4o-mini',
      role: 'fallback',
      enabled: 1,
      updated_at: '2026-12-17T01:00:00.000Z',
    },
    {
      id: 'prof-standby',
      provider_type: 'deepseek',
      default_model: 'deepseek-reasoner',
      role: 'standby',
      enabled: 1,
      updated_at: '2026-12-17T03:00:00.000Z',
    },
  ]);
  const env = { DB: db, INTERNAL_AI_TOKEN: 'models-token-secret' };

  // Wrong token -> 401
  const badRes = await internalModelsGet({
    request: new Request('https://solaris-sub.xyz/api/internal/ai/models', {
      headers: { Authorization: 'Bearer wrong-token' },
    }),
    env,
  });
  assert.equal(badRes.status, 401);

  // Valid token -> 200 with OpenAI list format
  const okRes = await internalModelsGet({
    request: new Request('https://solaris-sub.xyz/api/internal/ai/models', {
      headers: { Authorization: 'Bearer models-token-secret' },
    }),
    env,
  });
  assert.equal(okRes.status, 200);
  const payload = await okRes.json();
  assert.equal(payload.object, 'list');
  const ids = payload.data.map((m) => m.id);
  assert.deepEqual(ids, ['solaris-default', 'auto', 'gemini-3.8-flash', 'gpt-4o-mini']);
  assert.equal(payload.data[0].owned_by, 'solaris-gateway');
  assert.equal(payload.data[2].owned_by, 'vertex_gateway');
  assert.equal(payload.data[3].owned_by, 'openai');
});
