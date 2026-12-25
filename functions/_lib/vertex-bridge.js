/**
 * Self-hosted Vertex Bridge core helpers for logged-in users.
 * Allows users to upload a least-privilege GCP Service Account JSON (Vertex AI User),
 * encrypts it with AES-256-GCM at rest, issues a hashed sk-sn-... OpenAI-compatible API key,
 * enforces atomic daily request quotas, and proxies non-streaming & streaming requests
 * directly to the user's own GCP Vertex AI OpenAI endpoint.
 */

import { sha256Hex, randomId, jsonResponse } from './auth.js';
import { encryptSecret, decryptSecret, getEncryptionSecret, maskApiKey } from './ai-crypto.js';
import {
  parseVertexServiceAccountJson,
  normalizeVertexSaBaseUrl,
  extractVertexLocation,
  getVertexSaAccessToken,
} from './vertex-sa-auth.js';
import {
  buildChatRequestBody,
  fetchWithHeaderTimeout,
  resolveVertexSaEndpoints,
  sanitizeErrorMessage,
  todayUtc,
} from './ai-gateway.js';
import {
  DEFAULT_VERTEX_EXPRESS_BASE_URL,
  decodeBridgeCredential,
  openaiToVertexGenerateBody,
  resolveVertexExpressEndpoint,
  transformVertexSseToOpenAiSse,
  vertexResponseToOpenAiChat,
} from './vertex-express.js';

export const MAX_BRIDGES_PER_USER = 2;
export const DEFAULT_BRIDGE_DAILY_LIMIT = 300;
export const DEFAULT_BRIDGE_BASE_URL = 'https://aiplatform.googleapis.com';
export const DEFAULT_BRIDGE_MODEL = 'gemini-4-hydrogen';
export const BRIDGE_PUBLIC_BASE_URL = 'https://solaris-sub.xyz/api/v1';

const VIRTUAL_DEFAULT_MODELS = new Set(['auto', 'default', 'solaris-default']);
const BRIDGE_STANDARD_MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-4-carbon',
];

export {
  encryptSecret,
  decryptSecret,
  getEncryptionSecret,
  parseVertexServiceAccountJson,
  normalizeVertexSaBaseUrl,
  extractVertexLocation,
  getVertexSaAccessToken,
  randomId,
  todayUtc,
};

export function getBridgeCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-API-Key',
  };
}

export function buildOpenAiErrorResponse(
  message,
  status = 400,
  { type = 'invalid_request_error', code = null } = {},
) {
  return jsonResponse(
    {
      error: {
        message: String(message || 'Request failed.'),
        type,
        code,
      },
    },
    status,
    getBridgeCorsHeaders(),
  );
}

export async function generateBridgeApiKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const apiKey = `sk-sn-${hex}`;
  const tokenHash = await sha256Hex(apiKey);
  const tokenHint = maskApiKey(apiKey);
  return { apiKey, tokenHash, tokenHint };
}

export function formatBridgeRow(row, todayUsage = null) {
  if (!row) return null;
  const formatted = {
    id: row.id,
    name: row.name,
    authMode: row.project_id === 'vertex-express' ? 'api_key' : 'service_account',
    projectId: row.project_id,
    location: row.location || 'global',
    baseUrl: row.base_url,
    defaultModel: row.default_model || DEFAULT_BRIDGE_MODEL,
    tokenHint: row.token_hint,
    dailyLimit: Number(row.daily_limit || DEFAULT_BRIDGE_DAILY_LIMIT),
    enabled: Number(row.enabled) === 1,
    sharedToPool: Number(row.shared_to_pool || 0) === 1,
    poolCooldownUntil: row.pool_cooldown_until || null,
    disabledReason: row.disabled_reason || null,
    lastStatus: row.last_status || 'unknown',
    lastError: row.last_error || null,
    lastUsedAt: row.last_used_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    usage: {
      todayRequests: Number(todayUsage?.requests ?? row.today_requests ?? 0),
      todayPromptTokens: Number(todayUsage?.prompt_tokens ?? row.today_prompt_tokens ?? 0),
      todayCompletionTokens: Number(
        todayUsage?.completion_tokens ?? row.today_completion_tokens ?? 0,
      ),
      todayErrors: Number(todayUsage?.errors ?? row.today_errors ?? 0),
      totalRequests: Number(row.total_requests || 0),
      totalPromptTokens: Number(row.total_prompt_tokens || 0),
      totalCompletionTokens: Number(row.total_completion_tokens || 0),
    },
  };
  if (row.owner_email !== undefined) {
    formatted.ownerEmail = row.owner_email || '';
  }
  if (row.owner_name !== undefined) {
    formatted.ownerName = row.owner_name || '';
  }
  if (row.user_id !== undefined && row.owner_email !== undefined) {
    formatted.userId = row.user_id;
  }
  return formatted;
}

