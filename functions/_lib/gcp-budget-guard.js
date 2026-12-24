/**
 * GCP Cloud Billing Budget Pub/Sub Push webhook handler & optional billing stop-loss.
 * Works alongside Scheme A (gateway token budget & expiry circuit breaker) so both
 * gateway traffic and account-wide GCP spend are protected.
 */

import { getAdminEmail, randomId } from './auth.js';
import { decryptSecret } from './ai-crypto.js';
import { sanitizeErrorMessage } from './ai-gateway.js';
import { getVertexSaAccessToken, parseVertexServiceAccountJson } from './vertex-sa-auth.js';

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return '';
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parse either a GCP Pub/Sub Push envelope or a direct budget JSON payload.
 */
export function parseGcpBudgetPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Request body must be a JSON object.');
  }

  let messageId = '';
  let attrs = {};
  let dataObj = body;

  if (body.message && typeof body.message === 'object') {
    messageId = String(body.message.messageId || body.message.message_id || '').trim();
    if (body.message.attributes && typeof body.message.attributes === 'object') {
      attrs = body.message.attributes;
    }
    if (typeof body.message.data === 'string' && body.message.data.trim()) {
      const decoded = decodeBase64Utf8(body.message.data);
      try {
        dataObj = JSON.parse(decoded);
      } catch {
        throw new Error('Pub/Sub message.data is not valid base64-encoded JSON.');
      }
    } else {
      dataObj = {};
    }
  } else {
    messageId = String(body.messageId || body.message_id || '').trim();
  }

  if (!dataObj || typeof dataObj !== 'object' || Array.isArray(dataObj)) {
    throw new Error('Budget notification payload must be a JSON object.');
  }

  const budgetDisplayName = String(dataObj.budgetDisplayName || attrs.budgetDisplayName || '').trim().slice(0, 160) || null;
  const billingAccountId = String(attrs.billingAccountId || dataObj.billingAccountId || '').trim().slice(0, 120) || null;
  const projectId = String(dataObj.projectId || attrs.projectId || '').trim().slice(0, 80) || null;
  const costAmount = toFiniteNumber(dataObj.costAmount);
  const budgetAmount = toFiniteNumber(dataObj.budgetAmount);
  const currencyCode = String(dataObj.currencyCode || 'USD').trim().toUpperCase().slice(0, 12);
  const alertThresholdExceeded = toFiniteNumber(dataObj.alertThresholdExceeded);
  const costIntervalStart = String(dataObj.costIntervalStart || '').trim().slice(0, 64) || null;

  if (!messageId) {
    messageId = `direct_${costIntervalStart || 'na'}_${budgetDisplayName || 'budget'}_${costAmount ?? 'na'}_${alertThresholdExceeded ?? 'na'}`;
  }

  return {
    messageId: messageId.slice(0, 180),
    budgetDisplayName,
    billingAccountId,
    projectId,
    costAmount,
    budgetAmount,
    currencyCode,
    alertThresholdExceeded,
    costIntervalStart,
  };
}

export function shouldTriggerBudgetStop({
  costAmount,
  budgetAmount,
  alertThresholdExceeded,
  stopThreshold = 1.0,
}) {
  const threshold = Number.isFinite(Number(stopThreshold)) && Number(stopThreshold) > 0
    ? Number(stopThreshold)
    : 1.0;

  if (alertThresholdExceeded !== null && alertThresholdExceeded !== undefined) {
    const a = Number(alertThresholdExceeded);
    if (Number.isFinite(a) && a >= threshold) return true;
  }
  if (
    costAmount !== null &&
    costAmount !== undefined &&
    budgetAmount !== null &&
    budgetAmount !== undefined
  ) {
    const c = Number(costAmount);
    const b = Number(budgetAmount);
    if (Number.isFinite(c) && Number.isFinite(b) && b > 0 && c >= b * threshold) {
      return true;
    }
  }
  return false;
}

/**
 * Unlink billing from a GCP project via Cloud Billing API.
 * Requires the Service Account to have Billing Project Manager / Project Billing Manager role.
 */
