import { jsonResponse } from '../../../_lib/auth.js';
import { getEncryptionSecret, timingSafeEqualStr } from '../../../_lib/ai-crypto.js';
import {
  decryptMasterRow,
  matchDueRemindDay,
  recordSubscriptionEvent,
  sendExpiryReminderEmail,
} from '../../../_lib/team-subs.js';

function extractBearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

export async function onRequestPost({ request, env }) {
  const configuredSecret = String(env?.SUB_REMIND_SECRET || '').trim();
  if (!configuredSecret) {
    return jsonResponse({ error: 'SUB_REMIND_SECRET is not configured.' }, 503);
  }
  const provided = extractBearerToken(request);
  if (!provided || !timingSafeEqualStr(provided, configuredSecret)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }
  if (!env?.RESEND_API_KEY) {
    return jsonResponse({ error: 'RESEND_API_KEY is not configured.' }, 503);
  }

  let rows = [];
  try {
    const res = await env.DB.prepare(
      `SELECT id, domain, admin_email_enc, plan_type, status, started_at, expires_at,
              remind_days_json, card_label_enc, gemini_admin_url_enc, billing_cancel_url_enc,
              notes_enc, cancelled_at, created_by, created_at, updated_at
       FROM team_master_accounts
       WHERE status != 'cancelled'
       ORDER BY expires_at ASC`,
    ).all();
    rows = res?.results || [];
  } catch {
    return jsonResponse(
      { error: 'Team subscriptions tables are not ready. Run migration 0010 first.' },
      503,
    );
  }

  const nowMs = Date.now();
  let sent = 0;
  let skipped = 0;
  const errors = [];

  for (const row of rows) {
    let master;
    try {
      master = await decryptMasterRow(row, env, nowMs);
    } catch (err) {
      errors.push({ id: row.id, error: err instanceof Error ? err.message : 'decrypt_failed' });
      continue;
    }

    const triggerDay = matchDueRemindDay(master, nowMs);
    if (triggerDay === null) {
      skipped += 1;
      continue;
    }

    const dup = await env.DB.prepare(
      `SELECT id FROM subscription_events
       WHERE master_account_id = ?
         AND event_type = 'remind_sent'
         AND remind_for_expires_at = ?
         AND remind_day = ?
       LIMIT 1`,
    )
      .bind(master.id, master.expiresAt, triggerDay)
      .first();

    if (dup) {
      skipped += 1;
      continue;
    }

    try {
      const mailRes = await sendExpiryReminderEmail({ env, master, triggerDay });
      await recordSubscriptionEvent(env, {
        masterAccountId: master.id,
        eventType: 'remind_sent',
        remindDay: triggerDay,
        remindForExpiresAt: master.expiresAt,
        detail: `定时防扣费提醒已发送至 ${mailRes.to}（阈值 ${triggerDay} 天，到期日 ${master.expiresAt}）`,
        actorEmail: 'system:scheduler',
      });
      sent += 1;
    } catch (err) {
      errors.push({ id: master.id, error: err instanceof Error ? err.message : 'send_failed' });
    }
  }

  return jsonResponse({
    ok: errors.length === 0,
    scanned: rows.length,
    sent,
    skipped,
    errors,
  });
}
