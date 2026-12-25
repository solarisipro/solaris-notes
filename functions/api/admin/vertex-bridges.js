import { jsonResponse } from '../../_lib/auth.js';
import { requireConsoleAuth } from '../../_lib/rbac.js';
import { formatBridgeRow, todayUtc } from '../../_lib/vertex-bridge.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireConsoleAuth(request, env, 'vertex_bridges');
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const day = todayUtc();
  let res;
  try {
    res = await env.DB.prepare(
      `SELECT
         b.id, b.user_id, b.name, b.project_id, b.location, b.base_url, b.default_model,
         b.token_hint, b.daily_limit, b.enabled, b.shared_to_pool, b.pool_cooldown_until,
         b.disabled_reason, b.last_status,
         b.last_error, b.last_used_at, b.total_requests, b.total_prompt_tokens,
         b.total_completion_tokens, b.created_at, b.updated_at,
         u.email AS owner_email, u.name AS owner_name,
         d.requests AS today_requests, d.prompt_tokens AS today_prompt_tokens,
         d.completion_tokens AS today_completion_tokens, d.errors AS today_errors
       FROM user_vertex_bridges b
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN user_vertex_bridge_usage_daily d ON d.bridge_id = b.id AND d.day = ?
       ORDER BY b.created_at DESC`,
    )
      .bind(day)
      .all();
  } catch (err) {
    if (!/no such column|shared_to_pool|pool_cooldown_until/i.test(String(err?.message || ''))) {
      throw err;
    }
    res = await env.DB.prepare(
      `SELECT
         b.id, b.user_id, b.name, b.project_id, b.location, b.base_url, b.default_model,
         b.token_hint, b.daily_limit, b.enabled, b.disabled_reason, b.last_status,
         b.last_error, b.last_used_at, b.total_requests, b.total_prompt_tokens,
         b.total_completion_tokens, b.created_at, b.updated_at,
         u.email AS owner_email, u.name AS owner_name,
         d.requests AS today_requests, d.prompt_tokens AS today_prompt_tokens,
         d.completion_tokens AS today_completion_tokens, d.errors AS today_errors
       FROM user_vertex_bridges b
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN user_vertex_bridge_usage_daily d ON d.bridge_id = b.id AND d.day = ?
       ORDER BY b.created_at DESC`,
    )
      .bind(day)
      .all();
  }

  const rows = res?.results || [];
  const userSet = new Set();
  let activeBridges = 0;
  let sharedBridges = 0;
  let todayRequests = 0;
  let todayTokens = 0;

  const bridges = rows.map((row) => {
    if (row.user_id) userSet.add(row.user_id);
    if (Number(row.enabled) === 1) activeBridges += 1;
    if (Number(row.shared_to_pool || 0) === 1) sharedBridges += 1;
    todayRequests += Number(row.today_requests || 0);
    todayTokens +=
      Number(row.today_prompt_tokens || 0) + Number(row.today_completion_tokens || 0);
    return formatBridgeRow(row);
  });

  return jsonResponse({
    summary: {
      totalUsers: userSet.size,
      totalBridges: bridges.length,
      activeBridges,
      sharedBridges,
      todayRequests,
      todayTokens,
    },
    bridges,
  });
}
