/**
 * Unified AI upstream dispatcher, preset registry, connection tester,
 * tiered multi-active pool load balancing with 60s cooldown & daily quota enforcement,
 * non-streaming & streaming failover, precise usage/token accounting,
 * real model discovery, remote balance lookup, and 24h atomic deduplicated Resend alerts.
 */

import { getAdminEmail } from './auth.js';
import { decryptSecret, maskApiKey } from './ai-crypto.js';
import {
  extractVertexLocation,
  getVertexSaAccessToken,
  normalizeVertexSaBaseUrl,
  parseVertexServiceAccountJson,
} from './vertex-sa-auth.js';
import {
  DEFAULT_VERTEX_EXPRESS_BASE_URL,
  isVertexApiKeySecret,
  openaiToVertexGenerateBody,
  parseVertexApiKey,
  resolveVertexExpressEndpoint,
  transformVertexSseToOpenAiSse,
  vertexResponseToOpenAiChat,
} from './vertex-express.js';

export const AI_PROVIDER_TYPES = [
  'vertex_gateway',
  'vertex_api_key',
  'vertex_sa',
  'openai',
  'google_aistudio',
  'deepseek',
  'openrouter',
  'openai_compat',
];

export const AI_PROVIDER_ROLES = ['primary', 'fallback', 'standby'];

export const AI_PROVIDER_PRESETS = {
  vertex_gateway: {
    type: 'vertex_gateway',
    label: 'Vertex Gateway (Cloud Run)',
    baseUrl: '',
    defaultModel: 'gemini-3.8-flash',
    baseUrlPlaceholder: 'https://your-vertex-gateway.run.app',
  },
  vertex_api_key: {
    type: 'vertex_api_key',
    label: 'GCP Vertex AI 极速密钥 (AQ. API Key，免 SA 推荐)',
    baseUrl: 'https://aiplatform.googleapis.com',
    defaultModel: 'gemini-3.8-flash',
    baseUrlPlaceholder: 'https://aiplatform.googleapis.com',
  },
  vertex_sa: {
    type: 'vertex_sa',
    label: 'GCP Vertex AI 直连 (Service Account JSON，免部署)',
    baseUrl: 'https://aiplatform.googleapis.com',
    defaultModel: 'gemini-4-hydrogen',
    baseUrlPlaceholder: 'https://aiplatform.googleapis.com',
  },
  openai: {
    type: 'openai',
    label: 'OpenAI Official',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    baseUrlPlaceholder: 'https://api.openai.com/v1',
  },
  google_aistudio: {
    type: 'google_aistudio',
    label: 'Google AI Studio (OpenAI Compat)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    baseUrlPlaceholder: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  deepseek: {
    type: 'deepseek',
    label: 'DeepSeek API',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    baseUrlPlaceholder: 'https://api.deepseek.com',
  },
  openrouter: {
    type: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    baseUrlPlaceholder: 'https://openrouter.ai/api/v1',
  },
  openai_compat: {
    type: 'openai_compat',
    label: 'OpenAI-Compatible Custom',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini',
    baseUrlPlaceholder: 'https://api.openai.com/v1',
  },
};

const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const PROFILE_COOLDOWN_MS = 60 * 1000;
const RESTRICTED_MODEL_TTL_MS = 10 * 60 * 1000;
const MAX_MODEL_FALLBACKS = 4;
const VIRTUAL_DEFAULT_MODELS = new Set(['auto', 'default', 'solaris-default']);
const MODELS_CREATED_TS = 1734480000;

const restrictedModelCache = new Map();

export function clearRestrictedModelCache() {
  restrictedModelCache.clear();
}

function getRestrictedModelCacheKey(candidateId, model) {
  return `${String(candidateId || '')}::${String(model || '').trim().toLowerCase()}`;
}

function isSameModelName(a, b) {
  const norm = (v) => String(v || '').trim().toLowerCase().replace(/^google\//, '');
  return norm(a) === norm(b);
}

function isRestrictedModelCached(candidateId, model, nowMs = Date.now()) {
  if (!candidateId || !model) return false;
  const key = getRestrictedModelCacheKey(candidateId, model);
  const expiresAt = restrictedModelCache.get(key);
  if (!expiresAt) return false;
  if (expiresAt <= nowMs) {
    restrictedModelCache.delete(key);
    return false;
  }
  return true;
}

function markRestrictedModel(candidateId, model, nowMs = Date.now()) {
  if (!candidateId || !model) return;
  restrictedModelCache.set(
    getRestrictedModelCacheKey(candidateId, model),
    nowMs + RESTRICTED_MODEL_TTL_MS,
  );
}

function normBareModelLower(v) {
  return String(v || '').trim().toLowerCase().replace(/^google\//, '');
}

function pickNextFallbackModel(candidate, triedModels) {
  const pool = [];
  const defaultModel = String(candidate?.default_model || candidate?.defaultModel || '').trim();
  if (defaultModel) pool.push(defaultModel);
  const rawJson = candidate?.available_models_json || candidate?.discovered_models_json;
  if (rawJson) {
    try {
      const parsed = Array.isArray(rawJson) ? rawJson : JSON.parse(String(rawJson));
      if (Array.isArray(parsed)) {
        const extra = [];
        for (const item of parsed) {
          const id = String(item || '').trim();
          if (id) extra.push(id);
        }
        extra.sort((a, b) => {
          const aLite = /-lite\b/i.test(a) ? 1 : 0;
          const bLite = /-lite\b/i.test(b) ? 1 : 0;
          if (aLite !== bLite) return aLite - bLite;
          return b.localeCompare(a, undefined, { numeric: true });
        });
        pool.push(...extra);
      }
    } catch {
      // Ignore malformed available_models_json
    }
  }
  for (const modelId of pool) {
    const key = normBareModelLower(modelId);
    if (!key || triedModels.has(key)) continue;
    if (isRestrictedModelCached(candidate?.id, modelId)) continue;
    return modelId;
  }
  return null;
}

export function isModelLevelFallbackError(status, rawErr = '') {
  if (status === 404) return true;
  if (status === 403) {
    const text = String(rawErr || '').toLowerCase();
    return /paid billing account|permission_denied|not authorized|model|access requires|billing account|not available/.test(
      text,
    );
  }
  return false;
}

function isTransientRetryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function sleepMs(ms) {
  const delay = Math.max(0, Number(ms) || 0);
  if (delay <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, delay));
}

/**
 * Fetch wrapper that enforces a timeout ONLY while waiting for response headers (TTFB).
 * Once headers arrive, the timer is cleared so long-running SSE streams are never aborted mid-flight.
 */
export async function fetchWithHeaderTimeout(fetchImpl, url, init = {}, timeoutMs = 0) {
  const ms = Number(timeoutMs || 0);
  if (!Number.isFinite(ms) || ms <= 0) {
    return fetchImpl(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const timeoutErr = new Error(`Upstream header timeout after ${ms}ms`);
    timeoutErr.name = 'TimeoutError';
    controller.abort(timeoutErr);
  }, ms);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function assertValidUpstreamUrl(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) {
    throw new Error('Base URL is required.');
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Base URL is not a valid URL.');
  }

  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Base URL must use https:// (or http://localhost for local debugging).');
  }
  return { raw, parsed };
}

export function normalizeVertexGatewayBaseUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const pathname = parsed.pathname
      .replace(/\/+$/, '')
      .replace(/\/v1$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${pathname}`.toLowerCase();
  } catch {
    return raw
      .replace(/\/+$/, '')
      .replace(/\/v1$/i, '')
      .replace(/\/+$/, '')
      .toLowerCase();
  }
}

export function resolveChatCompletionsUrl(providerType, baseUrl) {
  const { raw } = assertValidUpstreamUrl(baseUrl);
  const normalized = raw.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(normalized)) {
    return normalized;
  }
  if (providerType === 'vertex_gateway') {
    const stripped = normalized.replace(/\/v1$/i, '');
    return `${stripped}/v1/chat/completions`;
  }
  return `${normalized}/chat/completions`;
}

export function resolveVertexSaEndpoints({ baseUrl, projectId }) {
  const base = normalizeVertexSaBaseUrl(baseUrl || AI_PROVIDER_PRESETS.vertex_sa.baseUrl);
  const location = extractVertexLocation(base);
  const proj = String(projectId || '').trim();
  if (!proj) {
    throw new Error('Vertex Service Account project_id is required.');
  }
  return {
    baseUrl: base,
    location,
    chatCompletionsUrl: `${base}/v1beta1/projects/${encodeURIComponent(proj)}/locations/${encodeURIComponent(location)}/endpoints/openapi/chat/completions`,
    modelsUrl: `${base}/v1beta1/projects/${encodeURIComponent(proj)}/locations/${encodeURIComponent(location)}/publishers/google/models`,
  };
}

export function resolveModelsUrl(providerType, baseUrl) {
  if (providerType === 'vertex_sa') {
    return normalizeVertexSaBaseUrl(baseUrl || AI_PROVIDER_PRESETS.vertex_sa.baseUrl);
  }
  const { raw } = assertValidUpstreamUrl(baseUrl);
  const normalized = raw.replace(/\/+$/, '');
  if (/\/models$/i.test(normalized)) {
    return normalized;
  }
  if (/\/chat\/completions$/i.test(normalized)) {
    return normalized.replace(/\/chat\/completions$/i, '/models');
  }
  if (providerType === 'vertex_gateway') {
    const stripped = normalized.replace(/\/v1$/i, '');
    return `${stripped}/v1/models`;
  }
  return `${normalized}/models`;
}

function collectSecretsForSanitize(secretValue, accessToken = '') {
  const list = [];
  if (secretValue) list.push(String(secretValue));
  if (accessToken) list.push(String(accessToken));
  if (typeof secretValue === 'string' && secretValue.includes('BEGIN PRIVATE KEY')) {
    try {
      const parsed = JSON.parse(secretValue);
      if (parsed?.private_key) {
        list.push(String(parsed.private_key));
        const stripped = String(parsed.private_key)
          .replace(/-----BEGIN PRIVATE KEY-----/g, '')
          .replace(/-----END PRIVATE KEY-----/g, '')
          .replace(/\s+/g, '');
        if (stripped.length >= 12) list.push(stripped.slice(0, 64));
      }
      if (parsed?.private_key_id) list.push(String(parsed.private_key_id));
    } catch {
      // Ignore parse failure during sanitization
    }
  }
  return list;
}

export async function resolveUpstreamRequestConfig({
  providerType,
  baseUrl,
  secretValue,
  model,
  fetchImpl = fetch,
}) {
  const preset = AI_PROVIDER_PRESETS[providerType] || AI_PROVIDER_PRESETS.openai_compat;
  const rawModel = String(model || '').trim() || preset.defaultModel;

  if (providerType === 'vertex_api_key' || (providerType === 'vertex_sa' && isVertexApiKeySecret(secretValue))) {
    const apiKey = parseVertexApiKey(secretValue);
    const bareModel = rawModel.replace(/^google\//i, '');
    const resolvedBase = baseUrl || preset.baseUrl || DEFAULT_VERTEX_EXPRESS_BASE_URL;
    return {
      protocol: 'vertex_express',
      baseUrl: resolvedBase,
      apiKey,
      chatCompletionsUrl: resolveVertexExpressEndpoint({
        baseUrl: resolvedBase,
        model: bareModel,
        stream: false,
      }),
      modelsUrl: resolvedBase,
      authHeader: '',
      model: bareModel,
      secrets: collectSecretsForSanitize(apiKey),
    };
  }

  if (providerType === 'vertex_sa') {
    const parsedSa = parseVertexServiceAccountJson(secretValue);
    const endpoints = resolveVertexSaEndpoints({
      baseUrl: baseUrl || preset.baseUrl,
      projectId: parsedSa.project_id,
    });
    const accessToken = await getVertexSaAccessToken({
      saJson: parsedSa,
      fetchImpl,
    });
    const vertexModel = rawModel.includes('/') ? rawModel : `google/${rawModel}`;
    return {
      chatCompletionsUrl: endpoints.chatCompletionsUrl,
      modelsUrl: endpoints.modelsUrl,
      authHeader: `Bearer ${accessToken}`,
      model: vertexModel,
      secrets: collectSecretsForSanitize(secretValue, accessToken),
    };
  }

  return {
    chatCompletionsUrl: resolveChatCompletionsUrl(providerType, baseUrl || preset.baseUrl),
    modelsUrl: resolveModelsUrl(providerType, baseUrl || preset.baseUrl),
    authHeader: `Bearer ${secretValue}`,
    model: rawModel,
    secrets: collectSecretsForSanitize(secretValue),
  };
}

export function resolveTargetModel({
  candidate,
  isPrimaryAttempt,
  requestedModel,
  callerAllowOverride = false,
}) {
  const defaultModel = String(candidate?.default_model || candidate?.defaultModel || '').trim();
  if (!isPrimaryAttempt || candidate?.isEnvFallback) {
    return defaultModel;
  }
  if (Number(candidate?.allow_model_override || 0) !== 1 && callerAllowOverride !== true) {
    return defaultModel;
  }
  const req = String(requestedModel || '').trim();
  if (req && !VIRTUAL_DEFAULT_MODELS.has(req.toLowerCase())) {
    return req;
  }
  return defaultModel;
}

export function buildChatRequestBody({
  model,
  messages,
  temperature,
  maxTokens,
  maxCompletionTokens,
  responseFormat,
  topP,
  stop,
  presencePenalty,
  frequencyPenalty,
  tools,
  toolChoice,
  stream = false,
  streamOptions,
}) {
  const reqBody = {
    model,
    messages,
  };
  if (typeof temperature === 'number') reqBody.temperature = temperature;
  if (typeof maxTokens === 'number') {
    reqBody.max_tokens = maxTokens;
  } else if (typeof maxCompletionTokens === 'number') {
    reqBody.max_completion_tokens = maxCompletionTokens;
  }
  if (responseFormat !== undefined) reqBody.response_format = responseFormat;
  if (typeof topP === 'number') reqBody.top_p = topP;
  if (stop !== undefined) reqBody.stop = stop;
  if (typeof presencePenalty === 'number') reqBody.presence_penalty = presencePenalty;
  if (typeof frequencyPenalty === 'number') reqBody.frequency_penalty = frequencyPenalty;
  if (Array.isArray(tools) && tools.length > 0) reqBody.tools = tools;
  if (toolChoice !== undefined) reqBody.tool_choice = toolChoice;
  if (stream) {
    reqBody.stream = true;
    if (streamOptions && typeof streamOptions === 'object') {
      reqBody.stream_options = streamOptions;
    }
  }
  return reqBody;
}

export function isFailoverWorthy(status, err) {
  if (err) return true;
  if (typeof status !== 'number') return true;
  if (status === 401 || status === 402 || status === 403 || status === 408 || status === 429) {
    return true;
  }
  return status >= 500;
}

export function sanitizeErrorMessage(raw, secrets = []) {
  let msg = String(raw || '').replace(/\s+/g, ' ').trim();
  for (const s of secrets) {
    const val = String(s || '').trim();
    if (val.length >= 6) {
      msg = msg.split(val).join('[REDACTED]');
    }
  }
  msg = msg.replace(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]');
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  msg = msg.replace(/AQ\.[A-Za-z0-9._-]+/g, 'AQ.[REDACTED]');
  return msg.slice(0, 300);
}

export function readEnvFallbackConfig(env) {
  const url = String(env?.VERTEX_GATEWAY_URL || '').trim();
  const key = String(env?.VERTEX_GATEWAY_API_KEY || '').trim();
  const model =
    String(env?.VERTEX_GATEWAY_MODEL || env?.VERTEX_CHAT_MODEL || '').trim() ||
    AI_PROVIDER_PRESETS.vertex_gateway.defaultModel;
  if (!url || !key) return null;
  try {
    resolveChatCompletionsUrl('vertex_gateway', url);
  } catch {
    return null;
  }
  return {
    id: '__env_fallback__',
    name: 'Environment Fallback (VERTEX_GATEWAY)',
    providerType: 'vertex_gateway',
    baseUrl: url,
    apiKey: key,
    defaultModel: model,
    role: 'fallback',
    isEnvFallback: true,
  };
}

export function getEnvFallbackSummary(env) {
  const cfg = readEnvFallbackConfig(env);
  if (!cfg) {
    return { configured: false, urlHost: '', model: '', keyHint: '' };
  }
  let urlHost = '';
  try {
    urlHost = new URL(cfg.baseUrl).host;
  } catch {
    urlHost = '';
  }
  return {
    configured: true,
    urlHost,
    model: cfg.defaultModel,
    keyHint: maskApiKey(cfg.apiKey),
  };
}

export async function hasConfiguredAiUpstream(env) {
  if (env?.DB) {
    try {
      const row = await env.DB.prepare(
        "SELECT id FROM ai_provider_profiles WHERE enabled = 1 AND role IN ('primary', 'fallback') LIMIT 1",
      ).first();
      if (row?.id) return true;
    } catch {
      // Table may not be migrated yet; fall through to env check
    }
  }
  return Boolean(readEnvFallbackConfig(env));
}

export async function listAvailableModels(env) {
  const models = [
    {
      id: 'solaris-default',
      object: 'model',
      created: MODELS_CREATED_TS,
      owned_by: 'solaris-gateway',
    },
    {
      id: 'auto',
      object: 'model',
      created: MODELS_CREATED_TS,
      owned_by: 'solaris-gateway',
    },
  ];
  const seen = new Set(['solaris-default', 'auto']);

  let addedFromDb = false;
  if (env?.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT provider_type, default_model, role, updated_at
         FROM ai_provider_profiles
         WHERE enabled = 1 AND role IN ('primary', 'fallback')
         ORDER BY CASE role WHEN 'primary' THEN 0 ELSE 1 END, updated_at DESC`,
      ).all();
      for (const row of res?.results || []) {
        const modelId = String(row.default_model || '').trim();
        if (!modelId || seen.has(modelId)) continue;
        seen.add(modelId);
        addedFromDb = true;
        models.push({
          id: modelId,
          object: 'model',
          created: MODELS_CREATED_TS,
          owned_by: String(row.provider_type || 'solaris-gateway'),
        });
      }
    } catch {
      // Fall through to env fallback if D1 table is not ready
    }
    try {
      const bridgeRes = await env.DB.prepare(
        `SELECT default_model
         FROM user_vertex_bridges
         WHERE enabled = 1 AND shared_to_pool = 1
         ORDER BY updated_at DESC`,
      ).all();
      for (const row of bridgeRes?.results || []) {
        const modelId = String(row.default_model || '').trim();
        if (!modelId || seen.has(modelId)) continue;
        seen.add(modelId);
        addedFromDb = true;
        models.push({
          id: modelId,
          object: 'model',
          created: MODELS_CREATED_TS,
          owned_by: 'vertex_sa',
        });
      }
    } catch {
      // Table or migration 0013 may not be ready yet
    }
  }

  if (!addedFromDb) {
    const envCfg = readEnvFallbackConfig(env);
    if (envCfg?.defaultModel && !seen.has(envCfg.defaultModel)) {
      seen.add(envCfg.defaultModel);
      models.push({
        id: envCfg.defaultModel,
        object: 'model',
        created: MODELS_CREATED_TS,
        owned_by: envCfg.providerType,
      });
    }
  }

  return models;
}

