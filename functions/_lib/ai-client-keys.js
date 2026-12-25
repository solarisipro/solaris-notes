/**
 * Team Shared AI Access Keys (one key per member, instant disable on offboarding).
 * Issues sk-sn-team-<48 hex> keys stored only as SHA-256 hashes in D1,
 * enforces optional expiry dates and atomic daily request limits (0 = unlimited),
 * tracks per-member daily & total usage (non-streaming and SSE streaming),
 * and routes through the admin's multi-active + fallback AI gateway pool.
 */

import { sha256Hex, randomId } from './auth.js';
import { listAvailableModels, sanitizeErrorMessage, todayUtc } from './ai-gateway.js';
import { extractBridgeApiKey } from './vertex-bridge.js';

export const TEAM_KEY_PREFIX = 'sk-sn-team-';
export const DEFAULT_TEAM_KEY_DAILY_LIMIT = 200;
export const TEAM_CLIENT_BASE_URL = 'https://solaris-sub.xyz/api/v1';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MODELS_CREATED_TS = 1734480000;

export function isTeamClientKeyToken(token) {
  return typeof token === 'string' && token.trim().startsWith(TEAM_KEY_PREFIX);
}

/**
 * Normalize a model id by trimming whitespace and stripping a leading `google/` prefix.
 */
export function normalizeModelId(raw) {
  return String(raw || '').trim().replace(/^google\//i, '');
}

/**
 * Parse admin input for per-key allowedModels (array or comma/newline-separated string).
 */
export function parseAllowedModelsInput(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,\n\r]+/)
      : [];
  const seen = new Set();
  const result = [];
  for (const item of list) {
    const id = String(item || '').trim();
    if (!id) continue;
    if (id.length > 100) {
      throw new Error('Each allowed model id must be at most 100 characters.');
    }
    const key = normalizeModelId(id).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(id);
    if (result.length > 30) {
      throw new Error('At most 30 allowed models may be configured per key.');
    }
  }
  return result;
}

/**
 * Safely parse a stored allowed_models_json column into a string array.
 */
export function parseAllowedModelsJson(rawJson) {
  if (!rawJson) return [];
  try {
    const parsed = Array.isArray(rawJson) ? rawJson : JSON.parse(String(rawJson));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => String(x || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

export async function generateTeamClientApiKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const apiKey = `${TEAM_KEY_PREFIX}${hex}`;
  const tokenHash = await sha256Hex(apiKey);
  const tokenHint = `sk-sn-t...${hex.slice(-4)}`;
  return { apiKey, tokenHash, tokenHint };
}

export function normalizeExpiresAt(input) {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (!raw) return null;

  if (DATE_ONLY_REGEX.test(raw)) {
    const [y, m, d] = raw.split('-').map((n) => Number.parseInt(n, 10));
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      !Number.isFinite(check.getTime()) ||
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() + 1 !== m ||
      check.getUTCDate() !== d
    ) {
      throw new Error('Invalid expiresAt date.');
    }
    return `${raw}T23:59:59.999Z`;
  }

  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) {
    throw new Error('Invalid expiresAt timestamp.');
  }
  return parsed.toISOString();
}

export function isClientKeyExpired(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return false;
  const ts = Date.parse(String(expiresAt));
  if (!Number.isFinite(ts)) return false;
  return ts < nowMs;
}

export async function authenticateTeamClientKey(request, env) {
  if (!env?.DB) {
    return {
      ok: false,
      status: 503,
      code: 'service_unavailable',
      error: 'Database is not configured.',
    };
  }
  const token = extractBridgeApiKey(request);
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_api_key',
      error: 'Invalid or missing API key.',
    };
  }
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    'SELECT * FROM ai_client_keys WHERE token_hash = ? LIMIT 1',
  )
    .bind(tokenHash)
    .first();

  if (!row) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_api_key',
      error: 'Invalid or missing API key.',
    };
  }
  if (Number(row.enabled) !== 1) {
    return {
      ok: false,
      status: 403,
      code: 'key_disabled',
      error: row.disabled_reason || 'This team access key has been disabled by an administrator.',
    };
  }
  if (isClientKeyExpired(row.expires_at)) {
    return {
      ok: false,
      status: 403,
      code: 'key_expired',
      error: 'This team access key has expired.',
    };
  }
  return { ok: true, clientKey: row };
}

