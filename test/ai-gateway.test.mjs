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
  callAiChatCompletionsStream,
  clearRestrictedModelCache,
  fetchProviderModels,
  fetchWithHeaderTimeout,
  isModelLevelFallbackError,
  normalizeVertexGatewayBaseUrl,
  fetchProviderRemoteBalance,
  resolveChatCompletionsUrl,
  resolveModelsUrl,
  resolveTargetModel,
  sanitizeErrorMessage,
  todayUtc,
} from '../functions/_lib/ai-gateway.js';
import { onRequestPost as internalChatCompletionsPost } from '../functions/api/internal/ai/chat/completions.js';
import { onRequestGet as internalModelsGet } from '../functions/api/internal/ai/models.js';
import { onRequestPost as adminModelsPost } from '../functions/api/admin/ai-providers/models.js';
import { onRequestPost as adminImportEnvPost } from '../functions/api/admin/ai-providers/import-env.js';
import {
  onRequestGet as adminProvidersGet,
  onRequestPost as adminProvidersPost,
} from '../functions/api/admin/ai-providers.js';
import {
  clearVertexSaTokenCache,
  extractVertexLocation,
  getVertexSaAccessToken,
  maskVertexServiceAccount,
  normalizeVertexSaBaseUrl,
  parseVertexServiceAccountJson,
} from '../functions/_lib/vertex-sa-auth.js';
import { SESSION_COOKIE_NAME, SESSION_TOKEN_VERSION, signToken } from '../functions/_lib/auth.js';

