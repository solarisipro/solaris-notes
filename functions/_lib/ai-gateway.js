/**
 * Unified AI upstream dispatcher, preset registry, connection tester,
 * automatic primary -> fallback failover (non-streaming & streaming),
 * seamless model takeover, model listing, and 24h atomic deduplicated Resend alerts.
 */

import { getAdminEmail } from './auth.js';
import { decryptSecret, maskApiKey } from './ai-crypto.js';

export const AI_PROVIDER_TYPES = [
  'vertex_gateway',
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
const VIRTUAL_DEFAULT_MODELS = new Set(['auto', 'default', 'solaris-default']);
const MODELS_CREATED_TS = 1734480000;

export function resolveChatCompletionsUrl(providerType, baseUrl) {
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

export function resolveTargetModel({ candidate, isPrimaryAttempt, requestedModel }) {
  const defaultModel = String(candidate?.default_model || candidate?.defaultModel || '').trim();
  if (!isPrimaryAttempt || candidate?.isEnvFallback) {
    return defaultModel;
  }
  if (Number(candidate?.allow_model_override || 0) !== 1) {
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
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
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

async function loadCandidateChain(env) {
  const candidates = [];
  if (env?.DB) {
    try {
      const primaryRow = await env.DB.prepare(
        "SELECT * FROM ai_provider_profiles WHERE enabled = 1 AND role = 'primary' ORDER BY updated_at DESC LIMIT 1",
      ).first();
      if (primaryRow) {
        candidates.push({ ...primaryRow, isEnvFallback: false });
      }

      const fallbackRes = await env.DB.prepare(
        "SELECT * FROM ai_provider_profiles WHERE enabled = 1 AND role = 'fallback' ORDER BY updated_at DESC",
      ).all();
      for (const row of fallbackRes?.results || []) {
        candidates.push({ ...row, isEnvFallback: false });
      }
    } catch {
      // If table does not exist yet, fall back to env
    }
  }

  if (candidates.length === 0) {
    const envCfg = readEnvFallbackConfig(env);
    if (envCfg) {
      candidates.push(envCfg);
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

async function recordProfileHealth(env, id, { status, error = null, latencyMs = null, checkedAt }) {
  if (!env?.DB || !id || id === '__env_fallback__') return;
  try {
    await env.DB.prepare(
      `UPDATE ai_provider_profiles
       SET last_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = ?
       WHERE id = ?`,
    )
      .bind(status, error, latencyMs, checkedAt, id)
      .run();
  } catch {
    // Non-fatal telemetry update
  }
}

async function maybeSendFailoverAlert({
  env,
  waitUntil,
  primaryProfile,
  primaryError,
  succeededFallback,
}) {
  if (!env?.RESEND_API_KEY || !primaryProfile || primaryProfile.isEnvFallback) return;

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
    ? `[Solaris Notes] AI 主线已降级：${primaryProfile.name} -> ${succeededFallback.name}`
    : `[Solaris Notes] AI 主线及所有备用线均失败：${primaryProfile.name}`;

  const text = [
    'Solaris Notes AI 上游故障告警',
    '',
    `失败主线：${primaryProfile.name} (${primaryProfile.provider_type})`,
    `错误摘要：${primaryError}`,
    succeededFallback
      ? `降级结果：已自动切换至备用线「${succeededFallback.name}」(${succeededFallback.provider_type}) 并成功响应。`
      : '降级结果：所有可用备用线均失败，在线 AI 工具与代理接口当前不可用。',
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
  const resolvedUrl = resolveChatCompletionsUrl(providerType, baseUrl || preset.baseUrl);
  const modelUsed = String(model || '').trim() || preset.defaultModel;
  const startedAt = Date.now();

  try {
    const res = await fetch(resolvedUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: modelUsed,
        temperature: 0,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        latencyMs,
        modelUsed,
        error: sanitizeErrorMessage(`HTTP ${res.status}: ${errText}`, [apiKey]),
        replyPreview: '',
      };
    }

    const payload = await res.json().catch(() => null);
    const reply = String(payload?.choices?.[0]?.message?.content || '').trim();
    return {
      ok: true,
      status: res.status,
      latencyMs,
      modelUsed: payload?.model || modelUsed,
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
      error: sanitizeErrorMessage(err?.message || 'Network or timeout error', [apiKey]),
      replyPreview: '',
    };
  }
}

export async function callAiChatCompletions({
  env,
  waitUntil,
  messages,
  model,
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
  timeoutMs = 45000,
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

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const providerType = candidate.provider_type || candidate.providerType;
    const baseUrl = candidate.base_url || candidate.baseUrl;
    const providerName = candidate.name || providerType;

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
          }),
        );
        if (candidate.role === 'primary') {
          primaryFailure = { profile: candidate, error: errMsg };
        }
      }
      continue;
    }

    let endpoint;
    try {
      endpoint = resolveChatCompletionsUrl(providerType, baseUrl);
    } catch (err) {
      const errMsg = sanitizeErrorMessage(err?.message || 'Invalid upstream URL', [apiKey]);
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
          }),
        );
        if (candidate.role === 'primary') {
          primaryFailure = { profile: candidate, error: errMsg };
        }
      }
      continue;
    }

    const useModel = resolveTargetModel({
      candidate,
      isPrimaryAttempt: i === 0,
      requestedModel: model,
    });
    const reqBody = buildChatRequestBody({
      model: useModel,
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
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(reqBody),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const latencyMs = Date.now() - startedAt;
      const checkedAt = new Date().toISOString();

      if (res.ok) {
        const payload = await res.json().catch(() => null);
        const content = payload?.choices?.[0]?.message?.content;
        const hasToolCalls = Array.isArray(payload?.choices?.[0]?.message?.tool_calls);
        if (!payload || ((typeof content !== 'string' || !content.trim()) && !hasToolCalls)) {
          const errMsg = 'Upstream returned empty or invalid JSON content.';
          lastError = errMsg;
          lastStatus = 502;
          if (!candidate.isEnvFallback) {
            scheduleAsync(
              waitUntil,
              recordProfileHealth(env, candidate.id, {
                status: 'error',
                error: errMsg,
                latencyMs,
                checkedAt,
              }),
            );
            if (candidate.role === 'primary') {
              primaryFailure = { profile: candidate, error: errMsg };
            }
          }
          continue;
        }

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

        if (primaryFailure) {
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
          modelUsed: payload?.model || useModel,
          failoveredFrom: primaryFailure ? primaryFailure.profile.name : null,
        };
      }

      const rawErr = await res.text().catch(() => '');
      const errMsg = sanitizeErrorMessage(`HTTP ${res.status}: ${rawErr}`, [apiKey]);
      lastError = errMsg;
      lastStatus = res.status;

      if (!candidate.isEnvFallback) {
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
          }),
        );
      }

      if (!isFailoverWorthy(res.status, null)) {
        return {
          ok: false,
          status: res.status,
          code: 'AI_CLIENT_ERROR',
          error: errMsg,
        };
      }

      if (!candidate.isEnvFallback && candidate.role === 'primary') {
        primaryFailure = { profile: candidate, error: errMsg };
      }
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const checkedAt = new Date().toISOString();
      const errMsg = sanitizeErrorMessage(err?.message || 'Upstream network/timeout error', [
        apiKey,
      ]);
      lastError = errMsg;
      lastStatus = 502;

      if (!candidate.isEnvFallback) {
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
          }),
        );
        if (candidate.role === 'primary') {
          primaryFailure = { profile: candidate, error: errMsg };
        }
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
  timeoutMs = 45000,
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

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const providerType = candidate.provider_type || candidate.providerType;
    const baseUrl = candidate.base_url || candidate.baseUrl;
    const providerName = candidate.name || providerType;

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
          }),
        );
        if (candidate.role === 'primary') {
          primaryFailure = { profile: candidate, error: errMsg };
        }
      }
      continue;
    }

    let endpoint;
    try {
      endpoint = resolveChatCompletionsUrl(providerType, baseUrl);
    } catch (err) {
      const errMsg = sanitizeErrorMessage(err?.message || 'Invalid upstream URL', [apiKey]);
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
          }),
        );
        if (candidate.role === 'primary') {
          primaryFailure = { profile: candidate, error: errMsg };
        }
      }
      continue;
    }

    const useModel = resolveTargetModel({
      candidate,
      isPrimaryAttempt: i === 0,
      requestedModel: model,
    });
    const reqBody = buildChatRequestBody({
      model: useModel,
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
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(reqBody),
        signal: AbortSignal.timeout(timeoutMs),
      });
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

        if (primaryFailure) {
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
          stream: res.body,
          contentType: res.headers.get('content-type') || 'text/event-stream; charset=utf-8',
          providerId: candidate.id,
          providerName,
          providerType,
          modelUsed: useModel,
          failoveredFrom: primaryFailure ? primaryFailure.profile.name : null,
        };
      }

      const rawErr = await res.text().catch(() => '');
      const errMsg = sanitizeErrorMessage(`HTTP ${res.status}: ${rawErr}`, [apiKey]);
      lastError = errMsg;
      lastStatus = res.status;

      if (!candidate.isEnvFallback) {
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
          }),
        );
      }

      if (!isFailoverWorthy(res.status, null)) {
        return {
          ok: false,
          status: res.status,
          code: 'AI_CLIENT_ERROR',
          error: errMsg,
        };
      }

      if (!candidate.isEnvFallback && candidate.role === 'primary') {
        primaryFailure = { profile: candidate, error: errMsg };
      }
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const checkedAt = new Date().toISOString();
      const errMsg = sanitizeErrorMessage(err?.message || 'Upstream network/timeout error', [
        apiKey,
      ]);
      lastError = errMsg;
      lastStatus = 502;

      if (!candidate.isEnvFallback) {
        scheduleAsync(
          waitUntil,
          recordProfileHealth(env, candidate.id, {
            status: 'error',
            error: errMsg,
            latencyMs,
            checkedAt,
          }),
        );
        if (candidate.role === 'primary') {
          primaryFailure = { profile: candidate, error: errMsg };
        }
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