export async function disableGcpProjectBilling({
  saJson,
  projectId,
  fetchImpl = fetch,
  timeoutMs = 15000,
}) {
  let parsedSa;
  try {
    parsedSa = parseVertexServiceAccountJson(saJson);
  } catch (err) {
    return { ok: false, status: 400, error: sanitizeErrorMessage(err?.message || 'Invalid SA JSON') };
  }

  const targetProject = String(projectId || parsedSa.project_id || '').trim();
  if (!targetProject) {
    return { ok: false, status: 400, error: 'Missing GCP project_id.' };
  }

  let accessToken;
  try {
    accessToken = await getVertexSaAccessToken({ saJson: parsedSa, fetchImpl, timeoutMs });
  } catch (err) {
    return {
      ok: false,
      status: 500,
      projectId: targetProject,
      error: sanitizeErrorMessage(err?.message || 'OAuth token exchange failed'),
    };
  }

  const url = `https://cloudbilling.googleapis.com/v1/projects/${encodeURIComponent(targetProject)}/billingInfo`;
  try {
    const checkRes = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (checkRes.ok) {
      const info = await checkRes.json().catch(() => null);
      if (info && info.billingEnabled === false) {
        return { ok: true, status: 200, projectId: targetProject, alreadyDisabled: true };
      }
    }

    const disableRes = await fetchImpl(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ billingAccountName: '' }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!disableRes.ok) {
      const errText = await disableRes.text().catch(() => '');
      return {
        ok: false,
        status: disableRes.status,
        projectId: targetProject,
        error: sanitizeErrorMessage(`Cloud Billing disable failed (HTTP ${disableRes.status}): ${errText}`, [accessToken]),
      };
    }

    return { ok: true, status: disableRes.status, projectId: targetProject, alreadyDisabled: false };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      projectId: targetProject,
      error: sanitizeErrorMessage(err?.message || 'Cloud Billing API request failed', [accessToken]),
    };
  }
}

async function sendBudgetEmail({ env, subject, lines }) {
  if (!env?.RESEND_API_KEY) return;
  const adminEmail = getAdminEmail(env);
  const fromAddr = env.RESEND_FROM || 'Solaris Notes <noreply@solaris-sub.xyz>';
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [adminEmail],
        subject,
        text: lines.join('\n'),
      }),
    });
  } catch {
    // Non-fatal notification failure
  }
}

function formatMoneyText(amount, currency = 'USD') {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return 'N/A';
  const symbol = currency === 'USD' ? '$' : `${currency} `;
  return `${symbol}${Number(amount).toFixed(2)}`;
}

