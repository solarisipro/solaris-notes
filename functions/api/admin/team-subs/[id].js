import { jsonResponse } from '../../../_lib/auth.js';
import { getEncryptionSecret } from '../../../_lib/ai-crypto.js';
import { requireConsoleAuth, requireSuperAdmin } from '../../../_lib/rbac.js';
import {
  DEFAULT_GEMINI_ADMIN_URL,
  decryptEventRow,
  decryptMasterRow,
  decryptMemberRow,
  encryptMasterFields,
  recordSubscriptionEvent,
  validateCardLabel,
  validateDateField,
  validateDomain,
  validateEmailField,
  validateOptionalHttpUrl,
  validatePlanType,
  validateRemindDays,
} from '../../../_lib/team-subs.js';

const MASTER_COLUMNS = `id, domain, admin_email_enc, plan_type, status, started_at, expires_at,
  remind_days_json, card_label_enc, gemini_admin_url_enc, billing_cancel_url_enc,
  notes_enc, cancelled_at, created_by, created_at, updated_at`;

export async function onRequestGet({ request, env, params }) {
  const auth = await requireConsoleAuth(request, env, 'team_subs');
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);
  if (!getEncryptionSecret(env)) return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);

  const id = String(params?.id || '').trim();
  if (!id) return jsonResponse({ error: 'Missing account id.' }, 400);

  const row = await env.DB.prepare(
    `SELECT ${MASTER_COLUMNS} FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();
  if (!row) return jsonResponse({ error: 'Subscription account not found.' }, 404);

  const memRes = await env.DB.prepare(
    `SELECT id, master_account_id, member_email_enc, role, seat_status, assigned_at, notes_enc, created_at, updated_at
     FROM team_member_accounts
     WHERE master_account_id = ?
     ORDER BY updated_at DESC`,
  )
    .bind(id)
    .all();
  const memberRows = memRes?.results || [];
  const members = [];
  for (const m of memberRows) {
    try {
      members.push(await decryptMemberRow(m, env));
    } catch {
      // Skip unreadable row
    }
  }

  const evRes = await env.DB.prepare(
    `SELECT id, master_account_id, event_type, remind_day, remind_for_expires_at, detail_enc, actor_email, created_at
     FROM subscription_events
     WHERE master_account_id = ?
     ORDER BY created_at DESC
     LIMIT 20`,
  )
    .bind(id)
    .all();
  const events = [];
  for (const ev of evRes?.results || []) {
    events.push(await decryptEventRow(ev, env));
  }

  const counts = {
    total: members.length,
    assigned: members.filter((m) => m.seatStatus === 'assigned').length,
  };

  return jsonResponse({
    canManage: Boolean(auth.user.isSuperAdmin),
    account: await decryptMasterRow(row, env, Date.now(), counts),
    members,
    events,
  });
}

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);
  if (!getEncryptionSecret(env)) return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);

  const id = String(params?.id || '').trim();
  if (!id) return jsonResponse({ error: 'Missing account id.' }, 400);

  const existing = await env.DB.prepare(
    `SELECT ${MASTER_COLUMNS} FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();
  if (!existing) return jsonResponse({ error: 'Subscription account not found.' }, 404);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const current = await decryptMasterRow(existing, env);

  const domainRes =
    body?.domain !== undefined ? validateDomain(body.domain) : { ok: true, value: current.domain };
  if (!domainRes.ok) return jsonResponse({ error: domainRes.error }, 400);

  const emailRes =
    body?.adminEmail !== undefined
      ? validateEmailField(body.adminEmail, '超管邮箱')
      : { ok: true, value: current.adminEmail };
  if (!emailRes.ok) return jsonResponse({ error: emailRes.error }, 400);

  const planRes =
    body?.planType !== undefined
      ? validatePlanType(body.planType)
      : { ok: true, value: current.planType };
  if (!planRes.ok) return jsonResponse({ error: planRes.error }, 400);

  const startedRes =
    body?.startedAt !== undefined
      ? validateDateField(body.startedAt, { required: false, label: '开通日期' })
      : { ok: true, value: current.startedAt };
  if (!startedRes.ok) return jsonResponse({ error: startedRes.error }, 400);

  const expiresRes =
    body?.expiresAt !== undefined
      ? validateDateField(body.expiresAt, { required: true, label: '到期/扣费日期' })
      : { ok: true, value: current.expiresAt };
  if (!expiresRes.ok) return jsonResponse({ error: expiresRes.error }, 400);

  const remindRes =
    body?.remindDays !== undefined
      ? validateRemindDays(body.remindDays)
      : { ok: true, value: current.remindDays };
  if (!remindRes.ok) return jsonResponse({ error: remindRes.error }, 400);

  const cardRes =
    body?.cardLabel !== undefined
      ? validateCardLabel(body.cardLabel)
      : { ok: true, value: current.cardLabel };
  if (!cardRes.ok) return jsonResponse({ error: cardRes.error }, 400);

  const geminiUrlRes =
    body?.geminiAdminUrl !== undefined
      ? validateOptionalHttpUrl(body.geminiAdminUrl, DEFAULT_GEMINI_ADMIN_URL)
      : { ok: true, value: current.geminiAdminUrl };
  if (!geminiUrlRes.ok) return jsonResponse({ error: `Gemini 后台 URL：${geminiUrlRes.error}` }, 400);

  const cancelUrlRes =
    body?.billingCancelUrl !== undefined
      ? validateOptionalHttpUrl(body.billingCancelUrl, '')
      : { ok: true, value: current.billingCancelUrl };
  if (!cancelUrlRes.ok) return jsonResponse({ error: `取消订阅页 URL：${cancelUrlRes.error}` }, 400);

  const notes =
    body?.notes !== undefined ? String(body.notes || '').trim().slice(0, 400) : current.notes;

  let nextStoredStatus = existing.status || 'active';
  let nextCancelledAt = existing.cancelled_at || null;
  const now = new Date().toISOString();
  let statusChangedToCancelled = false;

  if (body?.status === 'cancelled') {
    if (nextStoredStatus !== 'cancelled') {
      statusChangedToCancelled = true;
      nextCancelledAt = now;
    }
    nextStoredStatus = 'cancelled';
  } else if (body?.status === 'active') {
    nextStoredStatus = 'active';
    nextCancelledAt = null;
  }

  const encrypted = await encryptMasterFields(
    {
      adminEmail: emailRes.value,
      cardLabel: cardRes.value,
      geminiAdminUrl: geminiUrlRes.value,
      billingCancelUrl: cancelUrlRes.value,
      notes,
    },
    env,
  );

  await env.DB.prepare(
    `UPDATE team_master_accounts
     SET domain = ?, admin_email_enc = ?, plan_type = ?, status = ?, started_at = ?, expires_at = ?,
         remind_days_json = ?, card_label_enc = ?, gemini_admin_url_enc = ?, billing_cancel_url_enc = ?,
         notes_enc = ?, cancelled_at = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      domainRes.value,
      encrypted.adminEmailEnc,
      planRes.value,
      nextStoredStatus,
      startedRes.value,
      expiresRes.value,
      JSON.stringify(remindRes.value),
      encrypted.cardLabelEnc,
      encrypted.geminiAdminUrlEnc,
      encrypted.billingCancelUrlEnc,
      encrypted.notesEnc,
      nextCancelledAt,
      now,
      id,
    )
    .run();

  await recordSubscriptionEvent(env, {
    masterAccountId: id,
    eventType: statusChangedToCancelled ? 'marked_cancelled' : 'updated',
    detail: statusChangedToCancelled
      ? `编辑并标记 ${domainRes.value} 为已取消`
      : `更新主账户配置（到期日 ${expiresRes.value}）`,
    actorEmail: auth.user.email,
  });

  const updated = await env.DB.prepare(
    `SELECT ${MASTER_COLUMNS} FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse({ account: await decryptMasterRow(updated, env) });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);

  const id = String(params?.id || '').trim();
  if (!id) return jsonResponse({ error: 'Missing account id.' }, 400);

  const existing = await env.DB.prepare(
    `SELECT id FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();
  if (!existing) return jsonResponse({ error: 'Subscription account not found.' }, 404);

  await env.DB.prepare(`DELETE FROM team_member_accounts WHERE master_account_id = ?`).bind(id).run();
  await env.DB.prepare(`DELETE FROM subscription_events WHERE master_account_id = ?`).bind(id).run();
  await env.DB.prepare(`DELETE FROM team_master_accounts WHERE id = ?`).bind(id).run();

  return jsonResponse({ ok: true, id });
}
