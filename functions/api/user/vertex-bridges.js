import { getCurrentUser, jsonResponse } from '../../_lib/auth.js';
import { sanitizeErrorMessage } from '../../_lib/ai-gateway.js';
import {
  BRIDGE_PUBLIC_BASE_URL,
  DEFAULT_BRIDGE_BASE_URL,
  DEFAULT_BRIDGE_DAILY_LIMIT,
  DEFAULT_BRIDGE_MODEL,
  MAX_BRIDGES_PER_USER,
  encryptSecret,
  extractVertexLocation,
  formatBridgeRow,
  generateBridgeApiKey,
  getEncryptionSecret,
  getVertexSaAccessToken,
  normalizeVertexSaBaseUrl,
  parseVertexServiceAccountJson,
  randomId,
  todayUtc,
} from '../../_lib/vertex-bridge.js';
import {
  DEFAULT_VERTEX_EXPRESS_BASE_URL,
  encodeVertexApiKeyEnvelope,
  parseVertexApiKey,
  verifyVertexApiKey,
} from '../../_lib/vertex-express.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const day = todayUtc();
  const rowsRes = await env.DB.prepare(
    'SELECT * FROM user_vertex_bridges WHERE user_id = ? ORDER BY created_at DESC',
  )
    .bind(user.id)
    .all();
  const rows = rowsRes?.results || [];

  const usageMap = new Map();
  if (rows.length > 0) {
    try {
      const usageRes = await env.DB.prepare(
        `SELECT u.bridge_id, u.requests, u.prompt_tokens, u.completion_tokens, u.errors
         FROM user_vertex_bridge_usage_daily u
         INNER JOIN user_vertex_bridges b ON b.id = u.bridge_id
         WHERE b.user_id = ? AND u.day = ?`,
      )
        .bind(user.id, day)
        .all();
      for (const u of usageRes?.results || []) {
        usageMap.set(u.bridge_id, u);
      }
    } catch {
      // Fall back to zero today usage if daily table is empty
    }
  }

  return jsonResponse({
    maxBridges: MAX_BRIDGES_PER_USER,
    defaultDailyLimit: DEFAULT_BRIDGE_DAILY_LIMIT,
    baseUrl: BRIDGE_PUBLIC_BASE_URL,
    bridges: rows.map((row) => formatBridgeRow(row, usageMap.get(row.id) || null)),
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse(
      { error: 'Encryption secret is not configured on the server.' },
      503,
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM user_vertex_bridges WHERE user_id = ?',
  )
    .bind(user.id)
    .first();
  if (Number(countRow?.cnt || 0) >= MAX_BRIDGES_PER_USER) {
    return jsonResponse(
      {
        error: `Each account can host at most ${MAX_BRIDGES_PER_USER} Vertex Bridges. Delete an existing bridge before creating a new one.`,
      },
      400,
    );
  }

  const isApiKeyMode =
    body?.authMode === 'api_key' ||
    Boolean(String(body?.vertexApiKey || body?.apiKey || '').trim());

  const defaultModel =
    String(body?.defaultModel || DEFAULT_BRIDGE_MODEL).trim().slice(0, 120) ||
    DEFAULT_BRIDGE_MODEL;
  const sharedToPool = body?.sharedToPool === true || body?.sharedToPool === 1 ? 1 : 0;

  let projectId = '';
  let location = 'global';
  let baseUrl = DEFAULT_BRIDGE_BASE_URL;
  let name = '';
  let secretToEncrypt = '';

  if (isApiKeyMode) {
    let parsedKey;
    try {
      parsedKey = parseVertexApiKey(body?.vertexApiKey || body?.apiKey);
    } catch (err) {
      return jsonResponse({ error: err?.message || 'Invalid Vertex API Key.' }, 400);
    }

    baseUrl = DEFAULT_VERTEX_EXPRESS_BASE_URL;
    location = 'global';
    projectId = 'vertex-express';
    name =
      String(body?.name || '').trim().slice(0, 80) ||
      'Vertex Express Key';

    if (body?.verifyAuth !== false) {
      try {
        await verifyVertexApiKey({ apiKey: parsedKey, model: defaultModel });
      } catch (err) {
        const safeErr = sanitizeErrorMessage(
          err?.message || 'Unable to verify Vertex API Key with Google.',
          [parsedKey],
        );
        return jsonResponse(
          {
            error: `Vertex API Key verification failed: ${safeErr}`,
          },
          400,
        );
      }
    }

    secretToEncrypt = encodeVertexApiKeyEnvelope(parsedKey);
  } else {
    const rawSaInput = body?.saJson;
    const saJsonStr =
      typeof rawSaInput === 'string'
        ? rawSaInput.trim()
        : rawSaInput && typeof rawSaInput === 'object'
          ? JSON.stringify(rawSaInput)
          : '';

    let parsedSa;
    try {
      parsedSa = parseVertexServiceAccountJson(saJsonStr);
    } catch (err) {
      return jsonResponse({ error: err?.message || 'Invalid Service Account JSON.' }, 400);
    }

    try {
      baseUrl = normalizeVertexSaBaseUrl(body?.baseUrl || body?.location || DEFAULT_BRIDGE_BASE_URL);
      location = extractVertexLocation(baseUrl);
    } catch (err) {
      return jsonResponse({ error: err?.message || 'Invalid Vertex region or Base URL.' }, 400);
    }

    projectId = parsedSa.project_id;
    name =
      String(body?.name || '').trim().slice(0, 80) ||
      `Vertex Bridge (${parsedSa.project_id})`;

    // Verify the Service Account JSON can exchange a real OAuth2 token before saving
    if (body?.verifyAuth !== false) {
      try {
        await getVertexSaAccessToken({ saJson: parsedSa });
      } catch (err) {
        const safeErr = sanitizeErrorMessage(
          err?.message || 'Unable to exchange OAuth token with Google.',
          [saJsonStr, parsedSa.private_key],
        );
        return jsonResponse(
          {
            error: `Service Account credential verification failed: ${safeErr}`,
          },
          400,
        );
      }
    }

    secretToEncrypt = saJsonStr;
  }

  const saJsonEnc = await encryptSecret(secretToEncrypt, env);
  const { apiKey, tokenHash, tokenHint } = await generateBridgeApiKey();
  const id = randomId('vb');
  const nowIso = new Date().toISOString();

  try {
    await env.DB.prepare(
      `INSERT INTO user_vertex_bridges (
         id, user_id, name, project_id, location, base_url, default_model,
         sa_json_enc, token_hash, token_hint, daily_limit, enabled, shared_to_pool,
         last_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'ok', ?, ?)`,
    )
      .bind(
        id,
        user.id,
        name,
        projectId,
        location,
        baseUrl,
        defaultModel,
        saJsonEnc,
        tokenHash,
        tokenHint,
        DEFAULT_BRIDGE_DAILY_LIMIT,
        sharedToPool,
        nowIso,
        nowIso,
      )
      .run();
  } catch (err) {
    if (!/no such column|shared_to_pool/i.test(String(err?.message || ''))) {
      throw err;
    }
    if (sharedToPool === 1) {
      return jsonResponse(
        { error: 'Shared team pool column is not ready. Apply migration 0013 first.' },
        503,
      );
    }
    await env.DB.prepare(
      `INSERT INTO user_vertex_bridges (
         id, user_id, name, project_id, location, base_url, default_model,
         sa_json_enc, token_hash, token_hint, daily_limit, enabled,
         last_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'ok', ?, ?)`,
    )
      .bind(
        id,
        user.id,
        name,
        projectId,
        location,
        baseUrl,
        defaultModel,
        saJsonEnc,
        tokenHash,
        tokenHint,
        DEFAULT_BRIDGE_DAILY_LIMIT,
        nowIso,
        nowIso,
      )
      .run();
  }

  const row = await env.DB.prepare(
    'SELECT * FROM user_vertex_bridges WHERE id = ? LIMIT 1',
  )
    .bind(id)
    .first();

  return jsonResponse(
    {
      bridge: formatBridgeRow(row),
      apiKey,
      baseUrl: BRIDGE_PUBLIC_BASE_URL,
    },
    201,
  );
}
