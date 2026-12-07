import { getCurrentUser, jsonResponse, randomId } from '../_lib/auth.js';

const TOOL_KEY_REGEX = /^[a-z0-9-]{2,48}$/;

export async function onRequestGet({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ records: [] });
  }
  const currentUser = await getCurrentUser(request, env);
  if (!currentUser) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  const { results } = await env.DB.prepare(
    'SELECT id, tool_key, title, payload_json, created_at FROM tool_records WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
  )
    .bind(currentUser.id)
    .all();

  const records = (results || []).map((row) => {
    let payload = {};
    try {
      payload = JSON.parse(row.payload_json || '{}');
    } catch {
      payload = {};
    }
    return {
      id: row.id,
      toolKey: row.tool_key,
      title: row.title,
      payload,
      createdAt: row.created_at,
    };
  });

  return jsonResponse({ records });
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not ready.' }, 503);
  }
  const currentUser = await getCurrentUser(request, env);
  if (!currentUser) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const toolKey = String(body?.toolKey || 'gemini-student-check').trim();
  const title = String(body?.title || '').trim().slice(0, 120);
  const payloadObj = body?.payload && typeof body.payload === 'object' ? body.payload : {};

  if (!TOOL_KEY_REGEX.test(toolKey)) {
    return jsonResponse({ error: 'Invalid tool key.' }, 400);
  }
  if (!title) {
    return jsonResponse({ error: 'Record title is required.' }, 400);
  }

  const serialized = JSON.stringify(payloadObj);
  if (serialized.length > 8192) {
    return jsonResponse({ error: 'Record payload exceeds 8KB limit.' }, 400);
  }

  const id = randomId('rec');
  const createdAt = new Date().toISOString();

  await env.DB.prepare(
    'INSERT INTO tool_records (id, user_id, tool_key, title, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(id, currentUser.id, toolKey, title, serialized, createdAt)
    .run();

  return jsonResponse(
    {
      record: {
        id,
        toolKey,
        title,
        payload: payloadObj,
        createdAt,
      },
    },
    201,
  );
}