function sortTierPool(rows, nowMs) {
  const healthy = [];
  const cooling = [];
  for (const row of rows) {
    const cooldownMs = row.cooldown_until ? Date.parse(row.cooldown_until) : NaN;
    if (Number.isFinite(cooldownMs) && cooldownMs > nowMs) {
      cooling.push({ row, cooldownMs });
    } else {
      healthy.push({ row, reqs: Number(row.today_requests || 0), tie: Math.random() });
    }
  }

  healthy.sort((a, b) => {
    if (a.reqs !== b.reqs) return a.reqs - b.reqs;
    return a.tie - b.tie;
  });

  cooling.sort((a, b) => a.cooldownMs - b.cooldownMs);

  return [...healthy.map((x) => x.row), ...cooling.map((x) => x.row)];
}

/**
 * Return conservative built-in USD per-1M-token pricing when user leaves unit prices blank.
 */
export function inferDefaultModelPricing(model, providerType) {
  const m = String(model || '').trim().toLowerCase();
  const pt = String(providerType || '').trim().toLowerCase();
  if (m.includes('carbon') || m.includes('ultra') || m.includes('2.5-pro') || m.endsWith('-pro') || m.includes('-pro-')) {
    return { inputPricePerM: 2.5, outputPricePerM: 15.0 };
  }
  if (m.includes('helium') || m.includes('neon')) {
    return { inputPricePerM: 1.5, outputPricePerM: 7.5 };
  }
  if (m.includes('lite')) {
    return { inputPricePerM: 0.15, outputPricePerM: 0.6 };
  }
  if (m.includes('hydrogen') || m.includes('flash')) {
    return { inputPricePerM: 0.5, outputPricePerM: 3.0 };
  }
  if (pt === 'deepseek' || m.includes('deepseek')) {
    return { inputPricePerM: 0.28, outputPricePerM: 0.42 };
  }
  return { inputPricePerM: 1.5, outputPricePerM: 7.5 };
}

/**
 * Compute estimated USD token cost from prompt/completion tokens and per-1M pricing.
 */
export function computeTokenCostUsd({
  promptTokens = 0,
  completionTokens = 0,
  inputPricePerM = 0,
  outputPricePerM = 0,
} = {}) {
  const p = Math.max(0, Number(promptTokens) || 0);
  const c = Math.max(0, Number(completionTokens) || 0);
  const ip = Math.max(0, Number(inputPricePerM) || 0);
  const op = Math.max(0, Number(outputPricePerM) || 0);
  if ((p === 0 && c === 0) || (ip === 0 && op === 0)) return 0;
  return (p / 1_000_000) * ip + (c / 1_000_000) * op;
}

/**
 * Returns true if an expires_at date/timestamp is strictly in the past.
 * YYYY-MM-DD values are valid through 23:59:59.999Z of that calendar day.
 */
export function isProfileExpired(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return false;
  const raw = String(expiresAt).trim();
  if (!raw) return false;
  const ts = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? Date.parse(`${raw}T23:59:59.999Z`)
    : Date.parse(raw);
  if (!Number.isFinite(ts)) return false;
  return ts < nowMs;
}

/**
 * Determine whether a provider profile should be blocked from routing by budget/expiry guards.
 */
export function getProfileBudgetGuardBlock(row, nowMs = Date.now()) {
  if (!row) return { blocked: false };
  const stopReason = String(row.budget_stop_reason || '').trim();
  if (stopReason) {
    return { blocked: true, code: 'budget_stopped', reason: stopReason };
  }
  if (isProfileExpired(row.expires_at, nowMs)) {
    return {
      blocked: true,
      code: 'expired',
      reason: `通道已于 ${row.expires_at} 到期，已自动熔断跳过`,
    };
  }
  const limitUsd = Number(row.budget_limit_usd || 0);
  const spendUsd = Number(row.estimated_spend_usd || 0);
  if (Number.isFinite(limitUsd) && limitUsd > 0 && spendUsd >= limitUsd) {
    return {
      blocked: true,
      code: 'budget_exceeded',
      reason: `已达网关预算上限（$${spendUsd.toFixed(2)} / $${limitUsd.toFixed(2)}），已自动熔断`,
    };
  }
  return { blocked: false };
}

async function loadCandidateChain(env) {
  const candidates = [];
  const nowMs = Date.now();
  const day = todayUtc(new Date(nowMs));
  let hasAnyD1Profile = false;

  if (env?.DB) {
    try {
      const profilesRes = await env.DB.prepare(
        "SELECT * FROM ai_provider_profiles WHERE enabled = 1 AND role IN ('primary', 'fallback') ORDER BY updated_at DESC",
      ).all();
      const rawRows = profilesRes?.results || [];
      if (rawRows.length > 0) {
        hasAnyD1Profile = true;
      }

      const usageMap = new Map();
      if (rawRows.length > 0) {
        try {
          const usageRes = await env.DB.prepare(
            'SELECT provider_id, requests FROM ai_provider_usage_daily WHERE day = ?',
          )
            .bind(day)
            .all();
          for (const u of usageRes?.results || []) {
            usageMap.set(u.provider_id, Number(u.requests || 0));
          }
        } catch {
          // Table may not exist yet before migration 0006; default today_requests to 0
        }
      }

      const primaries = [];
      const fallbacks = [];

      for (const row of rawRows) {
        const guard = getProfileBudgetGuardBlock(row, nowMs);
        if (guard.blocked) {
          continue;
        }
        const todayReqs =
          row.today_requests !== undefined
            ? Number(row.today_requests || 0)
            : Number(usageMap.get(row.id) || 0);
        const limit = Number(row.daily_request_limit || 0);
        if (limit > 0 && todayReqs >= limit) {
          continue;
        }
        const enriched = { ...row, today_requests: todayReqs, isEnvFallback: false };
        if (row.role === 'primary') {
          primaries.push(enriched);
        } else if (row.role === 'fallback') {
          fallbacks.push(enriched);
        }
      }

      try {
        const sharedRes = await env.DB.prepare(
          'SELECT * FROM user_vertex_bridges WHERE enabled = 1 AND shared_to_pool = 1 ORDER BY updated_at DESC',
        ).all();
        const sharedRows = sharedRes?.results || [];
        if (sharedRows.length > 0) {
          hasAnyD1Profile = true;
          const bridgeUsageMap = new Map();
          try {
            const bridgeUsageRes = await env.DB.prepare(
              'SELECT bridge_id, requests FROM user_vertex_bridge_usage_daily WHERE day = ?',
            )
              .bind(day)
              .all();
            for (const u of bridgeUsageRes?.results || []) {
              bridgeUsageMap.set(u.bridge_id, Number(u.requests || 0));
            }
          } catch {
            // Daily usage table may be empty
          }

          for (const row of sharedRows) {
            const todayReqs = Number(bridgeUsageMap.get(row.id) || 0);
            const limit = Number(row.daily_limit || 0);
            if (limit > 0 && todayReqs >= limit) {
              continue;
            }
            primaries.push({
              id: row.id,
              name: row.name,
              provider_type: row.project_id === 'vertex-express' ? 'vertex_api_key' : 'vertex_sa',
              base_url: row.base_url,
              api_key_enc: row.sa_json_enc,
              default_model: row.default_model,
              role: 'primary',
              enabled: 1,
              allow_model_override: 1,
              cooldown_until: row.pool_cooldown_until || null,
              today_requests: todayReqs,
              isEnvFallback: false,
              isUserBridge: true,
            });
          }
        }
      } catch {
        // user_vertex_bridges or migration 0013 may not exist yet
      }

      candidates.push(...sortTierPool(primaries, nowMs), ...sortTierPool(fallbacks, nowMs));
    } catch {
      // If table does not exist yet, fall back to env
    }
  }

  if (candidates.length === 0) {
    // Only fall back to env vars when D1 has zero profiles at all;
    // never bypass disabled/budget-stopped/expired D1 profiles into the same env fallback!
    if (!hasAnyD1Profile && env?.DB) {
      try {
        const cntRow = await env.DB.prepare(
          'SELECT COUNT(*) AS cnt FROM ai_provider_profiles',
        ).first();
        if (Number(cntRow?.cnt || 0) > 0) {
          hasAnyD1Profile = true;
        }
      } catch {
        // Table may not exist yet
      }
    }
    if (!hasAnyD1Profile) {
      const envCfg = readEnvFallbackConfig(env);
      if (envCfg) {
        candidates.push(envCfg);
      }
    }
  }

  return candidates;
}