export function extractBridgeApiKey(request) {
  const authHeader = String(request.headers.get('Authorization') || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (bearer) return bearer;
  }
  const xApiKey = String(request.headers.get('x-api-key') || '').trim();
  return xApiKey || '';
}

export async function authenticateBridgeRequest(request, env) {
  if (!env?.DB) {
    return { ok: false, status: 503, error: 'Database is not configured.' };
  }
  const token = extractBridgeApiKey(request);
  if (!token) {
    return { ok: false, status: 401, error: 'Invalid or missing API key.' };
  }
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    'SELECT * FROM user_vertex_bridges WHERE token_hash = ? LIMIT 1',
  )
    .bind(tokenHash)
    .first();

  if (!row) {
    return { ok: false, status: 401, error: 'Invalid or missing API key.' };
  }
  if (Number(row.enabled) !== 1) {
    return {
      ok: false,
      status: 403,
      error: row.disabled_reason || 'This bridge key has been disabled.',
    };
  }
  return { ok: true, bridge: row };
}

export async function reserveBridgeDailyQuota(env, bridgeId, dailyLimit) {
  if (!env?.DB || !bridgeId) {
    return { allowed: false, requests: 0 };
  }
  const limit = Math.max(0, Math.floor(Number(dailyLimit || 0)));
  if (limit <= 0) {
    return { allowed: false, requests: 0 };
  }
  const day = todayUtc();
  const nowIso = new Date().toISOString();

  const row = await env.DB.prepare(
    `INSERT INTO user_vertex_bridge_usage_daily (
       bridge_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
     ) VALUES (?, ?, 1, 0, 0, 0, ?)
     ON CONFLICT(bridge_id, day) DO UPDATE SET
       requests = user_vertex_bridge_usage_daily.requests + 1,
       updated_at = excluded.updated_at
     WHERE user_vertex_bridge_usage_daily.requests < ?
     RETURNING requests`,
  )
    .bind(bridgeId, day, nowIso, limit)
    .first();

  if (!row || typeof row.requests !== 'number') {
    return { allowed: false, requests: limit };
  }
  return { allowed: true, requests: row.requests };
}

export async function recordBridgeCompletionUsage(
  env,
  bridgeId,
  { promptTokens = 0, completionTokens = 0, ok = true, error = null } = {},
) {
  if (!env?.DB || !bridgeId) return;
  const day = todayUtc();
  const nowIso = new Date().toISOString();
  const pTokens = Math.max(0, Math.floor(Number(promptTokens) || 0));
  const cTokens = Math.max(0, Math.floor(Number(completionTokens) || 0));

  if (ok) {
    try {
      await env.DB.prepare(
        `UPDATE user_vertex_bridge_usage_daily
         SET prompt_tokens = prompt_tokens + ?,
             completion_tokens = completion_tokens + ?,
             updated_at = ?
         WHERE bridge_id = ? AND day = ?`,
      )
        .bind(pTokens, cTokens, nowIso, bridgeId, day)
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
             updated_at = ?
         WHERE id = ?`,
      )
        .bind(pTokens, cTokens, nowIso, nowIso, bridgeId)
        .run();
    } catch {
      // Non-fatal telemetry update
    }
    return;
  }

  // Upstream failed: roll back pre-reserved request count and increment error counter
  try {
    await env.DB.prepare(
      `UPDATE user_vertex_bridge_usage_daily
       SET requests = MAX(0, requests - 1),
           errors = errors + 1,
           updated_at = ?
       WHERE bridge_id = ? AND day = ?`,
    )
      .bind(nowIso, bridgeId, day)
      .run();
  } catch {
    // Non-fatal telemetry update
  }

  try {
    await env.DB.prepare(
      `UPDATE user_vertex_bridges
       SET last_status = 'error',
           last_error = ?,
           last_used_at = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(error ? String(error).slice(0, 300) : 'Upstream request failed.', nowIso, nowIso, bridgeId)
      .run();
  } catch {
    // Non-fatal telemetry update
  }
}

function scheduleAsync(waitUntil, promise) {
  if (typeof waitUntil === 'function') {
    waitUntil(promise.catch(() => {}));
  } else {
    promise.catch(() => {});
  }
}

function collectBridgeSecrets(rawSaJson, parsedSa, accessToken = '') {
  const list = [];
  if (rawSaJson) list.push(String(rawSaJson));
  if (accessToken) list.push(String(accessToken));
  if (parsedSa?.private_key) {
    list.push(String(parsedSa.private_key));
    const stripped = String(parsedSa.private_key)
      .replace(/-----BEGIN PRIVATE KEY-----/g, '')
      .replace(/-----END PRIVATE KEY-----/g, '')
      .replace(/\s+/g, '');
    if (stripped.length >= 12) list.push(stripped.slice(0, 64));
  }
  if (parsedSa?.private_key_id) {
    list.push(String(parsedSa.private_key_id));
  }
  return list;
}

function wrapBridgeStreamWithUsage(sourceStream, { env, waitUntil, bridgeId }) {
  if (!sourceStream || !bridgeId) return sourceStream;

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
      // Ignore partial/malformed SSE lines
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
        recordBridgeCompletionUsage(env, bridgeId, {
          ok: true,
          promptTokens,
          completionTokens,
        }),
      );
    },
  });

  return sourceStream.pipeThrough(transform);
}

