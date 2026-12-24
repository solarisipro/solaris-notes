import { jsonResponse } from '../../_lib/auth.js';
import { requireConsoleAuth } from '../../_lib/rbac.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireConsoleAuth(request, env, 'ai_gateway');
  if (auth.errorResponse) return auth.errorResponse;

  const baseUrl = String(env?.SITE_URL || 'https://solaris-sub.xyz').replace(/\/+$/, '');
  const hookConfigured = Boolean(String(env?.GCP_BUDGET_HOOK_SECRET || '').trim());
  const hookBaseUrl = `${baseUrl}/api/internal/gcp-budget-hook`;

  if (!env?.DB) {
    return jsonResponse({
      hookConfigured,
      hookBaseUrl,
      events: [],
    });
  }

  try {
    const res = await env.DB.prepare(
      `SELECT id, message_id, budget_display_name, gcp_project_id,
              cost_amount, budget_amount, currency_code, alert_threshold_exceeded,
              action_taken, detail, created_at
       FROM gcp_budget_events
       ORDER BY created_at DESC
       LIMIT 20`,
    ).all();
    return jsonResponse({
      hookConfigured,
      hookBaseUrl,
      events: res?.results || [],
    });
  } catch {
    return jsonResponse({
      hookConfigured,
      hookBaseUrl,
      events: [],
      migrationPending: true,
    });
  }
}