function scheduleAsync(waitUntil, promise) {
  if (typeof waitUntil === 'function') {
    waitUntil(promise.catch(() => {}));
  } else {
    promise.catch(() => {});
  }
}

async function recordProfileHealth(
  env,
  id,
  { status, error = null, latencyMs = null, checkedAt, setCooldown = false, isUserBridge = false },
) {
  if (!env?.DB || !id) return;
  const nowIso = checkedAt || new Date().toISOString();
  if (isUserBridge || String(id).startsWith('vb_')) {
    try {
      if (status === 'ok') {
        await env.DB.prepare(
          `UPDATE user_vertex_bridges
           SET last_status = 'ok', last_error = NULL, last_used_at = ?, pool_cooldown_until = NULL, updated_at = ?
           WHERE id = ?`,
        )
          .bind(nowIso, nowIso, id)
          .run();
      } else if (setCooldown) {
        const cooldownUntil = new Date(Date.now() + PROFILE_COOLDOWN_MS).toISOString();
        await env.DB.prepare(
          `UPDATE user_vertex_bridges
           SET last_status = 'error', last_error = ?, pool_cooldown_until = ?, updated_at = ?
           WHERE id = ?`,
        )
          .bind(error, cooldownUntil, nowIso, id)
          .run();
      } else {
        await env.DB.prepare(
          `UPDATE user_vertex_bridges
           SET last_status = ?, last_error = ?, updated_at = ?
           WHERE id = ?`,
        )
          .bind(status, error, nowIso, id)
          .run();
      }
    } catch {
      // Non-fatal telemetry update
    }

    if (status === 'error' && setCooldown) {
      const day = todayUtc();
      try {
        await env.DB.prepare(
          `INSERT INTO user_vertex_bridge_usage_daily (
             bridge_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
           ) VALUES (?, ?, 0, 0, 0, 1, ?)
           ON CONFLICT(bridge_id, day) DO UPDATE SET
             errors = errors + 1,
             updated_at = excluded.updated_at`,
        )
          .bind(id, day, nowIso)
          .run();
      } catch {
        // Non-fatal daily error counter
      }
    }
    return;
  }

  if (id !== '__env_fallback__') {
    try {
      if (status === 'ok') {
        await env.DB.prepare(
          `UPDATE ai_provider_profiles
           SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?, cooldown_until = NULL
           WHERE id = ?`,
        )
          .bind('ok', null, latencyMs, checkedAt, id)
          .run();
      } else if (setCooldown) {
        const cooldownUntil = new Date(Date.now() + PROFILE_COOLDOWN_MS).toISOString();
        await env.DB.prepare(
          `UPDATE ai_provider_profiles
           SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?, cooldown_until = ?
           WHERE id = ?`,
        )
          .bind('error', error, latencyMs, checkedAt, cooldownUntil, id)
          .run();
      } else {
        await env.DB.prepare(
          `UPDATE ai_provider_profiles
           SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?
           WHERE id = ?`,
        )
          .bind(status, error, latencyMs, checkedAt, id)
          .run();
      }
    } catch {
      // Non-fatal telemetry update
    }
  }

  if (status === 'error' && setCooldown) {
    const day = todayUtc();
    const nowIso = checkedAt || new Date().toISOString();
    try {
      await env.DB.prepare(
        `INSERT INTO ai_provider_usage_daily (
           provider_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
         ) VALUES (?, ?, 0, 0, 0, 1, ?)
         ON CONFLICT(provider_id, day) DO UPDATE SET
           errors = errors + 1,
           updated_at = excluded.updated_at`,
      )
        .bind(id, day, nowIso)
        .run();
    } catch {
      // Non-fatal if migration 0006 has not run yet
    }
  }
}

