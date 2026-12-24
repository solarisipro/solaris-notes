import test from 'node:test';
import assert from 'node:assert/strict';

import {
  callAiChatCompletions,
  computeTokenCostUsd,
  getProfileBudgetGuardBlock,
  inferDefaultModelPricing,
  isProfileExpired,
  recordProviderUsage,
} from '../functions/_lib/ai-gateway.js';
import { encryptSecret } from '../functions/_lib/ai-crypto.js';
import {
  handleGcpBudgetNotification,
  parseGcpBudgetPayload,
  shouldTriggerBudgetStop,
} from '../functions/_lib/gcp-budget-guard.js';
import { clearVertexSaTokenCache } from '../functions/_lib/vertex-sa-auth.js';
import { onRequestPost as gcpBudgetHookPost } from '../functions/api/internal/gcp-budget-hook.js';
import { onRequestGet as adminBudgetEventsGet } from '../functions/api/admin/gcp-budget-events.js';
import { SESSION_COOKIE_NAME, SESSION_TOKEN_VERSION, signToken } from '../functions/_lib/auth.js';

function arrayBufferToPem(buf, label) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  const wrapped = b64.match(/.{1,64}/g)?.join('\n') || b64;
  return `-----BEGIN ${label}-----\n${wrapped}\n-----END ${label}-----\n`;
}

async function generateTestSaJson(projectId = 'test-gcp-proj') {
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
    private_key_id: 'key-123',
    private_key: arrayBufferToPem(pkcs8, 'PRIVATE KEY'),
    client_email: `bot@${projectId}.iam.gserviceaccount.com`,
    token_uri: 'https://oauth2.googleapis.com/token',
  });
}