function createMockDb(initialRows = [], initialDailyUsage = []) {
  const rows = initialRows.map((r) => ({
    total_requests: 0,
    total_prompt_tokens: 0,
    total_completion_tokens: 0,
    cooldown_until: null,
    daily_request_limit: null,
    available_models_json: null,
    models_fetched_at: null,
    remote_balance_json: null,
    ...r,
  }));
  const dailyUsage = initialDailyUsage.map((u) => ({ ...u }));

  return {
    rows,
    dailyUsage,
    prepare(sql) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          if (normalized.startsWith('SELECT id, email, name, avatar_url FROM users WHERE id = ?')) {
            const [uid] = bound;
            if (uid === 'admin-1') {
              return { id: 'admin-1', email: 'admin@example.test', name: 'Admin', avatar_url: null };
            }
            return null;
          }
          if (
            normalized.startsWith('SELECT * FROM ai_provider_profiles WHERE id = ?') ||
            (normalized.includes('FROM ai_provider_profiles WHERE id = ?') && normalized.startsWith('SELECT'))
          ) {
            const [id] = bound;
            return rows.find((r) => r.id === id) || null;
          }
          if (normalized.includes('COALESCE(SUM(requests), 0)') && normalized.includes('FROM ai_provider_usage_daily')) {
            return {
              requests: dailyUsage.reduce((acc, u) => acc + Number(u.requests || 0), 0),
              prompt_tokens: dailyUsage.reduce((acc, u) => acc + Number(u.prompt_tokens || 0), 0),
              completion_tokens: dailyUsage.reduce((acc, u) => acc + Number(u.completion_tokens || 0), 0),
              errors: dailyUsage.reduce((acc, u) => acc + Number(u.errors || 0), 0),
            };
          }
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
          if (
            normalized.startsWith('SELECT provider_id, requests') &&
            normalized.includes('FROM ai_provider_usage_daily WHERE day = ?')
          ) {
            const [day] = bound;
            return { results: dailyUsage.filter((u) => u.day === day) };
          }
          if (
            normalized.includes('FROM ai_provider_usage_daily') &&
            normalized.includes("WHERE provider_id = '__env_fallback__'")
          ) {
            return { results: dailyUsage.filter((u) => u.provider_id === '__env_fallback__') };
          }
          if (
            normalized.includes('FROM ai_provider_profiles') &&
            normalized.includes("WHERE provider_type = 'vertex_gateway'")
          ) {
            return { results: rows.filter((r) => r.provider_type === 'vertex_gateway') };
          }
          if (
            normalized.includes('FROM ai_provider_profiles') &&
            normalized.includes("ORDER BY CASE role WHEN 'primary' THEN 0 WHEN 'fallback' THEN 1 ELSE 2 END")
          ) {
            const rank = (role) => (role === 'primary' ? 0 : role === 'fallback' ? 1 : 2);
            const results = [...rows].sort((a, b) => {
              const diff = rank(a.role) - rank(b.role);
              if (diff !== 0) return diff;
              return String(b.updated_at).localeCompare(String(a.updated_at));
            });
            return { results };
          }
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
          if (normalized.includes('SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?, cooldown_until = NULL')) {
            const [status, error, latencyMs, checkedAt, id] = bound;
            const target = rows.find((r) => r.id === id);
            if (target) {
              target.last_status = status;
              target.last_error = error;
              target.last_latency_ms = latencyMs;
              target.last_checked_at = checkedAt;
              target.cooldown_until = null;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (normalized.includes('SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?, cooldown_until = ?')) {
            const [status, error, latencyMs, checkedAt, cooldownUntil, id] = bound;
            const target = rows.find((r) => r.id === id);
            if (target) {
              target.last_status = status;
              target.last_error = error;
              target.last_latency_ms = latencyMs;
              target.last_checked_at = checkedAt;
              target.cooldown_until = cooldownUntil;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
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
          if (normalized.startsWith('UPDATE ai_provider_profiles SET total_requests = COALESCE(total_requests, 0) + ?')) {
            const [reqs, pTok, cTok, id] = bound;
            const target = rows.find((r) => r.id === id);
            if (target) {
              target.total_requests = Number(target.total_requests || 0) + Number(reqs || 0);
              target.total_prompt_tokens = Number(target.total_prompt_tokens || 0) + Number(pTok || 0);
              target.total_completion_tokens = Number(target.total_completion_tokens || 0) + Number(cTok || 0);
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (normalized.startsWith('UPDATE ai_provider_profiles SET total_requests =') && normalized.includes('estimated_spend_usd = COALESCE(estimated_spend_usd, 0) + ?')) {
            const [pTok, cTok, deltaUsd, id] = bound;
            const target = rows.find((r) => r.id === id);
            if (target) {
              target.total_requests = Number(target.total_requests || 0) + 1;
              target.total_prompt_tokens = Number(target.total_prompt_tokens || 0) + Number(pTok || 0);
              target.total_completion_tokens = Number(target.total_completion_tokens || 0) + Number(cTok || 0);
              target.estimated_spend_usd = Number(target.estimated_spend_usd || 0) + Number(deltaUsd || 0);
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (normalized.startsWith('UPDATE ai_provider_profiles SET total_requests =')) {
            const [pTok, cTok, id] = bound;
            const target = rows.find((r) => r.id === id);
            if (target) {
              target.total_requests = Number(target.total_requests || 0) + 1;
              target.total_prompt_tokens = Number(target.total_prompt_tokens || 0) + Number(pTok || 0);
              target.total_completion_tokens = Number(target.total_completion_tokens || 0) + Number(cTok || 0);
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (normalized.startsWith('INSERT INTO ai_provider_profiles') && bound.length === 22) {
            const [
              id, name, providerType, baseUrl, apiKeyEnc, keyHint, defaultModel,
              allowModelOverride, role, enabled, dailyLimit, budgetNote, expiresAt,
              budgetLimitUsd, inputPricePerM, outputPricePerM, gcpProjectId, gcpAutoDisableBilling,
              availableModelsJson, modelsFetchedAt, createdAt, updatedAt,
            ] = bound;
            rows.push({
              id,
              name,
              provider_type: providerType,
              base_url: baseUrl,
              api_key_enc: apiKeyEnc,
              key_hint: keyHint,
              default_model: defaultModel,
              allow_model_override: allowModelOverride,
              role,
              enabled,
              daily_request_limit: dailyLimit,
              budget_note: budgetNote,
              expires_at: expiresAt,
              budget_limit_usd: budgetLimitUsd,
              input_price_per_m: inputPricePerM,
              output_price_per_m: outputPricePerM,
              estimated_spend_usd: 0,
              budget_stop_reason: null,
              gcp_project_id: gcpProjectId,
              gcp_auto_disable_billing: gcpAutoDisableBilling,
              cooldown_until: null,
              available_models_json: availableModelsJson,
              models_fetched_at: modelsFetchedAt,
              remote_balance_json: null,
              total_requests: 0,
              total_prompt_tokens: 0,
              total_completion_tokens: 0,
              last_status: 'unknown',
              last_error: null,
              last_latency_ms: null,
              last_checked_at: null,
              last_alerted_at: null,
              created_at: createdAt,
              updated_at: updatedAt,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (normalized.startsWith('INSERT INTO ai_provider_profiles') && bound.length === 17) {
            const [
              id, name, providerType, baseUrl, apiKeyEnc, keyHint, defaultModel,
              allowModelOverride, role, enabled, dailyLimit, budgetNote, expiresAt,
              availableModelsJson, modelsFetchedAt, createdAt, updatedAt,
            ] = bound;
            rows.push({
              id,
              name,
              provider_type: providerType,
              base_url: baseUrl,
              api_key_enc: apiKeyEnc,
              key_hint: keyHint,
              default_model: defaultModel,
              allow_model_override: allowModelOverride,
              role,
              enabled,
              daily_request_limit: dailyLimit,
              budget_note: budgetNote,
              expires_at: expiresAt,
              cooldown_until: null,
              available_models_json: availableModelsJson,
              models_fetched_at: modelsFetchedAt,
              remote_balance_json: null,
              total_requests: 0,
              total_prompt_tokens: 0,
              total_completion_tokens: 0,
              last_status: 'unknown',
              last_error: null,
              last_latency_ms: null,
              last_checked_at: null,
              last_alerted_at: null,
              created_at: createdAt,
              updated_at: updatedAt,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (normalized.startsWith('INSERT INTO ai_provider_profiles')) {
            const [id, name, baseUrl, apiKeyEnc, keyHint, defaultModel, budgetNote, createdAt, updatedAt] = bound;
            rows.push({
              id,
              name,
              provider_type: 'vertex_gateway',
              base_url: baseUrl,
              api_key_enc: apiKeyEnc,
              key_hint: keyHint,
              default_model: defaultModel,
              allow_model_override: 0,
              role: 'primary',
              enabled: 1,
              daily_request_limit: null,
              budget_note: budgetNote,
              expires_at: null,
              cooldown_until: null,
              available_models_json: null,
              models_fetched_at: null,
              remote_balance_json: null,
              total_requests: 0,
              total_prompt_tokens: 0,
              total_completion_tokens: 0,
              last_status: 'unknown',
              last_error: null,
              last_latency_ms: null,
              last_checked_at: null,
              last_alerted_at: null,
              created_at: createdAt,
              updated_at: updatedAt,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (
            normalized.startsWith('INSERT INTO ai_provider_usage_daily') &&
            normalized.includes('requests = requests + excluded.requests')
          ) {
            const [providerId, day, reqs, pTok, cTok, errs, updatedAt] = bound;
            let row = dailyUsage.find((u) => u.provider_id === providerId && u.day === day);
            if (!row) {
              row = {
                provider_id: providerId,
                day,
                requests: Number(reqs || 0),
                prompt_tokens: Number(pTok || 0),
                completion_tokens: Number(cTok || 0),
                errors: Number(errs || 0),
                updated_at: updatedAt,
              };
              dailyUsage.push(row);
            } else {
              row.requests = Number(row.requests || 0) + Number(reqs || 0);
              row.prompt_tokens = Number(row.prompt_tokens || 0) + Number(pTok || 0);
              row.completion_tokens = Number(row.completion_tokens || 0) + Number(cTok || 0);
              row.errors = Number(row.errors || 0) + Number(errs || 0);
              row.updated_at = updatedAt;
            }
            return { success: true, meta: { changes: 1 } };
          }
          if (normalized.startsWith("DELETE FROM ai_provider_usage_daily WHERE provider_id = '__env_fallback__'")) {
            let removed = 0;
            for (let i = dailyUsage.length - 1; i >= 0; i -= 1) {
              if (dailyUsage[i].provider_id === '__env_fallback__') {
                dailyUsage.splice(i, 1);
                removed += 1;
              }
            }
            return { success: true, meta: { changes: removed } };
          }
          if (normalized.startsWith('UPDATE ai_provider_profiles SET available_models_json =')) {
            const [modelsJson, fetchedAt, id] = bound;
            const target = rows.find((r) => r.id === id);
            if (target) {
              target.available_models_json = modelsJson;
              target.models_fetched_at = fetchedAt;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (normalized.startsWith('INSERT INTO ai_provider_usage_daily') && normalized.includes('errors = errors + 1')) {
            const [providerId, day, updatedAt] = bound;
            let row = dailyUsage.find((u) => u.provider_id === providerId && u.day === day);
            if (!row) {
              row = { provider_id: providerId, day, requests: 0, prompt_tokens: 0, completion_tokens: 0, errors: 1, updated_at: updatedAt };
              dailyUsage.push(row);
            } else {
              row.errors = Number(row.errors || 0) + 1;
              row.updated_at = updatedAt;
            }
            return { success: true, meta: { changes: 1 } };
          }
          if (normalized.startsWith('INSERT INTO ai_provider_usage_daily') && normalized.includes('requests = requests + 1')) {
            const [providerId, day, pTok, cTok, updatedAt] = bound;
            let row = dailyUsage.find((u) => u.provider_id === providerId && u.day === day);
            if (!row) {
              row = {
                provider_id: providerId,
                day,
                requests: 1,
                prompt_tokens: Number(pTok || 0),
                completion_tokens: Number(cTok || 0),
                errors: 0,
                updated_at: updatedAt,
              };
              dailyUsage.push(row);
            } else {
              row.requests = Number(row.requests || 0) + 1;
              row.prompt_tokens = Number(row.prompt_tokens || 0) + Number(pTok || 0);
              row.completion_tokens = Number(row.completion_tokens || 0) + Number(cTok || 0);
              row.updated_at = updatedAt;
            }
            return { success: true, meta: { changes: 1 } };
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

  assert.equal(
    resolveTargetModel({ candidate: lockedPrimary, isPrimaryAttempt: true, requestedModel: 'gpt-4o' }),
    'gemini-3.8-flash',
  );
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
    const res1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      messages: [{ role: 'user', content: 'hi' }],
      model: 'gpt-4o',
    });
    assert.equal(res1.ok, true);
    assert.equal(sentBodies[0].model, 'deepseek-chat');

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

test('callAiChatCompletions: primary success records last_status=ok and usage tokens in D1', async () => {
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
        usage: { prompt_tokens: 120, completion_tokens: 45 },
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

    // Usage accounting assertions
    assert.equal(db.rows[0].total_requests, 1);
    assert.equal(db.rows[0].total_prompt_tokens, 120);
    assert.equal(db.rows[0].total_completion_tokens, 45);
    const todayRec = db.dailyUsage.find((u) => u.provider_id === 'prof-primary' && u.day === todayUtc());
    assert.ok(todayRec);
    assert.equal(todayRec.requests, 1);
    assert.equal(todayRec.prompt_tokens, 120);
    assert.equal(todayRec.completion_tokens, 45);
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
    assert.ok(db.rows[0].cooldown_until, '429 must set 60s cooldown_until');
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

test('callAiChatCompletions: tiered multi-active balancing, daily limit skip, 60s cooldown bypass & cross-pool alert boundary', async () => {
  const secretEnv = {
    AI_KEY_ENCRYPTION_SECRET: 'test-secret-pool-lb',
    RESEND_API_KEY: 're_test_pool_key',
    ADMIN_EMAIL: 'admin@example.test',
  };
  const encA = await encryptSecret('sk-primary-a-1111', secretEnv);
  const encB = await encryptSecret('sk-primary-b-2222', secretEnv);
  const encF = await encryptSecret('sk-fallback-c-3333', secretEnv);
  const day = todayUtc();

  const db = createMockDb(
    [
      {
        id: 'primary-a',
        name: '主线 A',
        provider_type: 'vertex_gateway',
        base_url: 'https://primary-a.example.test',
        api_key_enc: encA,
        key_hint: 'sk-p...1111',
        default_model: 'gemini-3.8-flash',
        role: 'primary',
        enabled: 1,
        daily_request_limit: 10,
        updated_at: '2026-12-17T02:00:00.000Z',
      },
      {
        id: 'primary-b',
        name: '主线 B',
        provider_type: 'google_aistudio',
        base_url: 'https://primary-b.example.test/v1beta/openai',
        api_key_enc: encB,
        key_hint: 'sk-p...2222',
        default_model: 'gemini-2.5-flash',
        role: 'primary',
        enabled: 1,
        daily_request_limit: 2,
        updated_at: '2026-12-17T01:00:00.000Z',
      },
      {
        id: 'fallback-c',
        name: '付费备用 C',
        provider_type: 'openai',
        base_url: 'https://api.openai.com/v1',
        api_key_enc: encF,
        key_hint: 'sk-f...3333',
        default_model: 'gpt-4o-mini',
        role: 'fallback',
        enabled: 1,
        updated_at: '2026-12-17T00:00:00.000Z',
      },
    ],
    [
      { provider_id: 'primary-a', day, requests: 5, prompt_tokens: 0, completion_tokens: 0, errors: 0, updated_at: '2026-12-17T00:00:00.000Z' },
      { provider_id: 'primary-b', day, requests: 1, prompt_tokens: 0, completion_tokens: 0, errors: 0, updated_at: '2026-12-17T00:00:00.000Z' },
    ],
  );

  const originalFetch = globalThis.fetch;
  const resendCalls = [];
  const calledUrls = [];
  const pending = [];
  let failPrimaryA = false;
  let failPrimaryB = false;

  globalThis.fetch = async (url, init) => {
    if (url === 'https://api.resend.com/emails') {
      resendCalls.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: 'email-pool' }), { status: 200 });
    }
    calledUrls.push(url);
    if (url === 'https://primary-a.example.test/v1/chat/completions') {
      if (failPrimaryA) return new Response('429 primary A', { status: 429 });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'from A' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://primary-b.example.test/v1beta/openai/chat/completions') {
      if (failPrimaryB) return new Response('429 primary B', { status: 429 });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'from B' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://api.openai.com/v1/chat/completions') {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'from fallback C' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    // 1. B has fewer today requests (1 vs 5), so B must be picked first
    const r1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'req 1' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r1.ok, true);
    assert.equal(r1.providerId, 'primary-b');

    // 2. Now B has 2 requests == daily_request_limit(2), so B is skipped and A is picked
    const r2 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'req 2' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r2.ok, true);
    assert.equal(r2.providerId, 'primary-a');

    // 3. Raise B's daily limit so both A and B are eligible; make B fail 429 -> intra-pool switch to A
    // Must set cooldown on B, succeed on A, and NOT send a Resend alert!
    db.rows.find((r) => r.id === 'primary-b').daily_request_limit = 100;
    failPrimaryB = true;
    const r3 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'req 3' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r3.ok, true);
    assert.equal(r3.providerId, 'primary-a');
    assert.ok(db.rows.find((r) => r.id === 'primary-b').cooldown_until, 'B must enter 60s cooldown');
    assert.equal(resendCalls.length, 0, 'intra-pool primary->primary switch must NOT send Resend alert');

    // 4. Next request must bypass cooled B and hit healthy A directly (first URL called is A)
    calledUrls.length = 0;
    const r4 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'req 4' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r4.ok, true);
    assert.equal(r4.providerId, 'primary-a');
    assert.equal(calledUrls[0], 'https://primary-a.example.test/v1/chat/completions');

    // 5. Now BOTH primary A and primary B fail 429 -> cross-pool failover to fallback C -> MUST send 1 Resend alert
    failPrimaryA = true;
    const r5 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'req 5' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r5.ok, true);
    assert.equal(r5.providerId, 'fallback-c');
    assert.equal(resendCalls.length, 1, 'cross-pool failover to fallback MUST send Resend alert');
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

test('internal proxy onRequestPost (stream: true): fails over on 429, streams SSE chunks intact, and records usage tokens', async () => {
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
    'data: {"id":"cmpl-1","choices":[],"usage":{"prompt_tokens":88,"completion_tokens":34}}\n\n',
    'data: [DONE]\n\n',
  ];

  globalThis.fetch = async (url, init) => {
    const parsedBody = JSON.parse(init.body);
    assert.equal(parsedBody.stream, true);

    if (url === 'https://stream-primary.example.test/v1/chat/completions') {
      return new Response('Rate limit exceeded', { status: 429 });
    }
    if (url === 'https://api.openai.com/v1/chat/completions') {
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

    assert.equal(res.status, 200);
    assert.match(res.headers.get('Content-Type') || '', /text\/event-stream/);
    assert.equal(res.headers.get('X-Solaris-Provider'), 'openai');
    assert.equal(res.headers.get('X-Solaris-Provider-Id'), 'prof-stream-fallback');
    assert.equal(res.headers.get('X-Solaris-Failover'), 'true');

    const text = await res.text();
    await Promise.all(pending.splice(0));

    assert.equal(text, sseChunks.join(''));
    assert.equal(db.rows[0].last_status, 'error');
    assert.equal(db.rows[1].last_status, 'ok');

    // Streaming usage accounting assertions
    assert.equal(db.rows[1].total_requests, 1);
    assert.equal(db.rows[1].total_prompt_tokens, 88);
    assert.equal(db.rows[1].total_completion_tokens, 34);
    const fbDaily = db.dailyUsage.find(
      (u) => u.provider_id === 'prof-stream-fallback' && u.day === todayUtc(),
    );
    assert.ok(fbDaily);
    assert.equal(fbDaily.requests, 1);
    assert.equal(fbDaily.prompt_tokens, 88);
    assert.equal(fbDaily.completion_tokens, 34);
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

  const badRes = await internalModelsGet({
    request: new Request('https://solaris-sub.xyz/api/internal/ai/models', {
      headers: { Authorization: 'Bearer wrong-token' },
    }),
    env,
  });
  assert.equal(badRes.status, 401);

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

test('real model discovery: resolveModelsUrl (all 6 presets), fetchProviderModels & POST /api/admin/ai-providers/models', async () => {
  assert.equal(
    resolveModelsUrl('vertex_gateway', 'https://gw.example.run.app/'),
    'https://gw.example.run.app/v1/models',
  );
  assert.equal(
    resolveModelsUrl('openai', 'https://api.openai.com/v1'),
    'https://api.openai.com/v1/models',
  );
  assert.equal(
    resolveModelsUrl('google_aistudio', 'https://generativelanguage.googleapis.com/v1beta/openai'),
    'https://generativelanguage.googleapis.com/v1beta/openai/models',
  );
  assert.equal(
    resolveModelsUrl('deepseek', 'https://api.deepseek.com'),
    'https://api.deepseek.com/models',
  );
  assert.equal(
    resolveModelsUrl('openrouter', 'https://openrouter.ai/api/v1'),
    'https://openrouter.ai/api/v1/models',
  );
  assert.equal(
    resolveModelsUrl('openai_compat', 'https://custom.example.com/v1/chat/completions'),
    'https://custom.example.com/v1/models',
  );

  const secretEnv = {
    AI_KEY_ENCRYPTION_SECRET: 'test-secret-models-endpoint',
    SESSION_SECRET: 'test-session-secret-models',
    ADMIN_EMAIL: 'admin@example.test',
  };
  const encKey = await encryptSecret('sk-openai-models-5555', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-oai',
      name: 'OpenAI Official',
      provider_type: 'openai',
      base_url: 'https://api.openai.com/v1',
      api_key_enc: encKey,
      key_hint: 'sk-o...5555',
      default_model: 'gpt-4o-mini',
      role: 'primary',
      enabled: 1,
      updated_at: '2026-12-17T00:00:00.000Z',
    },
  ]);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/models');
    assert.equal(init.headers.Authorization, 'Bearer sk-openai-models-5555');
    return new Response(
      JSON.stringify({
        data: [
          { id: 'gpt-4o' },
          { id: 'gpt-4o-mini' },
          { id: 'gpt-4o' }, // duplicate
          { id: 'o3-mini' },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    // Direct helper check
    const direct = await fetchProviderModels({
      providerType: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-openai-models-5555',
    });
    assert.equal(direct.ok, true);
    assert.deepEqual(direct.models, ['gpt-4o', 'gpt-4o-mini', 'o3-mini']);

    // Admin endpoint check + D1 persistence
    const adminToken = await signToken(
      { v: SESSION_TOKEN_VERSION, uid: 'admin-1', exp: Date.now() + 60_000 },
      secretEnv.SESSION_SECRET,
    );
    const req = new Request('https://solaris-sub.xyz/api/admin/ai-providers/models', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: 'prof-oai' }),
    });
    const res = await adminModelsPost({ request: req, env: { ...secretEnv, DB: db } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.ok, true);
    assert.deepEqual(body.result.models, ['gpt-4o', 'gpt-4o-mini', 'o3-mini']);
    assert.deepEqual(JSON.parse(db.rows[0].available_models_json), ['gpt-4o', 'gpt-4o-mini', 'o3-mini']);
    assert.ok(db.rows[0].models_fetched_at);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchProviderRemoteBalance: parses DeepSeek & OpenRouter balances and marks unsupported providers', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url === 'https://api.deepseek.com/user/balance') {
      return new Response(
        JSON.stringify({
          is_available: true,
          balance_infos: [
            { currency: 'CNY', total_balance: '12.50' },
            { currency: 'USD', total_balance: '1.80' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://openrouter.ai/api/v1/auth/key') {
      return new Response(
        JSON.stringify({
          data: { usage: 1.234, limit_remaining: 8.766, limit: 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected balance URL: ${url}`);
  };

  try {
    const ds = await fetchProviderRemoteBalance({
      providerType: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-ds-test-1234',
    });
    assert.equal(ds.ok, true);
    assert.equal(ds.supported, true);
    assert.equal(ds.display, 'CNY 12.50 / USD 1.80');

    const or = await fetchProviderRemoteBalance({
      providerType: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-or-test-1234',
    });
    assert.equal(or.ok, true);
    assert.equal(or.supported, true);
    assert.equal(or.display, '已用 $1.23 / 剩余 $8.77');

    const oai = await fetchProviderRemoteBalance({
      providerType: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-oai-test-1234',
    });
    assert.equal(oai.ok, true);
    assert.equal(oai.supported, false);

    const vg = await fetchProviderRemoteBalance({
      providerType: 'vertex_gateway',
      baseUrl: 'https://gw.example.run.app',
      apiKey: 'sk-vg-test-1234',
    });
    assert.equal(vg.ok, true);
    assert.equal(vg.supported, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('__env_fallback__ accounting: non-stream, stream SSE usage & 429 errors recorded in ai_provider_usage_daily', async () => {
  const db = createMockDb([]);
  const env = {
    DB: db,
    VERTEX_GATEWAY_URL: 'https://env-gw.example.test/v1/',
    VERTEX_GATEWAY_API_KEY: 'sk-env-fallback-9999',
    VERTEX_GATEWAY_MODEL: 'gemini-3.8-flash',
  };
  assert.equal(normalizeVertexGatewayBaseUrl('https://ENV-GW.example.test/v1/'), 'https://env-gw.example.test');

  const originalFetch = globalThis.fetch;
  const pending = [];
  let mode = 'nonstream';
  const sseChunks = [
    'data: {"id":"cmpl-env-s","choices":[{"delta":{"content":"Hi"}}]}\n\n',
    'data: {"id":"cmpl-env-s","choices":[],"usage":{"prompt_tokens":40,"completion_tokens":15}}\n\n',
    'data: [DONE]\n\n',
  ];

  globalThis.fetch = async (url) => {
    assert.equal(url, 'https://env-gw.example.test/v1/chat/completions');
    if (mode === 'nonstream') {
      return new Response(
        JSON.stringify({
          id: 'cmpl-env-1',
          model: 'gemini-3.8-flash',
          choices: [{ message: { role: 'assistant', content: 'OK env' } }],
          usage: { prompt_tokens: 100, completion_tokens: 25 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (mode === 'stream') {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of sseChunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }
    return new Response('Too many requests', { status: 429 });
  };

  try {
    // 1. Non-stream success
    const r1 = await callAiChatCompletions({
      env,
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'ping 1' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r1.ok, true);
    assert.equal(r1.providerId, '__env_fallback__');

    // 2. Stream success
    mode = 'stream';
    const r2 = await callAiChatCompletionsStream({
      env,
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'ping 2' }],
    });
    assert.equal(r2.ok, true);
    const streamText = await new Response(r2.stream).text();
    await Promise.all(pending.splice(0));
    assert.equal(streamText, sseChunks.join(''));

    // 3. 429 error
    mode = 'error429';
    const r3 = await callAiChatCompletions({
      env,
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'ping 3' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r3.ok, false);
    assert.equal(r3.status, 429);

    const rec = db.dailyUsage.find((u) => u.provider_id === '__env_fallback__' && u.day === todayUtc());
    assert.ok(rec, '__env_fallback__ daily usage record must exist');
    assert.equal(rec.requests, 2);
    assert.equal(rec.prompt_tokens, 140);
    assert.equal(rec.completion_tokens, 40);
    assert.equal(rec.errors, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/admin/ai-providers/import-env: imports env as primary, losslessly migrates usage without double counting, and deduplicates repeat calls', async () => {
  const day = todayUtc();
  const db = createMockDb(
    [],
    [
      {
        provider_id: '__env_fallback__',
        day: '2026-12-16',
        requests: 3,
        prompt_tokens: 300,
        completion_tokens: 90,
        errors: 1,
        updated_at: '2026-12-16T12:00:00.000Z',
      },
      {
        provider_id: '__env_fallback__',
        day,
        requests: 2,
        prompt_tokens: 200,
        completion_tokens: 60,
        errors: 0,
        updated_at: `${day}T12:00:00.000Z`,
      },
    ],
  );
  const env = {
    DB: db,
    AI_KEY_ENCRYPTION_SECRET: 'test-secret-import-env',
    SESSION_SECRET: 'test-session-secret-import-env',
    ADMIN_EMAIL: 'admin@example.test',
    VERTEX_GATEWAY_URL: 'https://gw-import.example.run.app/v1/',
    VERTEX_GATEWAY_API_KEY: 'sk-vertex-import-key-8888',
    VERTEX_GATEWAY_MODEL: 'gemini-3.8-flash',
  };

  const adminToken = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: 'admin-1', exp: Date.now() + 60_000 },
    env.SESSION_SECRET,
  );

  // Check GET before import: alreadyImported=false, todayUsage reflects __env_fallback__, allTimeSummary=5
  const preGetRes = await adminProvidersGet({
    request: new Request('https://solaris-sub.xyz/api/admin/ai-providers', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    }),
    env,
  });
  assert.equal(preGetRes.status, 200);
  const preGet = await preGetRes.json();
  assert.equal(preGet.envFallback.configured, true);
  assert.equal(preGet.envFallback.alreadyImported, false);
  assert.equal(preGet.envFallback.todayUsage.requests, 2);
  assert.equal(preGet.allTimeSummary.requests, 5);
  assert.equal(preGet.allTimeSummary.promptTokens, 500);

  // First import -> 201 + lossless migration + no double counting
  const res1 = await adminImportEnvPost({
    request: new Request('https://solaris-sub.xyz/api/admin/ai-providers/import-env', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    }),
    env,
  });
  assert.equal(res1.status, 201);
  const body1 = await res1.json();
  assert.equal(body1.imported, true);
  assert.equal(body1.alreadyExists, false);
  assert.equal(body1.profile.role, 'primary');
  assert.equal(body1.profile.providerType, 'vertex_gateway');
  assert.equal(body1.profile.keyHint, 'sk-v...8888');
  assert.deepEqual(body1.migratedUsage, {
    requests: 5,
    promptTokens: 500,
    completionTokens: 150,
    errors: 1,
  });
  assert.equal(body1.profile.usage.totalRequests, 5);
  assert.equal(body1.profile.usage.totalPromptTokens, 500);
  assert.equal(body1.profile.usage.totalCompletionTokens, 150);
  assert.equal(body1.profile.usage.todayRequests, 2);

  // Verify old __env_fallback__ rows deleted (no double counting)
  assert.equal(db.dailyUsage.filter((u) => u.provider_id === '__env_fallback__').length, 0);
  assert.equal(db.dailyUsage.filter((u) => u.provider_id === body1.profile.id).length, 2);

  // Check GET after import: alreadyImported=true, allTimeSummary still 5 (no double counting)
  const postGetRes = await adminProvidersGet({
    request: new Request('https://solaris-sub.xyz/api/admin/ai-providers', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    }),
    env,
  });
  const postGet = await postGetRes.json();
  assert.equal(postGet.envFallback.alreadyImported, true);
  assert.equal(postGet.allTimeSummary.requests, 5);

  // Second import -> 200 idempotent dedup
  const res2 = await adminImportEnvPost({
    request: new Request('https://solaris-sub.xyz/api/admin/ai-providers/import-env', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    }),
    env,
  });
  assert.equal(res2.status, 200);
  const body2 = await res2.json();
  assert.equal(body2.imported, false);
  assert.equal(body2.alreadyExists, true);
  assert.equal(db.rows.length, 1);
});


async function generateMockServiceAccountFixture(projectId = 'solaris-test-proj-300') {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8Buf = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const b64 = Buffer.from(pkcs8Buf).toString('base64');
  const pemBody = b64.match(/.{1,64}/g).join('\n');
  const privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----\n`;
  const saObj = {
    type: 'service_account',
    project_id: projectId,
    private_key_id: 'kid-unit-test-001',
    private_key: privateKeyPem,
    client_email: `vertex-caller@${projectId}.iam.gserviceaccount.com`,
    token_uri: 'https://oauth2.googleapis.com/token',
  };
  return { saObj, saJson: JSON.stringify(saObj), publicKey: keyPair.publicKey };
}

test('vertex-sa-auth: parses SA JSON, masks project_id, signs verifiable RS256 JWT & caches access token', async () => {
  clearVertexSaTokenCache();
  const { saJson, publicKey } = await generateMockServiceAccountFixture('proj-jwt-verify');

  const parsed = parseVertexServiceAccountJson(saJson);
  assert.equal(parsed.project_id, 'proj-jwt-verify');
  assert.equal(maskVertexServiceAccount(parsed), 'sa:proj-jwt-verify');
  assert.equal(normalizeVertexSaBaseUrl('us-central1'), 'https://us-central1-aiplatform.googleapis.com');
  assert.equal(extractVertexLocation('https://us-central1-aiplatform.googleapis.com'), 'us-central1');
  assert.equal(extractVertexLocation('https://aiplatform.googleapis.com'), 'global');

  assert.throws(() => parseVertexServiceAccountJson('not-json'), /valid JSON/);
  assert.throws(() => parseVertexServiceAccountJson(JSON.stringify({ type: 'authorized_user' })), /service_account/);
  assert.throws(() => parseVertexServiceAccountJson(JSON.stringify({ project_id: 'x', client_email: 'a@b', private_key: 'bad' })), /private_key/);

  let tokenCalls = 0;
  let capturedJwt = '';
  const mockFetch = async (url, init) => {
    tokenCalls += 1;
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    const params = new URLSearchParams(init.body);
    assert.equal(params.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    capturedJwt = params.get('assertion');
    return new Response(JSON.stringify({ access_token: 'ya29.mock-access-token-123', expires_in: 3600 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const tok1 = await getVertexSaAccessToken({ saJson, fetchImpl: mockFetch });
  const tok2 = await getVertexSaAccessToken({ saJson, fetchImpl: mockFetch });
  assert.equal(tok1, 'ya29.mock-access-token-123');
  assert.equal(tok2, 'ya29.mock-access-token-123');
  assert.equal(tokenCalls, 1, 'second call must hit in-memory token cache');

  // Verify RS256 JWT signature with the generated public key
  const [hB64, pB64, sB64] = capturedJwt.split('.');
  assert.ok(hB64 && pB64 && sB64);
  const sigBytes = Buffer.from(sB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    sigBytes,
    new TextEncoder().encode(`${hB64}.${pB64}`),
  );
  assert.equal(verified, true, 'RS256 JWT signature must verify against public key');
});

test('callAiChatCompletions & callAiChatCompletionsStream (vertex_sa): exchanges OAuth token, prefixes google/ model, records usage & redacts secrets on error', async () => {
  clearVertexSaTokenCache();
  const { saJson, saObj } = await generateMockServiceAccountFixture('proj-vertex-direct');
  const secretEnv = { AI_KEY_ENCRYPTION_SECRET: 'test-secret-vertex-sa-gw' };
  const encSa = await encryptSecret(saJson, secretEnv);

  const db = createMockDb([
    {
      id: 'prof-vsa',
      name: 'GCP Vertex 直连',
      provider_type: 'vertex_sa',
      base_url: 'https://us-central1-aiplatform.googleapis.com',
      api_key_enc: encSa,
      key_hint: 'sa:proj-vertex-direct',
      default_model: 'gemini-2.5-flash',
      allow_model_override: 0,
      role: 'primary',
      enabled: 1,
      updated_at: '2026-12-18T00:00:00.000Z',
    },
  ]);

  const originalFetch = globalThis.fetch;
  const pending = [];
  let mode = 'ok';
  const expectedUrl =
    'https://us-central1-aiplatform.googleapis.com/v1beta1/projects/proj-vertex-direct/locations/us-central1/endpoints/openapi/chat/completions';
  const sseChunks = [
    'data: {"id":"cmpl-vsa-s","choices":[{"delta":{"content":"Vertex OK"}}]}\n\n',
    'data: {"id":"cmpl-vsa-s","choices":[],"usage":{"prompt_tokens":30,"completion_tokens":12}}\n\n',
    'data: [DONE]\n\n',
  ];

  globalThis.fetch = async (url, init) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(
        JSON.stringify({ access_token: 'ya29.vertex-secret-token-xyz', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    assert.equal(url, expectedUrl);
    assert.equal(init.headers.Authorization, 'Bearer ya29.vertex-secret-token-xyz');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'google/gemini-2.5-flash');

    if (mode === 'ok') {
      return new Response(
        JSON.stringify({
          id: 'cmpl-vsa-1',
          model: 'google/gemini-2.5-flash',
          choices: [{ message: { role: 'assistant', content: 'Hello from Vertex SA' } }],
          usage: { prompt_tokens: 70, completion_tokens: 20 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (mode === 'stream') {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of sseChunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }
    return new Response(
      `Upstream failure echoing Bearer ya29.vertex-secret-token-xyz and ${saObj.private_key}`,
      { status: 500 },
    );
  };

  try {
    const r1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hi vertex' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r1.ok, true);
    assert.equal(r1.content, 'Hello from Vertex SA');

    mode = 'stream';
    const r2 = await callAiChatCompletionsStream({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hi vertex stream' }],
    });
    assert.equal(r2.ok, true);
    const streamOut = await new Response(r2.stream).text();
    await Promise.all(pending.splice(0));
    assert.equal(streamOut, sseChunks.join(''));

    const rec = db.dailyUsage.find((u) => u.provider_id === 'prof-vsa' && u.day === todayUtc());
    assert.ok(rec);
    assert.equal(rec.requests, 2);
    assert.equal(rec.prompt_tokens, 100);
    assert.equal(rec.completion_tokens, 32);

    mode = 'error';
    const r3 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'trigger error' }],
    });
    await Promise.all(pending.splice(0));
    assert.equal(r3.ok, false);
    assert.ok(!r3.error.includes('ya29.vertex-secret-token-xyz'), 'OAuth token must be redacted');
    assert.ok(!r3.error.includes('BEGIN PRIVATE KEY'), 'private key must be redacted');
    assert.ok(!sanitizeErrorMessage(saObj.private_key, []).includes('BEGIN PRIVATE KEY'));
  } finally {
    globalThis.fetch = originalFetch;
    clearVertexSaTokenCache();
  }
});

test('POST /api/admin/ai-providers (vertex_sa): rejects invalid JSON with 400 and stores valid SA encrypted with sa:<project_id> keyHint', async () => {
  const { saJson } = await generateMockServiceAccountFixture('proj-admin-save');
  const db = createMockDb([]);
  const env = {
    DB: db,
    AI_KEY_ENCRYPTION_SECRET: 'test-secret-admin-vsa',
    SESSION_SECRET: 'test-session-secret-admin-vsa',
    ADMIN_EMAIL: 'admin@example.test',
  };
  const adminToken = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: 'admin-1', exp: Date.now() + 60_000 },
    env.SESSION_SECRET,
  );

  // Invalid JSON -> 400
  const badRes = await adminProvidersPost({
    request: new Request('https://solaris-sub.xyz/api/admin/ai-providers', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Bad Vertex SA',
        providerType: 'vertex_sa',
        baseUrl: 'us-central1',
        apiKey: '{not valid json',
        defaultModel: 'gemini-2.5-flash',
        role: 'primary',
      }),
    }),
    env,
  });
  assert.equal(badRes.status, 400);

  // Valid SA JSON -> 201 + encrypted + safe keyHint
  const okRes = await adminProvidersPost({
    request: new Request('https://solaris-sub.xyz/api/admin/ai-providers', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'GCP $300 直连主线',
        providerType: 'vertex_sa',
        baseUrl: 'us-central1',
        apiKey: saJson,
        defaultModel: 'gemini-2.5-flash',
        role: 'primary',
        enabled: true,
      }),
    }),
    env,
  });
  assert.equal(okRes.status, 201);
  const body = await okRes.json();
  assert.equal(body.profile.providerType, 'vertex_sa');
  assert.equal(body.profile.baseUrl, 'https://us-central1-aiplatform.googleapis.com');
  assert.equal(body.profile.keyHint, 'sa:proj-admin-save');
  const rawBodyText = JSON.stringify(body);
  assert.ok(!rawBodyText.includes('BEGIN PRIVATE KEY'), 'response must never leak private key');
  assert.ok(db.rows[0].api_key_enc.startsWith('v1:'), 'SA JSON must be AES-256-GCM encrypted in D1');
});

test('streaming TTFB-only timeout: long SSE body completes past timeoutMs while header hang aborts', async () => {
  clearRestrictedModelCache();
  const encoder = new TextEncoder();

  // 1. Headers return immediately (5ms), body finishes at 90ms (> timeoutMs 40ms) -> must NOT abort
  const slowBodyFetch = async (_url, init) => {
    const stream = new ReadableStream({
      start(controller) {
        init.signal?.addEventListener('abort', () => controller.error(new Error('ABORTED_MID_STREAM')));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"part1-"}}]}\n\n'));
        setTimeout(() => {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"part2"}}]}\n\n'));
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

  const okRes = await fetchWithHeaderTimeout(slowBodyFetch, 'https://example.test/stream', {}, 40);
  const fullText = await okRes.text();
  assert.ok(fullText.includes('part1-'));
  assert.ok(fullText.includes('part2'));

  // 2. Headers never arrive within 30ms -> must abort with TimeoutError
  const hungHeaderFetch = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')));
    });

  await assert.rejects(
    () => fetchWithHeaderTimeout(hungHeaderFetch, 'https://example.test/hang', {}, 30),
    (err) => err?.name === 'TimeoutError' || /timeout/i.test(String(err?.message || '')),
  );
});

test('model-level 403/404 auto-fallback & 10m cache (non-stream + stream)', async () => {
  clearRestrictedModelCache();
  assert.equal(
    isModelLevelFallbackError(403, 'Access requires an eligible paid billing account'),
    true,
  );
  assert.equal(isModelLevelFallbackError(404, 'Model not found'), true);
  assert.equal(isModelLevelFallbackError(403, 'Invalid API key credentials'), false);
  assert.equal(isModelLevelFallbackError(401, 'Unauthorized'), false);

  const secretEnv = { AI_KEY_ENCRYPTION_SECRET: 'test-secret-model-fallback' };
  const encKey = await encryptSecret('sk-primary-vertex-gw', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-single-trial',
      name: 'GCP Trial Primary',
      provider_type: 'vertex_gateway',
      base_url: 'https://trial-gw.example.run.app',
      api_key_enc: encKey,
      key_hint: 'sk-p...e-gw',
      default_model: 'gemini-3.8-flash',
      allow_model_override: 1,
      role: 'primary',
      enabled: 1,
      updated_at: '2026-12-24T00:00:00.000Z',
    },
  ]);

  const seenModels = [];
  const pending = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init = {}) => {
    const reqBody = JSON.parse(String(init.body || '{}'));
    seenModels.push({ model: reqBody.model, stream: Boolean(reqBody.stream) });

    if (reqBody.model === 'gemini-4-neon') {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'Access requires an eligible paid billing account in a supported region.',
            status: 'PERMISSION_DENIED',
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (reqBody.model === 'gemini-missing-model') {
      return new Response(JSON.stringify({ error: { message: 'Model not found' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (reqBody.stream === true) {
      const sse =
        'data: {"choices":[{"delta":{"content":"fallback-stream-ok"}}],"usage":{"prompt_tokens":5,"completion_tokens":3}}\n\ndata: [DONE]\n\n';
      return new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }
    return new Response(
      JSON.stringify({
        id: 'cmpl-fb',
        model: reqBody.model,
        choices: [{ message: { role: 'assistant', content: 'fallback-ok' } }],
        usage: { prompt_tokens: 10, completion_tokens: 4 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    // 1. First non-stream call tries gemini-4-neon -> 403 -> auto-falls back to gemini-3.8-flash
    const r1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hello' }],
      model: 'gemini-4-neon',
      callerAllowOverride: true,
      transientRetryDelayMs: 0,
    });
    await Promise.all(pending.splice(0));
    assert.equal(r1.ok, true);
    assert.equal(r1.modelUsed, 'gemini-3.8-flash');
    assert.equal(r1.modelFallbackFrom, 'gemini-4-neon');
    assert.deepEqual(seenModels.map((x) => x.model), ['gemini-4-neon', 'gemini-3.8-flash']);
    assert.equal(db.rows[0].last_status, 'ok');
    assert.equal(db.rows[0].cooldown_until, null);

    // 2. Second non-stream call for 403 model is NOT poisoned by 10m cache (tries gemini-4-neon again, then falls back)
    seenModels.length = 0;
    const r2 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hello again' }],
      model: 'gemini-4-neon',
      callerAllowOverride: true,
      transientRetryDelayMs: 0,
    });
    await Promise.all(pending.splice(0));
    assert.equal(r2.ok, true);
    assert.equal(r2.modelUsed, 'gemini-3.8-flash');
    assert.equal(r2.modelFallbackFrom, 'gemini-4-neon');
    assert.deepEqual(seenModels.map((x) => x.model), ['gemini-4-neon', 'gemini-3.8-flash']);

    // 3. Stream call with 404 model -> auto-falls back seamlessly and IS cached for 10m
    seenModels.length = 0;
    const r3 = await callAiChatCompletionsStream({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'stream test' }],
      model: 'gemini-missing-model',
      callerAllowOverride: true,
      transientRetryDelayMs: 0,
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.modelUsed, 'gemini-3.8-flash');
    assert.equal(r3.modelFallbackFrom, 'gemini-missing-model');
    const streamText = await new Response(r3.stream).text();
    await Promise.all(pending.splice(0));
    assert.ok(streamText.includes('fallback-stream-ok'));
    assert.deepEqual(seenModels.map((x) => x.model), ['gemini-missing-model', 'gemini-3.8-flash']);

    // 4. Second stream call for 404 model hits 10m negative cache -> skips gemini-missing-model (1 fetch only!)
    seenModels.length = 0;
    const r4 = await callAiChatCompletionsStream({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'stream test again' }],
      model: 'gemini-missing-model',
      callerAllowOverride: true,
      transientRetryDelayMs: 0,
    });
    assert.equal(r4.ok, true);
    assert.equal(r4.modelUsed, 'gemini-3.8-flash');
    assert.equal(r4.modelFallbackFrom, 'gemini-missing-model');
    await new Response(r4.stream).text();
    await Promise.all(pending.splice(0));
    assert.deepEqual(seenModels.map((x) => x.model), ['gemini-3.8-flash']);
  } finally {
    globalThis.fetch = origFetch;
    clearRestrictedModelCache();
  }
});

test('single-candidate transient 503 retry succeeds without alerting or cooling down', async () => {
  clearRestrictedModelCache();
  const secretEnv = { AI_KEY_ENCRYPTION_SECRET: 'test-secret-transient-retry' };
  const encKey = await encryptSecret('sk-single-retry', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-only-one',
      name: 'Only Primary',
      provider_type: 'vertex_gateway',
      base_url: 'https://only-gw.example.run.app',
      api_key_enc: encKey,
      key_hint: 'sk-s...etry',
      default_model: 'gemini-3.8-flash',
      role: 'primary',
      enabled: 1,
      updated_at: '2026-12-24T00:00:00.000Z',
    },
  ]);

  let attempts = 0;
  const pending = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      return new Response(JSON.stringify({ error: { message: 'Temporary overload' } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        id: 'cmpl-retry-ok',
        model: 'gemini-3.8-flash',
        choices: [{ message: { role: 'assistant', content: 'recovered' } }],
        usage: { prompt_tokens: 4, completion_tokens: 2 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const res = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'ping' }],
      transientRetryDelayMs: 0,
    });
    await Promise.all(pending.splice(0));
    assert.equal(res.ok, true);
    assert.equal(res.content, 'recovered');
    assert.equal(attempts, 2);
    assert.equal(db.rows[0].last_status, 'ok');
    assert.equal(db.rows[0].cooldown_until, null);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('non-lite-first 4-model fallback pool and final 403 retry (non-stream + stream)', async () => {
  clearRestrictedModelCache();
  const secretEnv = { AI_KEY_ENCRYPTION_SECRET: 'test-secret-4model-pool' };
  const encKey = await encryptSecret('sk-pool-4-models', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-4model',
      name: 'GCP Trial 4-Model',
      provider_type: 'vertex_gateway',
      base_url: 'https://trial-4m.example.run.app',
      api_key_enc: encKey,
      key_hint: 'sk-p...dels',
      default_model: 'gemini-3.8-flash',
      available_models_json: JSON.stringify([
        'gemini-3.1-flash-lite',
        'gemini-3.5-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
      ]),
      role: 'primary',
      enabled: 1,
      updated_at: '2026-12-29T00:00:00.000Z',
    },
  ]);

  const seenModels = [];
  const pending = [];
  const origFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async (_url, init = {}) => {
    attempts += 1;
    const reqBody = JSON.parse(String(init.body || '{}'));
    seenModels.push(reqBody.model);
    if (attempts <= 4) {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'Access requires an eligible paid billing account in a supported region.',
            status: 'PERMISSION_DENIED',
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (reqBody.stream === true) {
      return new Response(
        'data: {"choices":[{"delta":{"content":"final-retry-stream-ok"}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
      );
    }
    return new Response(
      JSON.stringify({
        id: 'cmpl-final-retry',
        model: reqBody.model,
        choices: [{ message: { role: 'assistant', content: 'final-retry-ok' } }],
        usage: { prompt_tokens: 8, completion_tokens: 4 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const r1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hi' }],
      transientRetryDelayMs: 0,
    });
    await Promise.all(pending.splice(0));
    assert.equal(r1.ok, true);
    assert.equal(r1.content, 'final-retry-ok');
    assert.equal(r1.modelUsed, 'gemini-3.8-flash');
    assert.deepEqual(seenModels, [
      'gemini-3.8-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
    ]);
    assert.equal(db.rows[0].last_status, 'ok');
    assert.equal(db.rows[0].cooldown_until, null);

    // Repeat for streaming
    seenModels.length = 0;
    attempts = 0;
    const r2 = await callAiChatCompletionsStream({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'hi stream' }],
      transientRetryDelayMs: 0,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.modelUsed, 'gemini-3.8-flash');
    const txt = await new Response(r2.stream).text();
    await Promise.all(pending.splice(0));
    assert.ok(txt.includes('final-retry-stream-ok'));
    assert.deepEqual(seenModels, [
      'gemini-3.8-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
    ]);
  } finally {
    globalThis.fetch = origFetch;
    clearRestrictedModelCache();
  }
});

test('thinking-truncated empty content (finish_reason=length) returns 200 ok while malformed empty choices still returns 502', async () => {
  clearRestrictedModelCache();
  const secretEnv = { AI_KEY_ENCRYPTION_SECRET: 'test-secret-empty-stop' };
  const encKey = await encryptSecret('sk-empty-stop-key', secretEnv);
  const db = createMockDb([
    {
      id: 'prof-empty-stop',
      name: 'GCP Empty Stop',
      provider_type: 'vertex_gateway',
      base_url: 'https://empty-stop.example.run.app',
      api_key_enc: encKey,
      key_hint: 'sk-e...-key',
      default_model: 'gemini-3.8-flash',
      role: 'primary',
      enabled: 1,
      updated_at: '2026-12-29T00:00:00.000Z',
    },
  ]);

  let mode = 'length_null';
  const pending = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    if (mode === 'length_null') {
      return new Response(
        JSON.stringify({
          id: 'cmpl-len-null',
          model: 'gemini-3.8-flash',
          choices: [{ message: { role: 'assistant', content: null }, finish_reason: 'length' }],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 0,
            completion_tokens_details: { reasoning_tokens: 32 },
            total_tokens: 132,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        id: 'cmpl-bad',
        model: 'gemini-3.8-flash',
        choices: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const r1 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'short' }],
      maxTokens: 32,
      transientRetryDelayMs: 0,
    });
    await Promise.all(pending.splice(0));
    assert.equal(r1.ok, true);
    assert.equal(r1.payload.choices[0].message.content, '');
    assert.equal(db.rows[0].last_status, 'ok');
    assert.equal(db.rows[0].cooldown_until, null);

    mode = 'malformed_empty';
    const r2 = await callAiChatCompletions({
      env: { ...secretEnv, DB: db },
      waitUntil: (p) => pending.push(p),
      messages: [{ role: 'user', content: 'short' }],
      transientRetryDelayMs: 0,
    });
    await Promise.all(pending.splice(0));
    assert.equal(r2.ok, false);
    assert.equal(r2.status, 502);
    assert.equal(r2.error, 'Upstream returned empty or invalid JSON content.');
  } finally {
    globalThis.fetch = origFetch;
  }
});