export async function recordProviderUsage(
  env,
  providerId,
  { promptTokens = 0, completionTokens = 0, isUserBridge = false } = {},
) {
  if (!env?.DB || !providerId) return;
  const pTokens = Math.max(0, Math.floor(Number(promptTokens) || 0));
  const cTokens = Math.max(0, Math.floor(Number(completionTokens) || 0));
  const nowIso = new Date().toISOString();
  const day = todayUtc();

  if (isUserBridge || String(providerId).startsWith('vb_')) {
    try {
      await env.DB.prepare(
        `INSERT INTO user_vertex_bridge_usage_daily (
           bridge_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
         ) VALUES (?, ?, 1, ?, ?, 0, ?)
         ON CONFLICT(bridge_id, day) DO UPDATE SET
           requests = requests + 1,
           prompt_tokens = prompt_tokens + excluded.prompt_tokens,
           completion_tokens = completion_tokens + excluded.completion_tokens,
           updated_at = excluded.updated_at`,
      )
        .bind(providerId, day, pTokens, cTokens, nowIso)
        .run();
    } catch {
      // Non-fatal telemetry update
    }
    try {
      await env.DB.prepare(
        `UPDATE user_vertex_bridges
         SET total_requests = COALESCE(total_requests, 0) + 1,
             total_prompt_tokens = COALESCE(total_prompt_tokens, 0) + ?,
             total_completion_tokens = COALESCE(total_completion_tokens, 0) + ?,
             last_status = 'ok',
             last_error = NULL,
             last_used_at = ?,
             pool_cooldown_until = NULL,
             updated_at = ?
         WHERE id = ?`,
      )
        .bind(pTokens, cTokens, nowIso, nowIso, providerId)
        .run();
    } catch {
      // Non-fatal telemetry update
    }
    return;
  }

  try {
    await env.DB.prepare(
      `INSERT INTO ai_provider_usage_daily (
         provider_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
       ) VALUES (?, ?, 1, ?, ?, 0, ?)
       ON CONFLICT(provider_id, day) DO UPDATE SET
         requests = requests + 1,
         prompt_tokens = prompt_tokens + excluded.prompt_tokens,
         completion_tokens = completion_tokens + excluded.completion_tokens,
         updated_at = excluded.updated_at`,
    )
      .bind(providerId, day, pTokens, cTokens, nowIso)
      .run();
  } catch {
    // Non-fatal if migration 0006 has not run yet
  }

  if (providerId !== '__env_fallback__') {
    let profile = null;
    try {
      profile = await env.DB.prepare(
        `SELECT id, name, provider_type, default_model, budget_limit_usd,
                input_price_per_m, output_price_per_m, estimated_spend_usd, enabled
         FROM ai_provider_profiles WHERE id = ? LIMIT 1`,
      )
        .bind(providerId)
        .first();
    } catch {
      profile = null;
    }

    const fallbackPrice = inferDefaultModelPricing(profile?.default_model, profile?.provider_type);
    const hasCustomIn =
      profile?.input_price_per_m !== null &&
      profile?.input_price_per_m !== undefined &&
      profile?.input_price_per_m !== '';
    const hasCustomOut =
      profile?.output_price_per_m !== null &&
      profile?.output_price_per_m !== undefined &&
      profile?.output_price_per_m !== '';
    const deltaUsd = computeTokenCostUsd({
      promptTokens: pTokens,
      completionTokens: cTokens,
      inputPricePerM: hasCustomIn ? Number(profile.input_price_per_m) : fallbackPrice.inputPricePerM,
      outputPricePerM: hasCustomOut ? Number(profile.output_price_per_m) : fallbackPrice.outputPricePerM,
    });

    try {
      await env.DB.prepare(
        `UPDATE ai_provider_profiles
         SET total_requests = COALESCE(total_requests, 0) + 1,
             total_prompt_tokens = COALESCE(total_prompt_tokens, 0) + ?,
             total_completion_tokens = COALESCE(total_completion_tokens, 0) + ?,
             estimated_spend_usd = COALESCE(estimated_spend_usd, 0) + ?
         WHERE id = ?`,
      )
        .bind(pTokens, cTokens, deltaUsd, providerId)
        .run();
    } catch {
      try {
        await env.DB.prepare(
          `UPDATE ai_provider_profiles
           SET total_requests = COALESCE(total_requests, 0) + 1,
               total_prompt_tokens = COALESCE(total_prompt_tokens, 0) + ?,
               total_completion_tokens = COALESCE(total_completion_tokens, 0) + ?
           WHERE id = ?`,
        )
          .bind(pTokens, cTokens, providerId)
          .run();
      } catch {
        // Non-fatal if migration 0006 has not run yet
      }
    }

    // Check gateway estimated budget cap and auto-disable immediately if reached
    try {
      const checkRow = await env.DB.prepare(
        `SELECT id, name, provider_type, budget_limit_usd, estimated_spend_usd, enabled
         FROM ai_provider_profiles WHERE id = ? LIMIT 1`,
      )
        .bind(providerId)
        .first();
      const limitUsd = Number(checkRow?.budget_limit_usd ?? profile?.budget_limit_usd ?? 0);
      const spendUsd = Number(
        checkRow?.estimated_spend_usd ?? (Number(profile?.estimated_spend_usd || 0) + deltaUsd),
      );
      if (
        checkRow &&
        Number(checkRow.enabled) === 1 &&
        Number.isFinite(limitUsd) &&
        limitUsd > 0 &&
        spendUsd >= limitUsd
      ) {
        const stopReason = `已触发网关预算上限（$${spendUsd.toFixed(2)} / $${limitUsd.toFixed(2)}），已自动熔断停用`;
        const stopRes = await env.DB.prepare(
          `UPDATE ai_provider_profiles
           SET enabled = 0,
               budget_stop_reason = ?,
               last_status = 'error',
               last_error = ?,
               updated_at = ?
           WHERE id = ? AND enabled = 1`,
        )
          .bind(stopReason, stopReason, nowIso, providerId)
          .run();
        if (((stopRes?.meta?.changes ?? 1) > 0) && env?.RESEND_API_KEY) {
          const adminEmail = getAdminEmail(env);
          const fromAddr = env.RESEND_FROM || 'Solaris Notes <noreply@solaris-sub.xyz>';
          const adminUrl = `${String(env.SITE_URL || 'https://solaris-sub.xyz').replace(/\/+$/, '')}/admin/`;
          await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: fromAddr,
              to: [adminEmail],
              subject: `[Solaris Notes] ⚠️ 网关预算熔断：${checkRow.name}`,
              text: [
                `通道「${checkRow.name}」已达到网关预算上限并自动停用。`,
                `当前估算花费：$${spendUsd.toFixed(2)} / 上限：$${limitUsd.toFixed(2)}`,
                `管理后台：${adminUrl}`,
                `时间 (UTC)：${nowIso}`,
              ].join('\n'),
            }),
          }).catch(() => {});
        }
      }
    } catch {
      // Non-fatal if migration 0012 has not run yet
    }
  }
}

async function maybeSendFailoverAlert({
  env,
  waitUntil,
  primaryProfile,
  primaryError,
  succeededFallback,
}) {
  if (!env?.RESEND_API_KEY || !primaryProfile || primaryProfile.isEnvFallback || primaryProfile.isUserBridge) return;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - ALERT_COOLDOWN_MS).toISOString();
  if (primaryProfile.last_alerted_at) {
    const lastMs = Date.parse(primaryProfile.last_alerted_at);
    if (Number.isFinite(lastMs) && nowMs - lastMs < ALERT_COOLDOWN_MS) {
      return;
    }
  }

  // Conditionally claim the 24h alert window atomically in D1 to prevent concurrent duplicate emails
  if (env?.DB) {
    try {
      const updateRes = await env.DB.prepare(
        `UPDATE ai_provider_profiles
         SET last_alerted_at = ?
         WHERE id = ? AND (last_alerted_at IS NULL OR last_alerted_at <= ?)`,
      )
        .bind(nowIso, primaryProfile.id, cutoffIso)
        .run();
      if (!((updateRes?.meta?.changes ?? 0) > 0)) {
        return;
      }
    } catch {
      return;
    }
  }

  const adminEmail = getAdminEmail(env);
  const fromAddr = env.RESEND_FROM || 'Solaris Notes <noreply@solaris-sub.xyz>';
  const adminUrl = `${String(env.SITE_URL || 'https://solaris-sub.xyz').replace(/\/+$/, '')}/admin/`;
  const subject = succeededFallback
    ? `[Solaris Notes] AI 主用池已降级：${primaryProfile.name} -> ${succeededFallback.name}`
    : `[Solaris Notes] AI 主用池及所有备用线均失败：${primaryProfile.name}`;

  const text = [
    'Solaris Notes AI 上游故障告警',
    '',
    `失败主线：${primaryProfile.name} (${primaryProfile.provider_type})`,
    `错误摘要：${primaryError}`,
    succeededFallback
      ? `降级结果：主用池不可用，已自动切换至备用线「${succeededFallback.name}」(${succeededFallback.provider_type}) 并成功响应。`
      : '降级结果：主用池及所有可用备用线均失败，在线 AI 工具与代理接口当前不可用。',
    '',
    `管理后台直达：${adminUrl}`,
    `告警时间 (UTC)：${nowIso}`,
    '（同一主线 24 小时内最多发送 1 封告警邮件）',
  ].join('\n');

  const sendPromise = fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddr,
      to: [adminEmail],
      subject,
      text,
    }),
  });

  scheduleAsync(waitUntil, sendPromise);
}