export async function handleGcpBudgetNotification({
  env,
  payload,
  targetProjectId = null,
  stopThreshold = 1.0,
  fetchImpl = fetch,
}) {
  if (!env?.DB) {
    return { ok: false, status: 503, error: 'Database is not configured.' };
  }

  const nowIso = new Date().toISOString();
  const effectiveProjectId = String(targetProjectId || payload.projectId || '').trim() || null;

  // Check idempotency first
  try {
    const dup = await env.DB.prepare(
      'SELECT id, action_taken FROM gcp_budget_events WHERE message_id = ? LIMIT 1',
    )
      .bind(payload.messageId)
      .first();
    if (dup) {
      return {
        ok: true,
        duplicate: true,
        action: dup.action_taken,
        messageId: payload.messageId,
      };
    }
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'gcp_budget_events table is not ready. Run migration 0012 first.',
    };
  }

  const triggered = shouldTriggerBudgetStop({
    costAmount: payload.costAmount,
    budgetAmount: payload.budgetAmount,
    alertThresholdExceeded: payload.alertThresholdExceeded,
    stopThreshold,
  });

  const costText = formatMoneyText(payload.costAmount, payload.currencyCode);
  const budgetText = formatMoneyText(payload.budgetAmount, payload.currencyCode);
  const pctText = payload.alertThresholdExceeded !== null
    ? `${Math.round(Number(payload.alertThresholdExceeded) * 100)}%`
    : 'N/A';
  const adminUrl = `${String(env.SITE_URL || 'https://solaris-sub.xyz').replace(/\/+$/, '')}/admin/`;

  if (!triggered) {
    const detail = `未达止损阈值（${Math.round(Number(stopThreshold) * 100)}%），当前 ${costText} / ${budgetText}（阈值 ${pctText}），仅记录并告警。`;
    await env.DB.prepare(
      `INSERT OR IGNORE INTO gcp_budget_events (
         id, message_id, budget_display_name, gcp_project_id, cost_amount, budget_amount,
         currency_code, alert_threshold_exceeded, action_taken, detail, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'warn_only', ?, ?)`,
    )
      .bind(
        randomId('gbe'),
        payload.messageId,
        payload.budgetDisplayName,
        effectiveProjectId,
        payload.costAmount,
        payload.budgetAmount,
        payload.currencyCode,
        payload.alertThresholdExceeded,
        detail,
        nowIso,
      )
      .run();

    await sendBudgetEmail({
      env,
      subject: `[Solaris Notes] GCP 预算提醒：${costText} / ${budgetText}（${pctText}）`,
      lines: [
        'GCP Cloud Billing 预算提醒（未触发自动停机）',
        '',
        `预算名称：${payload.budgetDisplayName || '未命名'}`,
        `关联项目：${effectiveProjectId || '全部 GCP 通道'}`,
        `当前账单：${costText} / ${budgetText}（阈值：${pctText}）`,
        `止损阈值：${Math.round(Number(stopThreshold) * 100)}%`,
        '',
        `管理后台：${adminUrl}`,
        `时间 (UTC)：${nowIso}`,
      ],
    });

    return {
      ok: true,
      duplicate: false,
      action: 'warn_only',
      messageId: payload.messageId,
      disabledProfileIds: [],
      billingResults: [],
    };
  }

  // Triggered: locate matching GCP profiles
  let matchingProfiles = [];
  if (effectiveProjectId) {
    const res = await env.DB.prepare(
      `SELECT * FROM ai_provider_profiles
       WHERE gcp_project_id = ?
          OR (provider_type IN ('vertex_sa', 'vertex_gateway') AND (gcp_project_id IS NULL OR gcp_project_id = ''))`,
    )
      .bind(effectiveProjectId)
      .all();
    matchingProfiles = res?.results || [];
  } else {
    const res = await env.DB.prepare(
      "SELECT * FROM ai_provider_profiles WHERE provider_type IN ('vertex_sa', 'vertex_gateway')",
    ).all();
    matchingProfiles = res?.results || [];
  }

  const stopReason = `GCP 账单预算已触发自动止损（${costText} / ${budgetText}，阈值 ${pctText}）`;
  const disabledProfileIds = [];
  const billingResults = [];
  let billingDisabledAny = false;

  for (const profile of matchingProfiles) {
    if (Number(profile.enabled) === 1 || !profile.budget_stop_reason) {
      await env.DB.prepare(
        `UPDATE ai_provider_profiles
         SET enabled = 0,
             budget_stop_reason = ?,
             last_status = 'error',
             last_error = ?,
             updated_at = ?
         WHERE id = ?`,
      )
        .bind(stopReason, stopReason, nowIso, profile.id)
        .run();
      disabledProfileIds.push(profile.id);
    }

    if (
      profile.provider_type === 'vertex_sa' &&
      Number(profile.gcp_auto_disable_billing || 0) === 1
    ) {
      const targetProj = String(profile.gcp_project_id || effectiveProjectId || '').trim();
      try {
        const saJson = await decryptSecret(profile.api_key_enc, env);
        const disableRes = await disableGcpProjectBilling({
          saJson,
          projectId: targetProj,
          fetchImpl,
        });
        billingResults.push({ profileId: profile.id, ...disableRes });
        if (disableRes.ok) {
          billingDisabledAny = true;
        }
      } catch (err) {
        billingResults.push({
          profileId: profile.id,
          ok: false,
          projectId: targetProj,
          error: sanitizeErrorMessage(err?.message || 'Failed to decrypt SA JSON'),
        });
      }
    }
  }

  const actionTaken = billingDisabledAny
    ? 'stopped_gateway_and_billing'
    : 'stopped_gateway';
  const billingSummary = billingResults.length > 0
    ? billingResults
      .map((r) => `${r.projectId || r.profileId}:${r.ok ? (r.alreadyDisabled ? 'already_off' : 'disabled') : `fail(${r.error})`}`)
      .join('; ')
    : '未启用自动停用 GCP 结算';
  const detail = `已停用 ${disabledProfileIds.length} 条 GCP 通道；Billing API：${billingSummary}`;

  await env.DB.prepare(
    `INSERT OR IGNORE INTO gcp_budget_events (
       id, message_id, budget_display_name, gcp_project_id, cost_amount, budget_amount,
       currency_code, alert_threshold_exceeded, action_taken, detail, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      randomId('gbe'),
      payload.messageId,
      payload.budgetDisplayName,
      effectiveProjectId,
      payload.costAmount,
      payload.budgetAmount,
      payload.currencyCode,
      payload.alertThresholdExceeded,
      actionTaken,
      detail.slice(0, 500),
      nowIso,
    )
    .run();

  await sendBudgetEmail({
    env,
    subject: `[Solaris Notes] ⚠️ GCP 预算已触发自动止损：${costText} / ${budgetText}`,
    lines: [
      'GCP Cloud Billing 预算自动止损已执行',
      '',
      `预算名称：${payload.budgetDisplayName || '未命名'}`,
      `关联项目：${effectiveProjectId || '全部 GCP 通道'}`,
      `当前账单：${costText} / ${budgetText}（阈值：${pctText}）`,
      `执行动作：${actionTaken}`,
      `详情：${detail}`,
      '',
      '如需彻底确保零扣费，请同步在 GCP 控制台核对项目结算状态是否已停用。',
      `管理后台：${adminUrl}`,
      `时间 (UTC)：${nowIso}`,
    ],
  });

  return {
    ok: true,
    duplicate: false,
    action: actionTaken,
    messageId: payload.messageId,
    disabledProfileIds,
    billingResults,
  };
}