export async function reserveTeamKeyDailyQuota(env, keyId, dailyLimit) {
  if (!env?.DB || !keyId) {
    return { allowed: false, requests: 0 };
  }
  const limit = Math.floor(Number(dailyLimit ?? 0));
  const day = todayUtc();
  const nowIso = new Date().toISOString();

  if (!Number.isFinite(limit) || limit <= 0) {
    const row = await env.DB.prepare(
      `INSERT INTO ai_client_key_usage_daily (
         key_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
       ) VALUES (?, ?, 1, 0, 0, 0, ?)
       ON CONFLICT(key_id, day) DO UPDATE SET
         requests = ai_client_key_usage_daily.requests + 1,
         updated_at = excluded.updated_at
       RETURNING requests`,
    )
      .bind(keyId, day, nowIso)
      .first();
    return {
      allowed: true,
      unlimited: true,
      requests: Number(row?.requests || 1),
    };
  }

  const row = await env.DB.prepare(
    `INSERT INTO ai_client_key_usage_daily (
       key_id, day, requests, prompt_tokens, completion_tokens, errors, updated_at
     ) VALUES (?, ?, 1, 0, 0, 0, ?)
     ON CONFLICT(key_id, day) DO UPDATE SET
       requests = ai_client_key_usage_daily.requests + 1,
       updated_at = excluded.updated_at
     WHERE ai_client_key_usage_daily.requests < ?
     RETURNING requests`,
  )
    .bind(keyId, day, nowIso, limit)
    .first();

  if (!row || typeof row.requests !== 'number') {
    return { allowed: false, requests: limit };
  }
  return { allowed: true, unlimited: false, requests: row.requests };
}

export async function recordTeamKeyCompletionUsage(
  env,
  keyId,
  { promptTokens = 0, completionTokens = 0, ok = true, error = null } = {},
) {
  if (!env?.DB || !keyId) return;
  const day = todayUtc();
  const nowIso = new Date().toISOString();
  const pTokens = Math.max(0, Math.floor(Number(promptTokens) || 0));
  const cTokens = Math.max(0, Math.floor(Number(completionTokens) || 0));

  if (ok) {
    try {
      await env.DB.prepare(
        `UPDATE ai_client_key_usage_daily
         SET prompt_tokens = prompt_tokens + ?,
             completion_tokens = completion_tokens + ?,
             updated_at = ?
         WHERE key_id = ? AND day = ?`,
      )
        .bind(pTokens, cTokens, nowIso, keyId, day)
        .run();
    } catch {
      // Non-fatal telemetry update
    }

    try {
      await env.DB.prepare(
        `UPDATE ai_client_keys
         SET total_requests = COALESCE(total_requests, 0) + 1,
             total_prompt_tokens = COALESCE(total_prompt_tokens, 0) + ?,
             total_completion_tokens = COALESCE(total_completion_tokens, 0) + ?,
             last_status = 'ok',
             last_error = NULL,
             last_used_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
        .bind(pTokens, cTokens, nowIso, nowIso, keyId)
        .run();
    } catch {
      // Non-fatal telemetry update
    }
    return;
  }

  const safeErr = sanitizeErrorMessage(error || 'Upstream request failed.').slice(0, 400);

  try {
    await env.DB.prepare(
      `UPDATE ai_client_key_usage_daily
       SET requests = MAX(0, requests - 1),
           errors = errors + 1,
           updated_at = ?
       WHERE key_id = ? AND day = ?`,
    )
      .bind(nowIso, keyId, day)
      .run();
  } catch {
    // Non-fatal telemetry update
  }

  try {
    await env.DB.prepare(
      `UPDATE ai_client_keys
       SET last_status = 'error',
           last_error = ?,
           last_used_at = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(safeErr, nowIso, nowIso, keyId)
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

export function wrapTeamKeyStreamWithUsageAccounting(sourceStream, { env, waitUntil, keyId }) {
  if (!sourceStream || !keyId) return sourceStream;

  const decoder = new TextDecoder('utf-8');
  let tail = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let settled = false;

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

  const reader = sourceStream.getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          try {
            const finalTail = tail + decoder.decode();
            if (finalTail) {
              for (const line of finalTail.split('\n')) {
                inspectLine(line);
              }
            }
          } catch {
            // Ignore trailing decode errors
          }
          if (!settled) {
            settled = true;
            scheduleAsync(
              waitUntil,
              recordTeamKeyCompletionUsage(env, keyId, {
                ok: true,
                promptTokens,
                completionTokens,
              }),
            );
          }
          controller.close();
          return;
        }
        controller.enqueue(value);
        try {
          const text = decoder.decode(value, { stream: true });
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
      } catch (err) {
        if (!settled) {
          settled = true;
          scheduleAsync(
            waitUntil,
            recordTeamKeyCompletionUsage(env, keyId, {
              ok: false,
              error: err?.message || 'Stream interrupted.',
            }),
          );
        }
        controller.error(err);
      }
    },
    cancel(reason) {
      if (!settled) {
        settled = true;
        scheduleAsync(
          waitUntil,
          recordTeamKeyCompletionUsage(env, keyId, {
            ok: true,
            promptTokens,
            completionTokens,
          }),
        );
      }
      return reader.cancel(reason);
    },
  });
}