export async function testProviderConnection({
  providerType,
  baseUrl,
  apiKey,
  model,
  timeoutMs = 20000,
}) {
  const preset = AI_PROVIDER_PRESETS[providerType] || AI_PROVIDER_PRESETS.openai_compat;
  const modelUsed = String(model || '').trim() || preset.defaultModel;
  const startedAt = Date.now();
  let secrets = collectSecretsForSanitize(apiKey);

  try {
    const reqCfg = await resolveUpstreamRequestConfig({
      providerType,
      baseUrl: baseUrl || preset.baseUrl,
      secretValue: apiKey,
      model: modelUsed,
    });
    secrets = reqCfg.secrets;

    const isExpress = reqCfg.protocol === 'vertex_express';
    const testUrl = isExpress
      ? resolveVertexExpressEndpoint({ baseUrl: reqCfg.baseUrl, model: reqCfg.model, stream: false })
      : reqCfg.chatCompletionsUrl;
    const testHeaders = isExpress
      ? { 'x-goog-api-key': reqCfg.apiKey, 'Content-Type': 'application/json' }
      : { Authorization: reqCfg.authHeader, 'Content-Type': 'application/json' };
    const testBody = isExpress
      ? openaiToVertexGenerateBody({
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          temperature: 0,
          maxTokens: 16,
        })
      : {
          model: reqCfg.model,
          temperature: 0,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
        };

    const res = await fetch(testUrl, {
      method: 'POST',
      headers: testHeaders,
      body: JSON.stringify(testBody),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        latencyMs,
        modelUsed: reqCfg.model,
        error: sanitizeErrorMessage(`HTTP ${res.status}: ${errText}`, secrets),
        replyPreview: '',
      };
    }

    const rawPayload = await res.json().catch(() => null);
    const payload = isExpress && rawPayload ? vertexResponseToOpenAiChat(rawPayload, reqCfg.model) : rawPayload;
    const reply = String(payload?.choices?.[0]?.message?.content || '').trim();
    return {
      ok: true,
      status: res.status,
      latencyMs,
      modelUsed: payload?.model || reqCfg.model,
      error: null,
      replyPreview: reply.slice(0, 80),
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    return {
      ok: false,
      status: 0,
      latencyMs,
      modelUsed,
      error: sanitizeErrorMessage(err?.message || 'Network or timeout error', secrets),
      replyPreview: '',
    };
  }
}

export async function fetchProviderModels({
  providerType,
  baseUrl,
  apiKey,
  timeoutMs = 15000,
}) {
  const preset = AI_PROVIDER_PRESETS[providerType] || AI_PROVIDER_PRESETS.openai_compat;
  const startedAt = Date.now();
  let secrets = collectSecretsForSanitize(apiKey);

  try {
    const reqCfg = await resolveUpstreamRequestConfig({
      providerType,
      baseUrl: baseUrl || preset.baseUrl,
      secretValue: apiKey,
      model: preset.defaultModel,
    });
    secrets = reqCfg.secrets;

    const res = await fetch(reqCfg.modelsUrl, {
      method: 'GET',
      headers: {
        Authorization: reqCfg.authHeader,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        latencyMs,
        models: [],
        count: 0,
        error: sanitizeErrorMessage(`HTTP ${res.status}: ${errText}`, secrets),
      };
    }

    const payload = await res.json().catch(() => null);
    const rawList = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.publisherModels)
        ? payload.publisherModels
        : Array.isArray(payload?.models)
          ? payload.models
          : Array.isArray(payload)
            ? payload
            : [];
    const seen = new Set();
    const models = [];
    for (const item of rawList) {
      let id =
        typeof item === 'string'
          ? item.trim()
          : String(item?.id || item?.name || '').trim();
      if (!id) continue;
      if (providerType === 'vertex_sa' && id.includes('/models/')) {
        id = id.slice(id.lastIndexOf('/models/') + '/models/'.length).trim();
      }
      if (!id || seen.has(id)) continue;
      seen.add(id);
      models.push(id);
    }
    models.sort((a, b) => a.localeCompare(b));
    const capped = models.slice(0, 200);

    return {
      ok: true,
      status: res.status,
      latencyMs,
      models: capped,
      count: capped.length,
      error: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    return {
      ok: false,
      status: 0,
      latencyMs,
      models: [],
      count: 0,
      error: sanitizeErrorMessage(err?.message || 'Network or timeout error', secrets),
    };
  }
}

export async function fetchProviderRemoteBalance({
  providerType,
  baseUrl,
  apiKey,
  timeoutMs = 15000,
}) {
  const checkedAt = new Date().toISOString();

  if (providerType === 'deepseek') {
    const origin = baseUrl ? assertValidUpstreamUrl(baseUrl).parsed.origin : 'https://api.deepseek.com';
    const endpoint = `${origin}/user/balance`;
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          supported: true,
          display: '',
          rawSummary: null,
          checkedAt,
          error: sanitizeErrorMessage(`HTTP ${res.status}: ${errText}`, [apiKey]),
        };
      }
      const data = await res.json().catch(() => null);
      const infos = Array.isArray(data?.balance_infos) ? data.balance_infos : [];
      const parts = infos
        .map((b) => {
          const cur = String(b?.currency || '').trim();
          const total = String(b?.total_balance ?? '').trim();
          return cur && total ? `${cur} ${total}` : '';
        })
        .filter(Boolean);
      const availPrefix = data?.is_available === false ? '不可用 · ' : '';
      const display = parts.length > 0 ? `${availPrefix}${parts.join(' / ')}` : availPrefix || '已连通（无余额明细）';
      return {
        ok: true,
        supported: true,
        display,
        rawSummary: { is_available: Boolean(data?.is_available), balance_infos: infos },
        checkedAt,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        supported: true,
        display: '',
        rawSummary: null,
        checkedAt,
        error: sanitizeErrorMessage(err?.message || 'Network or timeout error', [apiKey]),
      };
    }
  }

  if (providerType === 'openrouter') {
    const origin = baseUrl ? assertValidUpstreamUrl(baseUrl).parsed.origin : 'https://openrouter.ai';
    const endpoint = `${origin}/api/v1/auth/key`;
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          supported: true,
          display: '',
          rawSummary: null,
          checkedAt,
          error: sanitizeErrorMessage(`HTTP ${res.status}: ${errText}`, [apiKey]),
        };
      }
      const payload = await res.json().catch(() => null);
      const d = payload?.data || {};
      const usageNum = typeof d.usage === 'number' ? d.usage : null;
      const remNum = typeof d.limit_remaining === 'number' ? d.limit_remaining : null;
      const limitNum = typeof d.limit === 'number' ? d.limit : null;

      let display = '已连通';
      if (usageNum !== null && remNum !== null) {
        display = `已用 $${usageNum.toFixed(2)} / 剩余 $${remNum.toFixed(2)}`;
      } else if (usageNum !== null && limitNum === null) {
        display = `已用 $${usageNum.toFixed(2)}（无硬上限）`;
      } else if (remNum !== null) {
        display = `剩余 $${remNum.toFixed(2)}`;
      }

      return {
        ok: true,
        supported: true,
        display,
        rawSummary: { usage: usageNum, limit_remaining: remNum, limit: limitNum },
        checkedAt,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        supported: true,
        display: '',
        rawSummary: null,
        checkedAt,
        error: sanitizeErrorMessage(err?.message || 'Network or timeout error', [apiKey]),
      };
    }
  }

  return {
    ok: true,
    supported: false,
    display: '',
    reason: '该厂商推理 Key 暂不提供官方余额查询接口，请参考网关统计用量与预算备注',
    checkedAt,
  };
}

function wrapStreamWithUsageAccounting(sourceStream, { env, waitUntil, providerId }) {
  if (!sourceStream || !providerId) {
    return sourceStream;
  }

  const decoder = new TextDecoder('utf-8');
  let tail = '';
  let promptTokens = 0;
  let completionTokens = 0;

  const inspectLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]' || !dataStr.includes('"usage"')) return;
    try {
      const parsed = JSON.parse(dataStr);
      const usage = parsed?.usage;
      if (usage && typeof usage === 'object') {
        if (typeof usage.prompt_tokens === 'number') {
          promptTokens = usage.prompt_tokens;
        }
        if (typeof usage.completion_tokens === 'number') {
          completionTokens = usage.completion_tokens;
        }
      }
    } catch {
      // Ignore partial/malformed JSON lines without impacting stream delivery
    }
  };

  const transform = new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      try {
        const text = decoder.decode(chunk, { stream: true });
        if (text) {
          tail += text;
          const lines = tail.split('\n');
          tail = lines.pop() || '';
          if (tail.length > 65536) {
            tail = tail.slice(-16384);
          }
          for (const line of lines) {
            inspectLine(line);
          }
        }
      } catch {
        // Never disrupt streaming output
      }
    },
    flush() {
      try {
        const finalTail = tail + decoder.decode();
        if (finalTail) {
          for (const line of finalTail.split('\n')) {
            inspectLine(line);
          }
        }
      } catch {
        // Ignore decode tail errors
      }
      scheduleAsync(
        waitUntil,
        recordProviderUsage(env, providerId, { promptTokens, completionTokens }),
      );
    },
  });

  return sourceStream.pipeThrough(transform);
}