function createBudgetMockDb(initialProfiles = []) {
  const profiles = initialProfiles.map((p) => ({
    total_requests: 0,
    total_prompt_tokens: 0,
    total_completion_tokens: 0,
    estimated_spend_usd: 0,
    budget_limit_usd: null,
    input_price_per_m: null,
    output_price_per_m: null,
    budget_stop_reason: null,
    gcp_project_id: null,
    gcp_auto_disable_billing: 0,
    cooldown_until: null,
    daily_request_limit: null,
    expires_at: null,
    last_status: 'ok',
    last_error: null,
    ...p,
  }));
  const dailyUsage = [];
  const budgetEvents = [];

  return {
    profiles,
    dailyUsage,
    budgetEvents,
    prepare(sql) {
      const norm = sql.replace(/\s+/g, ' ').trim();
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          if (norm.startsWith('SELECT id, email, name, avatar_url FROM users WHERE id = ?')) {
            return bound[0] === 'admin-1'
              ? { id: 'admin-1', email: 'admin@example.test', name: 'Admin', avatar_url: null }
              : null;
          }
          if (norm.startsWith('SELECT COUNT(*) AS cnt FROM ai_provider_profiles')) {
            return { cnt: profiles.length };
          }
          if (norm.startsWith('SELECT id, action_taken FROM gcp_budget_events WHERE message_id = ?')) {
            return budgetEvents.find((e) => e.message_id === bound[0]) || null;
          }
          if (norm.includes('FROM ai_provider_profiles WHERE id = ? LIMIT 1')) {
            return profiles.find((p) => p.id === bound[0]) || null;
          }
          return null;
        },
        async all() {
          if (norm.includes("FROM ai_provider_profiles WHERE enabled = 1 AND role IN ('primary', 'fallback')")) {
            return {
              results: profiles.filter(
                (p) => Number(p.enabled) === 1 && (p.role === 'primary' || p.role === 'fallback'),
              ),
            };
          }
          if (norm.includes('FROM ai_provider_usage_daily WHERE day = ?')) {
            return { results: dailyUsage.filter((u) => u.day === bound[0]) };
          }
          if (norm.includes('FROM ai_provider_profiles WHERE gcp_project_id = ?')) {
            const proj = bound[0];
            return {
              results: profiles.filter(
                (p) =>
                  p.gcp_project_id === proj ||
                  ((p.provider_type === 'vertex_sa' || p.provider_type === 'vertex_gateway') &&
                    (!p.gcp_project_id || p.gcp_project_id === '')),
              ),
            };
          }
          if (norm.includes("FROM ai_provider_profiles WHERE provider_type IN ('vertex_sa', 'vertex_gateway')")) {
            return {
              results: profiles.filter(
                (p) => p.provider_type === 'vertex_sa' || p.provider_type === 'vertex_gateway',
              ),
            };
          }
          if (norm.includes('FROM gcp_budget_events ORDER BY created_at DESC')) {
            return { results: [...budgetEvents].reverse().slice(0, 20) };
          }
          return { results: [] };
        },
        async run() {
          if (norm.startsWith('INSERT INTO ai_provider_usage_daily')) {
            const [providerId, day, pTok, cTok] = bound;
            const existing = dailyUsage.find((u) => u.provider_id === providerId && u.day === day);
            if (existing) {
              existing.requests += 1;
              existing.prompt_tokens += pTok;
              existing.completion_tokens += cTok;
            } else {
              dailyUsage.push({
                provider_id: providerId,
                day,
                requests: 1,
                prompt_tokens: pTok,
                completion_tokens: cTok,
                errors: 0,
              });
            }
            return { meta: { changes: 1 } };
          }
          if (norm.includes('estimated_spend_usd = COALESCE(estimated_spend_usd, 0) + ?')) {
            const [pTok, cTok, deltaUsd, id] = bound;
            const row = profiles.find((p) => p.id === id);
            if (row) {
              row.total_requests += 1;
              row.total_prompt_tokens += pTok;
              row.total_completion_tokens += cTok;
              row.estimated_spend_usd += Number(deltaUsd || 0);
            }
            return { meta: { changes: row ? 1 : 0 } };
          }
          if (norm.startsWith('UPDATE ai_provider_profiles SET enabled = 0, budget_stop_reason = ?')) {
            const [reason, err, updatedAt, id] = bound;
            const row = profiles.find((p) => p.id === id);
            if (row) {
              row.enabled = 0;
              row.budget_stop_reason = reason;
              row.last_status = 'error';
              row.last_error = err;
              row.updated_at = updatedAt;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (norm.startsWith('INSERT OR IGNORE INTO gcp_budget_events')) {
            const [
              id,
              message_id,
              budget_display_name,
              gcp_project_id,
              cost_amount,
              budget_amount,
              currency_code,
              alert_threshold_exceeded,
              action_taken,
              detail,
              created_at,
            ] = bound;
            if (budgetEvents.some((e) => e.message_id === message_id)) {
              return { meta: { changes: 0 } };
            }
            budgetEvents.push({
              id,
              message_id,
              budget_display_name,
              gcp_project_id,
              cost_amount,
              budget_amount,
              currency_code,
              alert_threshold_exceeded,
              action_taken,
              detail,
              created_at,
            });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
}

test('pure helpers: computeTokenCostUsd, isProfileExpired, getProfileBudgetGuardBlock', () => {
  assert.equal(
    computeTokenCostUsd({
      promptTokens: 200_000,
      completionTokens: 100_000,
      inputPricePerM: 1.5,
      outputPricePerM: 7.5,
    }),
    1.05,
  );
  assert.equal(computeTokenCostUsd({ promptTokens: 500_000, inputPricePerM: 0 }), 0);

  const now = Date.parse('2026-12-24T10:00:00Z');
  assert.equal(isProfileExpired('2026-12-23', now), true);
  assert.equal(isProfileExpired('2026-12-24', now), false);
  assert.equal(isProfileExpired('2026-12-25', now), false);
  assert.equal(isProfileExpired(null, now), false);

  assert.equal(
    getProfileBudgetGuardBlock({ budget_stop_reason: 'Stopped manually' }, now).code,
    'budget_stopped',
  );
  assert.equal(getProfileBudgetGuardBlock({ expires_at: '2026-12-20' }, now).code, 'expired');
  assert.equal(
    getProfileBudgetGuardBlock({ budget_limit_usd: 260, estimated_spend_usd: 260 }, now).code,
    'budget_exceeded',
  );
  assert.equal(
    getProfileBudgetGuardBlock({ budget_limit_usd: 260, estimated_spend_usd: 120, expires_at: '2027-01-10' }, now).blocked,
    false,
  );
});

test('inferDefaultModelPricing & auto-estimation when unit prices are omitted', async () => {
  assert.deepEqual(inferDefaultModelPricing('gemini-helium', 'vertex_sa'), { inputPricePerM: 1.5, outputPricePerM: 7.5 });
  assert.deepEqual(inferDefaultModelPricing('gemini-4-hydrogen', 'vertex_sa'), { inputPricePerM: 0.5, outputPricePerM: 3.0 });
  assert.deepEqual(inferDefaultModelPricing('gemini-3.8-flash', 'vertex_gateway'), { inputPricePerM: 0.5, outputPricePerM: 3.0 });
  assert.deepEqual(inferDefaultModelPricing('deepseek-chat', 'deepseek'), { inputPricePerM: 0.28, outputPricePerM: 0.42 });
  assert.deepEqual(inferDefaultModelPricing('custom-unknown-model', 'openai_compat'), { inputPricePerM: 1.5, outputPricePerM: 7.5 });

  const db = createBudgetMockDb([
    {
      id: 'aip_auto',
      name: 'GCP Auto Price',
      provider_type: 'vertex_sa',
      default_model: 'gemini-helium',
      role: 'primary',
      enabled: 1,
      budget_limit_usd: 1.0,
      input_price_per_m: null,
      output_price_per_m: null,
      estimated_spend_usd: 0,
    },
  ]);

  const env = { DB: db, ADMIN_EMAIL: 'admin@example.test', SESSION_SECRET: 'test-secret-123456' };
  await recordProviderUsage(env, 'aip_auto', {
    promptTokens: 400_000, // $0.60 at default $1.50/1M
    completionTokens: 80_000, // $0.60 at default $7.50/1M -> total $1.20 >= $1.00
  });

  const row = db.profiles[0];
  assert.equal(row.enabled, 0);
  assert.equal(Number(row.estimated_spend_usd.toFixed(2)), 1.2);
  assert.match(row.budget_stop_reason, /预算上限/);
});

test('Scheme A: recordProviderUsage accumulates cost and auto-disables profile at budget cap', async () => {
  const db = createBudgetMockDb([
    {
      id: 'aip_gcp',
      name: 'GCP Helium',
      provider_type: 'vertex_sa',
      role: 'primary',
      enabled: 1,
      budget_limit_usd: 1.0,
      input_price_per_m: 1.5,
      output_price_per_m: 7.5,
      estimated_spend_usd: 0.4,
    },
  ]);

  const env = { DB: db, ADMIN_EMAIL: 'admin@example.test', SESSION_SECRET: 'test-secret-123456' };
  await recordProviderUsage(env, 'aip_gcp', {
    promptTokens: 200_000, // $0.30
    completionTokens: 50_000, // $0.375 -> total $1.075 >= $1.00
  });

  const row = db.profiles[0];
  assert.equal(row.enabled, 0);
  assert.ok(row.estimated_spend_usd >= 1.07);
  assert.match(row.budget_stop_reason, /预算上限/);
});

test('Scheme A: loadCandidateChain skips expired/stopped D1 profile and never bypasses to env fallback', async () => {
  const db = createBudgetMockDb([
    {
      id: 'aip_stopped',
      name: 'Stopped GCP',
      provider_type: 'vertex_sa',
      role: 'primary',
      enabled: 1,
      expires_at: '2025-01-01',
    },
  ]);
  const env = {
    DB: db,
    VERTEX_GATEWAY_URL: 'https://example-gateway.run.app',
    VERTEX_GATEWAY_API_KEY: 'sk-env-secret',
  };
  const res = await callAiChatCompletions({
    env,
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 503);
  assert.equal(res.code, 'AI_UNCONFIGURED');
});

test('Scheme B: parseGcpBudgetPayload & shouldTriggerBudgetStop handle Pub/Sub and direct payloads', () => {
  const rawData = JSON.stringify({
    budgetDisplayName: 'GCP $300 Guard',
    costAmount: 265.5,
    budgetAmount: 260,
    currencyCode: 'USD',
    alertThresholdExceeded: 1.0,
    costIntervalStart: '2026-12-01T00:00:00Z',
  });
  const encoded = btoa(rawData);
  const parsed = parseGcpBudgetPayload({
    message: {
      messageId: 'pubsub-msg-001',
      data: encoded,
      attributes: { billingAccountId: '012345-ABCDEF-678901' },
    },
  });
  assert.equal(parsed.messageId, 'pubsub-msg-001');
  assert.equal(parsed.costAmount, 265.5);
  assert.equal(parsed.budgetAmount, 260);
  assert.equal(parsed.alertThresholdExceeded, 1.0);
  assert.equal(shouldTriggerBudgetStop(parsed), true);
  assert.equal(
    shouldTriggerBudgetStop({ costAmount: 130, budgetAmount: 260, alertThresholdExceeded: 0.5 }),
    false,
  );
});

test('Scheme B: webhook auth guards (503 / 401), warn_only, idempotent stop, and auto-disable billing', async () => {
  clearVertexSaTokenCache();
  const envBase = {
    SESSION_SECRET: 'test-session-secret-abcdef123456',
    ADMIN_EMAIL: 'admin@example.test',
  };
  const saJson = await generateTestSaJson('proj-alpha');
  const encryptedSa = await encryptSecret(saJson, envBase);
  const db = createBudgetMockDb([
    {
      id: 'aip_alpha',
      name: 'GCP Alpha',
      provider_type: 'vertex_sa',
      base_url: 'https://aiplatform.googleapis.com',
      api_key_enc: encryptedSa,
      role: 'primary',
      enabled: 1,
      gcp_project_id: 'proj-alpha',
      gcp_auto_disable_billing: 1,
    },
    {
      id: 'aip_fallback',
      name: 'DeepSeek Backup',
      provider_type: 'deepseek',
      role: 'fallback',
      enabled: 1,
    },
  ]);
  const env = { ...envBase, DB: db };

  // 503 when secret missing
  const res503 = await gcpBudgetHookPost({
    request: new Request('https://solaris-sub.xyz/api/internal/gcp-budget-hook', {
      method: 'POST',
      body: '{}',
    }),
    env,
  });
  assert.equal(res503.status, 503);

  // 401 when token invalid
  const envWithSecret = { ...env, GCP_BUDGET_HOOK_SECRET: 'hook-secret-xyz' };
  const res401 = await gcpBudgetHookPost({
    request: new Request('https://solaris-sub.xyz/api/internal/gcp-budget-hook?token=wrong', {
      method: 'POST',
      body: '{}',
    }),
    env: envWithSecret,
  });
  assert.equal(res401.status, 401);

  // warn_only below threshold (0.5)
  const warnPayload = parseGcpBudgetPayload({
    message: {
      messageId: 'msg-warn-1',
      data: btoa(JSON.stringify({ costAmount: 130, budgetAmount: 260, alertThresholdExceeded: 0.5 })),
    },
  });
  const warnRes = await handleGcpBudgetNotification({
    env: envWithSecret,
    payload: warnPayload,
    targetProjectId: 'proj-alpha',
    fetchImpl: async () => {
      throw new Error('should not call billing API on warn_only');
    },
  });
  assert.equal(warnRes.action, 'warn_only');
  assert.equal(db.profiles[0].enabled, 1);

  // Hard stop at 1.0 -> disables GCP Alpha (NOT DeepSeek fallback!) and unlinks billing
  const calls = [];
  const mockFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body });
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-oauth-tok' }), { status: 200 });
    }
    if (String(url).endsWith('/projects/proj-alpha/billingInfo') && (init.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({ billingEnabled: true }), { status: 200 });
    }
    if (String(url).endsWith('/projects/proj-alpha/billingInfo') && init.method === 'PUT') {
      assert.deepEqual(JSON.parse(init.body), { billingAccountName: '' });
      return new Response(JSON.stringify({ billingEnabled: false }), { status: 200 });
    }
    return new Response('unexpected', { status: 500 });
  };

  const stopPayload = parseGcpBudgetPayload({
    message: {
      messageId: 'msg-stop-1',
      data: btoa(JSON.stringify({ costAmount: 261, budgetAmount: 260, alertThresholdExceeded: 1.0 })),
    },
  });
  const stopRes = await handleGcpBudgetNotification({
    env: envWithSecret,
    payload: stopPayload,
    targetProjectId: 'proj-alpha',
    fetchImpl: mockFetch,
  });
  assert.equal(stopRes.action, 'stopped_gateway_and_billing');
  assert.deepEqual(stopRes.disabledProfileIds, ['aip_alpha']);
  assert.equal(db.profiles[0].enabled, 0);
  assert.equal(db.profiles[1].enabled, 1); // DeepSeek fallback untouched
  assert.equal(calls.some((c) => c.method === 'PUT' && c.url.includes('billingInfo')), true);

  // Idempotent duplicate replay
  const dupRes = await handleGcpBudgetNotification({
    env: envWithSecret,
    payload: stopPayload,
    targetProjectId: 'proj-alpha',
    fetchImpl: async () => {
      throw new Error('should not call billing API on duplicate message');
    },
  });
  assert.equal(dupRes.duplicate, true);

  // Admin events endpoint returns both events
  const sessionToken = await signToken(
    { uid: 'admin-1', v: SESSION_TOKEN_VERSION, exp: Date.now() + 3600_000 },
    envWithSecret.SESSION_SECRET,
  );
  const eventsRes = await adminBudgetEventsGet({
    request: new Request('https://solaris-sub.xyz/api/admin/gcp-budget-events', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionToken)}` },
    }),
    env: envWithSecret,
  });
  assert.equal(eventsRes.status, 200);
  const eventsJson = await eventsRes.json();
  assert.equal(eventsJson.hookConfigured, true);
  assert.equal(eventsJson.events.length, 2);
});