export function formatClientKeyRow(row, todayUsage = null) {
  if (!row) return null;
  const expiresAt = row.expires_at || null;
  return {
    id: row.id,
    name: row.name,
    ownerEmail: row.owner_email || null,
    note: row.note || null,
    tokenHint: row.token_hint,
    dailyLimit: Number(row.daily_limit ?? DEFAULT_TEAM_KEY_DAILY_LIMIT),
    allowModelOverride: Number(row.allow_model_override || 0) === 1,
    allowedModels: parseAllowedModelsJson(row.allowed_models_json),
    enabled: Number(row.enabled) === 1,
    disabledReason: row.disabled_reason || null,
    expiresAt,
    isExpired: isClientKeyExpired(expiresAt),
    lastStatus: row.last_status || 'unknown',
    lastError: row.last_error || null,
    lastUsedAt: row.last_used_at || null,
    createdBy: row.created_by || null,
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
}

export async function listTeamKeyAvailableModels(env, clientKey) {
  const allowed = parseAllowedModelsJson(clientKey?.allowed_models_json);
  if (allowed.length > 0) {
    return allowed.map((id) => ({
      id,
      object: 'model',
      created: MODELS_CREATED_TS,
      owned_by: 'solaris-gateway',
    }));
  }

  const baseModels = await listAvailableModels(env);
  const seen = new Set(baseModels.map((m) => m.id));
  const result = [...baseModels];

  if (Number(clientKey?.allow_model_override || 0) === 1 && env?.DB) {
    let rows = [];
    try {
      const res = await env.DB.prepare(
        "SELECT provider_type, available_models_json FROM ai_provider_profiles WHERE enabled = 1 AND role = 'primary'",
      ).all();
      rows = res?.results || [];
    } catch {
      try {
        const res = await env.DB.prepare(
          "SELECT provider_type, discovered_models_json FROM ai_provider_profiles WHERE enabled = 1 AND role = 'primary'",
        ).all();
        rows = res?.results || [];
      } catch {
        rows = [];
      }
    }
    for (const row of rows) {
      const rawJson = row?.available_models_json || row?.discovered_models_json;
      if (!rawJson) continue;
      let parsed;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;
      for (const rawId of parsed) {
        const id = String(rawId || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        result.push({
          id,
          object: 'model',
          created: MODELS_CREATED_TS,
          owned_by: String(row.provider_type || 'solaris-gateway'),
        });
      }
    }
  }

  return result;
}

export { randomId, todayUtc };