export async function callAiChatCompletions({
  env,
  waitUntil,
  messages,
  model,
  callerAllowOverride = false,
  temperature,
  maxTokens,
  maxCompletionTokens,
  responseFormat,
  topP,
  stop,
  presencePenalty,
  frequencyPenalty,
  tools,
  toolChoice,
  timeoutMs = 60000,
  transientRetryDelayMs = 400,
}) {
  const candidates = await loadCandidateChain(env);
  if (candidates.length === 0) {
    return {
      ok: false,
      status: 503,
      code: 'AI_UNCONFIGURED',
      error: 'No AI upstream provider is configured.',
    };
  }

  let primaryFailure = null;
  let lastError = 'AI upstream request failed.';
  let lastStatus = 502;
  const allowSingleTransientRetry = candidates.length === 1;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const providerType = candidate.provider_type || candidate.providerType;
    const baseUrl = candidate.base_url || candidate.baseUrl;
    const providerName = candidate.name || providerType;
    const defaultModel = String(candidate.default_model || candidate.defaultModel || '').trim();

    let apiKey;
    try {
      apiKey = candidate.isEnvFallback
        ? candidate.apiKey
        : await decryptSecret(candidate.api_key_enc, env);
    } catch (err) {
      const errMsg = sanitizeErrorMessage(`Key decryption failed: ${err?.message || 'unknown'}`);
      lastError = errMsg;
      lastStatus = 500;
      if (!candidate.isEnvFallback) {
        const checkedAt = new Date().toISOString();
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs: 0,
            checkedAt,
            setCooldown: true,
          }),
        );
        if (candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
      }
      continue;
    }

    const requestedTarget = resolveTargetModel({
      candidate,
      isPrimaryAttempt: i === 0,
      requestedModel: model,
      callerAllowOverride,
    });
    let activeModel = requestedTarget;
    let modelFallbackFrom = null;
    const triedModels = new Set();
    if (activeModel) triedModels.add(normBareModelLower(activeModel));
    if (activeModel && isRestrictedModelCached(candidate.id, activeModel)) {
      const nextModel = pickNextFallbackModel(candidate, triedModels);
      if (nextModel) {
        modelFallbackFrom = activeModel;
        activeModel = nextModel;
        triedModels.add(normBareModelLower(activeModel));
      }
    }

    let transientRetriesUsed = 0;
    let billing403RetriesUsed = 0;
    let modelFallbackCount = modelFallbackFrom ? 1 : 0;

    while (true) {
      let reqCfg;
      let secrets = collectSecretsForSanitize(apiKey);
      try {
        reqCfg = await resolveUpstreamRequestConfig({
          providerType,
          baseUrl,
          secretValue: apiKey,
          model: activeModel,
        });
        secrets = reqCfg.secrets;
      } catch (err) {
        const errMsg = sanitizeErrorMessage(err?.message || 'Invalid upstream config', secrets);
        lastError = errMsg;
        lastStatus = 500;
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs: 0,
            checkedAt: new Date().toISOString(),
            setCooldown: true,
          }),
        );
        if (!candidate.isEnvFallback && candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
        break;
      }

      const isExpress = reqCfg.protocol === 'vertex_express';
      const reqUrl = isExpress
        ? resolveVertexExpressEndpoint({ baseUrl: reqCfg.baseUrl, model: reqCfg.model, stream: false })
        : reqCfg.chatCompletionsUrl;
      const reqHeaders = isExpress
        ? { 'x-goog-api-key': reqCfg.apiKey, 'Content-Type': 'application/json' }
        : { Authorization: reqCfg.authHeader, 'Content-Type': 'application/json' };
      const reqBody = isExpress
        ? openaiToVertexGenerateBody({
            messages,
            temperature,
            maxTokens,
            maxCompletionTokens,
            responseFormat,
            topP,
            stop,
          })
        : buildChatRequestBody({
            model: reqCfg.model,
            messages,
            temperature,
            maxTokens,
            maxCompletionTokens,
            responseFormat,
            topP,
            stop,
            presencePenalty,
            frequencyPenalty,
            tools,
            toolChoice,
            stream: false,
          });

      const startedAt = Date.now();
      try {
        const res = await fetch(reqUrl, {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify(reqBody),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const latencyMs = Date.now() - startedAt;
        const checkedAt = new Date().toISOString();

        if (res.ok) {
          const rawPayload = await res.json().catch(() => null);
          const payload = isExpress && rawPayload ? vertexResponseToOpenAiChat(rawPayload, reqCfg.model) : rawPayload;
          const firstChoice = Array.isArray(payload?.choices) ? payload.choices[0] : null;
          const firstMessage = firstChoice?.message;
          const rawContent = firstMessage?.content;
          const hasNonEmptyContent = typeof rawContent === 'string' && rawContent.trim().length > 0;
          const hasToolCalls = Array.isArray(firstMessage?.tool_calls) && firstMessage.tool_calls.length > 0;
          const finishReason = String(firstChoice?.finish_reason || '').toLowerCase();
          const reasoningTokens = Number(payload?.usage?.completion_tokens_details?.reasoning_tokens || 0);
          const isValidEmptyStop =
            Boolean(firstMessage) &&
            (finishReason === 'length' || finishReason === 'content_filter' || reasoningTokens > 0);
          if (!payload || (!hasNonEmptyContent && !hasToolCalls && !isValidEmptyStop)) {
            const errMsg = 'Upstream returned empty or invalid JSON content.';
            lastError = errMsg;
            lastStatus = 502;
            scheduleAsync(
              waitUntil,
              recordProfileHealth(env, candidate.id, {
                status: 'error',
                error: errMsg,
                latencyMs,
                checkedAt,
                setCooldown: true,
              }),
            );
            if (!candidate.isEnvFallback && candidate.role === 'primary' && !primaryFailure) {
              primaryFailure = { profile: candidate, error: errMsg };
            }
            break;
          }
          if (isValidEmptyStop && typeof rawContent !== 'string' && !hasToolCalls) {
            firstMessage.content = '';
          }
          const content = typeof firstMessage?.content === 'string' ? firstMessage.content : '';

          if (!candidate.isEnvFallback) {
            scheduleAsync(
              waitUntil,
              recordProfileHealth(env, candidate.id, {
                status: 'ok',
                error: null,
                latencyMs,
                checkedAt,
              }),
            );
          }
          const usage = payload?.usage || {};
          scheduleAsync(
            waitUntil,
            recordProviderUsage(env, candidate.id, {
              promptTokens: usage.prompt_tokens || 0,
              completionTokens: usage.completion_tokens || 0,
            }),
          );

          const crossedIntoFallback =
            Boolean(primaryFailure) && (candidate.role === 'fallback' || candidate.isEnvFallback);
          if (crossedIntoFallback) {
            await maybeSendFailoverAlert({
              env,
              waitUntil,
              primaryProfile: primaryFailure.profile,
              primaryError: primaryFailure.error,
              succeededFallback: {
                id: candidate.id,
                name: providerName,
                provider_type: providerType,
              },
            });
          }

          return {
            ok: true,
            payload,
            content: typeof content === 'string' ? content : '',
            providerId: candidate.id,
            providerName,
            providerType,
            modelUsed: payload?.model || activeModel,
            modelFallbackFrom,
            failoveredFrom: primaryFailure ? primaryFailure.profile.name : null,
          };
        }

        const rawErr = await res.text().catch(() => '');
        if (activeModel && isModelLevelFallbackError(res.status, rawErr)) {
          if (res.status === 404) {
            markRestrictedModel(candidate.id, activeModel);
          }
          if (modelFallbackCount < MAX_MODEL_FALLBACKS) {
            const nextModel = pickNextFallbackModel(candidate, triedModels);
            if (nextModel) {
              if (res.status === 403 && transientRetryDelayMs > 0) {
                await sleepMs(Math.min(2000, transientRetryDelayMs * (modelFallbackCount + 1)));
              }
              if (!modelFallbackFrom) modelFallbackFrom = activeModel;
              activeModel = nextModel;
              triedModels.add(normBareModelLower(activeModel));
              modelFallbackCount += 1;
              continue;
            }
          }
          if (res.status === 403 && allowSingleTransientRetry && billing403RetriesUsed < 1) {
            billing403RetriesUsed += 1;
            if (transientRetryDelayMs > 0) {
              await sleepMs(Math.min(2500, transientRetryDelayMs * 3));
            }
            activeModel = defaultModel || requestedTarget;
            modelFallbackFrom = isSameModelName(activeModel, requestedTarget) ? null : requestedTarget;
            continue;
          }
        }

        if (
          allowSingleTransientRetry &&
          transientRetriesUsed < 2 &&
          isTransientRetryableStatus(res.status)
        ) {
          transientRetriesUsed += 1;
          await sleepMs(transientRetryDelayMs * transientRetriesUsed);
          continue;
        }

        const errMsg = sanitizeErrorMessage(`HTTP ${res.status}: ${rawErr}`, secrets);
        lastError = errMsg;
        lastStatus = res.status;

        const failoverWorthy = isFailoverWorthy(res.status, null);
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
            setCooldown: failoverWorthy,
          }),
        );

        if (!failoverWorthy) {
          return {
            ok: false,
            status: res.status,
            code: 'AI_CLIENT_ERROR',
            error: errMsg,
          };
        }

        if (!candidate.isEnvFallback && candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
        break;
      } catch (err) {
        if (allowSingleTransientRetry && transientRetriesUsed < 2) {
          transientRetriesUsed += 1;
          await sleepMs(transientRetryDelayMs * transientRetriesUsed);
          continue;
        }
        const latencyMs = Date.now() - startedAt;
        const checkedAt = new Date().toISOString();
        const errMsg = sanitizeErrorMessage(err?.message || 'Upstream network/timeout error', secrets);
        lastError = errMsg;
        lastStatus = 502;

        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
            setCooldown: true,
          }),
        );
        if (!candidate.isEnvFallback && candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
        break;
      }
    }
  }

  if (primaryFailure) {
    await maybeSendFailoverAlert({
      env,
      waitUntil,
      primaryProfile: primaryFailure.profile,
      primaryError: primaryFailure.error,
      succeededFallback: null,
    });
  }

  return {
    ok: false,
    status: lastStatus >= 400 ? lastStatus : 502,
    code: 'AI_UPSTREAM_ERROR',
    error: lastError,
  };
}

