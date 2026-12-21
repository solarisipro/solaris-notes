import { jsonResponse } from '../../../../_lib/auth.js';
import { getEncryptionSecret } from '../../../../_lib/ai-crypto.js';
import { requireConsoleAuth, requireSuperAdmin } from '../../../../_lib/rbac.js';
import {
  CANCEL_CHECKLIST,
  decryptMasterRow,
  recordSubscriptionEvent,
  sendExpiryReminderEmail,
} from '../../../../_lib/team-subs.js';

const MASTER_COLUMNS = `id, domain, admin_email_enc, plan_type, status, started_at, expires_at,
  remind_days_json, card_label_enc, gemini_admin_url_enc, billing_cancel_url_enc,
  notes_enc, cancelled_at, created_by, created_at, updated_at`;

export async function onRequestPost({ request, env, params }) {
  const auth = await requireConsoleAuth(request, env, 'team_subs');
  if (auth.errorResponse) return auth.errorResponse;

  const id = String(params?.id || '').trim();
  if (!id) return jsonResponse({ error: 'Missing account id.' }, 400);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const action = String(body?.action || '').trim();
  if (!action) return jsonResponse({ error: 'action is required.' }, 400);

  if (action !== 'open_cancel_link') {
    const superAuth = await requireSuperAdmin(request, env);
    if (superAuth.errorResponse) return superAuth.errorResponse;
  }

  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);
  if (!getEncryptionSecret(env)) return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);

  const row = await env.DB.prepare(
    `SELECT ${MASTER_COLUMNS} FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();
  if (!row) return jsonResponse({ error: 'Subscription account not found.' }, 404);

  const master = await decryptMasterRow(row, env);
  const actorEmail = auth.user.email || auth.user.id || null;

  if (action === 'open_cancel_link') {
    await recordSubscriptionEvent(env, {
      masterAccountId: id,
      eventType: 'cancel_link_opened',
      detail: master.billingCancelUrl
        ? `确认核对清单后打开取消订阅页（${master.domain}）`
        : `未配置直达取消 URL，引导前往 admin.google.com 手动取消`,
      actorEmail,
    });
    return jsonResponse({
      ok: true,
      billingCancelUrl: master.billingCancelUrl || 'https://admin.google.com',
      geminiAdminUrl: master.geminiAdminUrl,
      checklist: CANCEL_CHECKLIST,
    });
  }

  if (action === 'mark_cancelled') {
    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE team_master_accounts SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(now, now, id)
      .run();

    await recordSubscriptionEvent(env, {
      masterAccountId: id,
      eventType: 'marked_cancelled',
      detail: `人工确认已取消订阅，归档并停止后续防扣费提醒`,
      actorEmail,
    });

    const updated = await env.DB.prepare(
      `SELECT ${MASTER_COLUMNS} FROM team_master_accounts WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first();
    return jsonResponse({ ok: true, account: await decryptMasterRow(updated, env) });
  }

  if (action === 'reactivate') {
    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE team_master_accounts SET status = 'active', cancelled_at = NULL, updated_at = ? WHERE id = ?`,
    )
      .bind(now, id)
      .run();

    await recordSubscriptionEvent(env, {
      masterAccountId: id,
      eventType: 'reactivated',
      detail: `重新激活监控与到期提醒`,
      actorEmail,
    });

    const updated = await env.DB.prepare(
      `SELECT ${MASTER_COLUMNS} FROM team_master_accounts WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first();
    return jsonResponse({ ok: true, account: await decryptMasterRow(updated, env) });
  }

  if (action === 'send_test_remind') {
    if (!env?.RESEND_API_KEY) {
      return jsonResponse({ error: 'RESEND_API_KEY is not configured yet.' }, 503);
    }
    try {
      const sent = await sendExpiryReminderEmail({
        env,
        master,
        triggerDay: null,
        isTest: true,
      });
      await recordSubscriptionEvent(env, {
        masterAccountId: id,
        eventType: 'remind_sent',
        remindDay: null,
        remindForExpiresAt: null,
        detail: `手动发送测试提醒至 ${sent.to}`,
        actorEmail,
      });
      return jsonResponse({ ok: true, to: sent.to, subject: sent.subject });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to send reminder email.' },
        502,
      );
    }
  }

  return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
}
