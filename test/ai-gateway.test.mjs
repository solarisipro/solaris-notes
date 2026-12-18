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
} from '../functions/_lib/ai-gateway.js';
import { onRequestPost as internalChatCompletionsPost } from '../functions/api/internal/ai/chat/completions.js';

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

  // Fallback to SESSION_SECRET
  const encFallback = await encryptSecret(plaintext, envFallback);
  assert.equal(await decryptSecret(encFallback, envFallback), plaintext);

  // Missing both secrets throws
  await assert.rejects(() => encryptSecret(plaintext, {}), /AI_KEY_ENCRYPTION_SECRET|SESSION_SECRET/);

  // Masking
  assert.equal(maskApiKey('sk-solaris-99887766a9f2'), 'sk-s...a9f2');
  assert.equal(maskApiKey('short99'), '****99');
  assert.equal(maskApiKey(''), '****');

  // Constant-time string comparison
  assert.equal(timingSafeEqualStr('token-abc-123', 'token-abc-123'), true);
  assert.equal(timingSafeEqualStr('token-abc-123', 'token-abc-124'), false);
  assert.equal(timingSafeEqualStr('short', 'much-longer-token'), false);
});

test('resolveChatCompletionsUrl: handles all 5 provider presets and blocks insecure URLs', () => {
  assert.equal(
    resolveChatCompletionsUrl('vertex_gateway', 'https://gw.example.run.app/'),
    'https://gw.example.run.app/v1/chat/completions',
  );
  assert.equal(
    resolveChatCompletionsUrl('vertex_gateway', 'https://gw.example.run.app/v1'),
    'https://gw.example.run.app/v1/chat/completions',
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

  // Local debugging allowed
  assert.equal(
    resolveChatCompletionsUrl('openai_compat', 'http://localhost:8787/v1'),
    'http://localhost:8787/v1/chat/completions',
  );

  // Non-HTTPS remote URLs rejected
  assert.throws(() => resolveChatCompletionsUrl('openai_compat', 'http://insecure.example.com/v1'));
  assert.throws(() => resolveChatCompletionsUrl('openai_compat', 'ftp://insecure.example.com/v1'));
  assert.throws(() => resolveChatCompletionsUrl('openai_compat', 'not-a-url'));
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
    SITE_URL: 'https://notes.solaris-sub.xyz',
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
    // 1st failover (HTTP 429): must succeed on fallback AND trigger 1 Resend alert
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

    // 2nd failover within 24h (HTTP 403): must still succeed on fallback, but NOT send duplicate email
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
    // 1. Valid Bearer token with Chinese profile name -> HTTP 200 and pure ASCII headers
    const okReq = new Request('https://notes.solaris-sub.xyz/api/internal/ai/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer internal-secret-token-xyz',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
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

    // 2. Wrong Bearer token -> HTTP 401
    const badReq = new Request('https://notes.solaris-sub.xyz/api/internal/ai/chat/completions', {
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
