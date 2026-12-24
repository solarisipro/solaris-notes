import { jsonResponse } from '../../_lib/auth.js';
import { timingSafeEqualStr } from '../../_lib/ai-crypto.js';
import {
  handleGcpBudgetNotification,
  parseGcpBudgetPayload,
} from '../../_lib/gcp-budget-guard.js';

function extractHookToken(request) {
  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (match && match[1].trim()) return match[1].trim();
  const reqUrl = new URL(request.url);
  return String(reqUrl.searchParams.get('token') || '').trim();
}

export async function onRequestPost({ request, env }) {
  const configuredSecret = String(env?.GCP_BUDGET_HOOK_SECRET || '').trim();
  if (!configuredSecret) {
    return jsonResponse({ error: 'GCP_BUDGET_HOOK_SECRET is not configured.' }, 503);
  }

  const providedToken = extractHookToken(request);
  if (!providedToken || !timingSafeEqualStr(providedToken, configuredSecret)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  const reqUrl = new URL(request.url);
  const targetProjectId = String(reqUrl.searchParams.get('project') || '').trim() || null;
  const rawThreshold = reqUrl.searchParams.get('threshold');
  let stopThreshold = 1.0;
  if (rawThreshold !== null && rawThreshold.trim() !== '') {
    const parsed = Number(rawThreshold);
    if (!Number.isFinite(parsed) || parsed < 0.1 || parsed > 2.0) {
      return jsonResponse({ error: 'threshold must be a number between 0.1 and 2.0.' }, 400);
    }
    stopThreshold = parsed;
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  let payload;
  try {
    payload = parseGcpBudgetPayload(body);
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Invalid budget notification payload.' }, 400);
  }

  const result = await handleGcpBudgetNotification({
    env,
    payload,
    targetProjectId,
    stopThreshold,
  });

  if (!result.ok) {
    return jsonResponse({ error: result.error || 'Failed to process budget event.' }, result.status || 500);
  }

  return jsonResponse(result, 200);
}
