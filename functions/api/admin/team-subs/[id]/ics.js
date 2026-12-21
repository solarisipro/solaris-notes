import { jsonResponse } from '../../../../_lib/auth.js';
import { getEncryptionSecret } from '../../../../_lib/ai-crypto.js';
import { requireConsoleAuth } from '../../../../_lib/rbac.js';
import {
  buildSafeIcsFilename,
  buildSubscriptionIcs,
  decryptMasterRow,
  recordSubscriptionEvent,
} from '../../../../_lib/team-subs.js';

export async function onRequestGet({ request, env, params }) {
  const auth = await requireConsoleAuth(request, env, 'team_subs');
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);
  if (!getEncryptionSecret(env)) return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);

  const id = String(params?.id || '').trim();
  if (!id) return jsonResponse({ error: 'Missing account id.' }, 400);

  const row = await env.DB.prepare(
    `SELECT id, domain, admin_email_enc, plan_type, status, started_at, expires_at,
            remind_days_json, card_label_enc, gemini_admin_url_enc, billing_cancel_url_enc,
            notes_enc, cancelled_at, created_by, created_at, updated_at
     FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();
  if (!row) return jsonResponse({ error: 'Subscription account not found.' }, 404);

  const master = await decryptMasterRow(row, env);
  const icsContent = buildSubscriptionIcs(master);
  const filename = buildSafeIcsFilename(master.domain);

  await recordSubscriptionEvent(env, {
    masterAccountId: id,
    eventType: 'ics_exported',
    detail: `导出日历提醒文件 ${filename}`,
    actorEmail: auth.user.email || auth.user.id || null,
  });

  return new Response(icsContent, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