export function resolveBridgeModel(requestedModel, defaultModel) {
  const req = String(requestedModel || '').trim();
  const base =
    !req || VIRTUAL_DEFAULT_MODELS.has(req.toLowerCase())
      ? String(defaultModel || DEFAULT_BRIDGE_MODEL).trim() || DEFAULT_BRIDGE_MODEL
      : req;
  return base.includes('/') ? base : `google/${base}`;
}

export function listBridgeModels(bridge) {
  const created = 1734480000;
  const ids = ['solaris-default', 'auto'];
  const defaultModel = String(bridge?.default_model || DEFAULT_BRIDGE_MODEL).trim();
  if (defaultModel && !ids.includes(defaultModel)) {
    ids.push(defaultModel);
  }
  for (const m of BRIDGE_STANDARD_MODELS) {
    if (!ids.includes(m)) ids.push(m);
  }
  return ids.map((id) => ({
    id,
    object: 'model',
    created,
    owned_by: id === 'solaris-default' || id === 'auto' ? 'solaris-vertex-bridge' : 'google-vertex',
  }));
}

export async function forwardBridgeChatCompletion({
  env,
  waitUntil,
  bridge,
  body,
  fetchImpl = fetch,
  timeoutMs = 90000,
}) {
  let rawSecret = '';
  let cred = null;
  let parsedSa = null;
  let accessToken = '';
  let secrets = [];

  try {
    rawSecret = await decryptSecret(bridge.sa_json_enc, env);
    cred = decodeBridgeCredential(rawSecret, parseVertexServiceAccountJson);
    if (cred.mode === 'vertex_api_key') {
      secrets = [cred.apiKey, rawSecret];
    } else {
      parsedSa = cred.saJson;
      secrets = collectBridgeSecrets(rawSecret, parsedSa);
      accessToken = await getVertexSaAccessToken({
        saJson: parsedSa,
        fetchImpl,
      });
      secrets = collectBridgeSecrets(rawSecret, parsedSa, accessToken);
    }
  } catch (err) {
    const errMsg = sanitizeErrorMessage(
      err?.message || 'Failed to authenticate Vertex credential.',
      secrets,
    );
    scheduleAsync(
      waitUntil,
      recordBridgeCompletionUsage(env, bridge.id, { ok: false, error: errMsg }),
    );
    return {
      ok: false,
      status: 502,
      code: 'bridge_auth_error',
      error: errMsg,
    };
  }

  const isExpress = cred.mode === 'vertex_api_key';
  const projectId = isExpress
    ? 'vertex-express'
    : String(bridge.project_id || parsedSa.project_id || '').trim();
  const isStream = body?.stream === true;
  const targetModel = resolveBridgeModel(body?.model, bridge.default_model);
  const bareModel = targetModel.replace(/^google\//i, '');

  let requestUrl = '';
  let requestHeaders = {};
  let reqBody = null;
  try {
    if (isExpress) {
      requestUrl = resolveVertexExpressEndpoint({
        baseUrl: bridge.base_url || DEFAULT_VERTEX_EXPRESS_BASE_URL,
        model: bareModel,
        stream: isStream,
      });
      requestHeaders = {
        'x-goog-api-key': cred.apiKey,
        'Content-Type': 'application/json',
      };
      reqBody = openaiToVertexGenerateBody({
        messages: body.messages,
        temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
        maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
        maxCompletionTokens:
          typeof body.max_completion_tokens === 'number' ? body.max_completion_tokens : undefined,
        responseFormat: body.response_format,
        topP: typeof body.top_p === 'number' ? body.top_p : undefined,
        stop: body.stop,
      });
    } else {
      const endpoints = resolveVertexSaEndpoints({
        baseUrl: bridge.base_url || DEFAULT_BRIDGE_BASE_URL,
        projectId,
      });
      requestUrl = endpoints.chatCompletionsUrl;
      requestHeaders = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      };
      reqBody = buildChatRequestBody({
        model: targetModel,
        messages: body.messages,
        temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
        maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
        maxCompletionTokens:
          typeof body.max_completion_tokens === 'number' ? body.max_completion_tokens : undefined,
        responseFormat: body.response_format,
        topP: typeof body.top_p === 'number' ? body.top_p : undefined,
        stop: body.stop,
        presencePenalty:
          typeof body.presence_penalty === 'number' ? body.presence_penalty : undefined,
        frequencyPenalty:
          typeof body.frequency_penalty === 'number' ? body.frequency_penalty : undefined,
        tools: Array.isArray(body.tools) ? body.tools : undefined,
        toolChoice: body.tool_choice,
        stream: isStream,
        streamOptions: isStream ? body.stream_options : undefined,
      });
    }
  } catch (err) {
    const errMsg = sanitizeErrorMessage(err?.message || 'Invalid Vertex endpoint.', secrets);
    scheduleAsync(
      waitUntil,
      recordBridgeCompletionUsage(env, bridge.id, { ok: false, error: errMsg }),
    );
    return {
      ok: false,
      status: 500,
      code: 'bridge_config_error',
      error: errMsg,
    };
  }

  try {
    const reqInit = {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify(reqBody),
    };
    const res = isStream
      ? await fetchWithHeaderTimeout(fetchImpl, requestUrl, reqInit, timeoutMs)
      : await fetchImpl(requestUrl, {
          ...reqInit,
          signal: AbortSignal.timeout(timeoutMs),
        });

    if (!res.ok) {
      const rawErr = await res.text().catch(() => '');
      const errMsg = sanitizeErrorMessage(`HTTP ${res.status}: ${rawErr}`, secrets);
      scheduleAsync(
        waitUntil,
        recordBridgeCompletionUsage(env, bridge.id, { ok: false, error: errMsg }),
      );
      return {
        ok: false,
        status: res.status >= 400 ? res.status : 502,
        code: 'upstream_error',
        error: errMsg,
      };
    }

    if (isStream) {
      const sseStream = isExpress ? transformVertexSseToOpenAiSse(res.body, bareModel) : res.body;
      const wrappedStream = wrapBridgeStreamWithUsage(sseStream, {
        env,
        waitUntil,
        bridgeId: bridge.id,
      });
      return {
        ok: true,
        stream: wrappedStream,
        contentType: res.headers.get('content-type') || 'text/event-stream; charset=utf-8',
        projectId,
        modelUsed: isExpress ? bareModel : targetModel,
      };
    }

    const rawPayload = await res.json().catch(() => null);
    const payload = isExpress && rawPayload ? vertexResponseToOpenAiChat(rawPayload, bareModel) : rawPayload;
    if (!payload) {
      const errMsg = 'Vertex AI returned invalid JSON response.';
      scheduleAsync(
        waitUntil,
        recordBridgeCompletionUsage(env, bridge.id, { ok: false, error: errMsg }),
      );
      return {
        ok: false,
        status: 502,
        code: 'upstream_invalid_json',
        error: errMsg,
      };
    }

    const usage = payload?.usage || {};
    scheduleAsync(
      waitUntil,
      recordBridgeCompletionUsage(env, bridge.id, {
        ok: true,
        promptTokens: usage.prompt_tokens || 0,
        completionTokens: usage.completion_tokens || 0,
      }),
    );

    return {
      ok: true,
      payload,
      projectId,
      modelUsed: payload?.model || targetModel,
    };
  } catch (err) {
    const errMsg = sanitizeErrorMessage(err?.message || 'Upstream network/timeout error.', secrets);
    scheduleAsync(
      waitUntil,
      recordBridgeCompletionUsage(env, bridge.id, { ok: false, error: errMsg }),
    );
    return {
      ok: false,
      status: 502,
      code: 'upstream_network_error',
      error: errMsg,
    };
  }
}