export async function callAiChatCompletionsStream({
  env,
  waitUntil,
  messages,
  model,
  callerAllowOverride = false,
  temperature,
  maxTokens,
  maxCompletionTokens,
  responseFormat,
  topP,
  stop,
  presencePenalty,
  frequencyPenalty,
  tools,
  toolChoice,
  streamOptions,
  timeoutMs = 90000,
  transientRetryDelayMs = 400,
}) {
  const candidates = await loadCandidateChain(env);
  if (candidates.length === 0) {
    return {
      ok: false,
      status: 503,
      code: 'AI_UNCONFIGURED',
      error: 'No AI upstream provider is configured.',
    };
  }

  let primaryFailure = null;
  let lastError = 'AI upstream stream request failed.';
  let lastStatus = 502;
  const allowSingleTransientRetry = candidates.length === 1;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const providerType = candidate.provider_type || candidate.providerType;
    const baseUrl = candidate.base_url || candidate.baseUrl;
    const providerName = candidate.name || providerType;
    const defaultModel = String(candidate.default_model || candidate.defaultModel || '').trim();

    let apiKey;
    try {
      apiKey = candidate.isEnvFallback
        ? candidate.apiKey
        : await decryptSecret(candidate.api_key_enc, env);
    } catch (err) {
      const errMsg = sanitizeErrorMessage(`Key decryption failed: ${err?.message || 'unknown'}`);
      lastError = errMsg;
      lastStatus = 500;
      if (!candidate.isEnvFallback) {
        const checkedAt = new Date().toISOString();
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs: 0,
            checkedAt,
            setCooldown: true,
          }),
        );
        if (candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
      }
      continue;
    }

    const requestedTarget = resolveTargetModel({
      candidate,
      isPrimaryAttempt: i === 0,
      requestedModel: model,
      callerAllowOverride,
    });
    let activeModel = requestedTarget;
    let modelFallbackFrom = null;
    const triedModels = new Set();
    if (activeModel) triedModels.add(normBareModelLower(activeModel));
    if (activeModel && isRestrictedModelCached(candidate.id, activeModel)) {
      const nextModel = pickNextFallbackModel(candidate, triedModels);
      if (nextModel) {
        modelFallbackFrom = activeModel;
        activeModel = nextModel;
        triedModels.add(normBareModelLower(activeModel));
      }
    }

    let transientRetriesUsed = 0;
    let billing403RetriesUsed = 0;
    let modelFallbackCount = modelFallbackFrom ? 1 : 0;

    while (true) {
      let reqCfg;
      let secrets = collectSecretsForSanitize(apiKey);
      try {
        reqCfg = await resolveUpstreamRequestConfig({
          providerType,
          baseUrl,
          secretValue: apiKey,
          model: activeModel,
        });
        secrets = reqCfg.secrets;
      } catch (err) {
        const errMsg = sanitizeErrorMessage(err?.message || 'Invalid upstream config', secrets);
        lastError = errMsg;
        lastStatus = 500;
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs: 0,
            checkedAt: new Date().toISOString(),
            setCooldown: true,
          }),
        );
        if (!candidate.isEnvFallback && candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
        break;
      }

      const isExpress = reqCfg.protocol === 'vertex_express';
      const reqUrl = isExpress
        ? resolveVertexExpressEndpoint({ baseUrl: reqCfg.baseUrl, model: reqCfg.model, stream: true })
        : reqCfg.chatCompletionsUrl;
      const reqHeaders = isExpress
        ? { 'x-goog-api-key': reqCfg.apiKey, 'Content-Type': 'application/json' }
        : { Authorization: reqCfg.authHeader, 'Content-Type': 'application/json' };
      const reqBody = isExpress
        ? openaiToVertexGenerateBody({
            messages,
            temperature,
            maxTokens,
            maxCompletionTokens,
            responseFormat,
            topP,
            stop,
          })
        : buildChatRequestBody({
            model: reqCfg.model,
            messages,
            temperature,
            maxTokens,
            maxCompletionTokens,
            responseFormat,
            topP,
            stop,
            presencePenalty,
            frequencyPenalty,
            tools,
            toolChoice,
            stream: true,
            streamOptions,
          });

      const startedAt = Date.now();
      try {
        const res = await fetchWithHeaderTimeout(
          fetch,
          reqUrl,
          {
            method: 'POST',
            headers: reqHeaders,
            body: JSON.stringify(reqBody),
          },
          timeoutMs,
        );
        const latencyMs = Date.now() - startedAt;
        const checkedAt = new Date().toISOString();

        if (res.ok) {
          if (!candidate.isEnvFallback) {
            scheduleAsync(
              waitUntil,
              recordProfileHealth(env, candidate.id, {
                status: 'ok',
                error: null,
                latencyMs,
                checkedAt,
              }),
            );
          }

          const crossedIntoFallback =
            Boolean(primaryFailure) && (candidate.role === 'fallback' || candidate.isEnvFallback);
          if (crossedIntoFallback) {
            await maybeSendFailoverAlert({
              env,
              waitUntil,
              primaryProfile: primaryFailure.profile,
              primaryError: primaryFailure.error,
              succeededFallback: {
                id: candidate.id,
                name: providerName,
                provider_type: providerType,
              },
            });
          }

          const sseBody = isExpress ? transformVertexSseToOpenAiSse(res.body, reqCfg.model) : res.body;
          const wrappedStream = wrapStreamWithUsageAccounting(sseBody, {
            env,
            waitUntil,
            providerId: candidate.id,
          });

          return {
            ok: true,
            stream: wrappedStream,
            contentType: res.headers.get('content-type') || 'text/event-stream; charset=utf-8',
            providerId: candidate.id,
            providerName,
            providerType,
            modelUsed: activeModel,
            modelFallbackFrom,
            failoveredFrom: primaryFailure ? primaryFailure.profile.name : null,
          };
        }

        const rawErr = await res.text().catch(() => '');
        if (activeModel && isModelLevelFallbackError(res.status, rawErr)) {
          if (res.status === 404) {
            markRestrictedModel(candidate.id, activeModel);
          }
          if (modelFallbackCount < MAX_MODEL_FALLBACKS) {
            const nextModel = pickNextFallbackModel(candidate, triedModels);
            if (nextModel) {
              if (res.status === 403 && transientRetryDelayMs > 0) {
                await sleepMs(Math.min(2000, transientRetryDelayMs * (modelFallbackCount + 1)));
              }
              if (!modelFallbackFrom) modelFallbackFrom = activeModel;
              activeModel = nextModel;
              triedModels.add(normBareModelLower(activeModel));
              modelFallbackCount += 1;
              continue;
            }
          }
          if (res.status === 403 && allowSingleTransientRetry && billing403RetriesUsed < 1) {
            billing403RetriesUsed += 1;
            if (transientRetryDelayMs > 0) {
              await sleepMs(Math.min(2500, transientRetryDelayMs * 3));
            }
            activeModel = defaultModel || requestedTarget;
            modelFallbackFrom = isSameModelName(activeModel, requestedTarget) ? null : requestedTarget;
            continue;
          }
        }

        if (
          allowSingleTransientRetry &&
          transientRetriesUsed < 2 &&
          isTransientRetryableStatus(res.status)
        ) {
          transientRetriesUsed += 1;
          await sleepMs(transientRetryDelayMs * transientRetriesUsed);
          continue;
        }

        const errMsg = sanitizeErrorMessage(`HTTP ${res.status}: ${rawErr}`, secrets);
        lastError = errMsg;
        lastStatus = res.status;

        const failoverWorthy = isFailoverWorthy(res.status, null);
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
            setCooldown: failoverWorthy,
          }),
        );

        if (!failoverWorthy) {
          return {
            ok: false,
            status: res.status,
            code: 'AI_CLIENT_ERROR',
            error: errMsg,
          };
        }

        if (!candidate.isEnvFallback && candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
        break;
      } catch (err) {
        if (allowSingleTransientRetry && transientRetriesUsed < 2) {
          transientRetriesUsed += 1;
          await sleepMs(transientRetryDelayMs * transientRetriesUsed);
          continue;
        }
        const latencyMs = Date.now() - startedAt;
        const checkedAt = new Date().toISOString();
        const errMsg = sanitizeErrorMessage(err?.message || 'Upstream network/timeout error', secrets);
        lastError = errMsg;
        lastStatus = 502;

        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
            setCooldown: true,
          }),
        );
        if (!candidate.isEnvFallback && candidate.role === 'primary' && !primaryFailure) {
          primaryFailure = { profile: candidate, error: errMsg };
        }
        break;
      }
    }
  }

  if (primaryFailure) {
    await maybeSendFailoverAlert({
      env,
      waitUntil,
      primaryProfile: primaryFailure.profile,
      primaryError: primaryFailure.error,
      succeededFallback: null,
    });
  }

  return {
    ok: false,
    status: lastStatus >= 400 ? lastStatus : 502,
    code: 'AI_UPSTREAM_ERROR',
    error: lastError,
  };
}
