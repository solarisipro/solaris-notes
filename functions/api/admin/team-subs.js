import { jsonResponse, randomId } from '../../_lib/auth.js';
import { getEncryptionSecret } from '../../_lib/ai-crypto.js';
import { requireConsoleAuth, requireSuperAdmin } from '../../_lib/rbac.js';
import {
  DEFAULT_GEMINI_ADMIN_URL,
  decryptMasterRow,
  encryptMasterFields,
  recordSubscriptionEvent,
  sortMasterAccounts,
  validateCardLabel,
  validateDateField,
  validateDomain,
  validateEmailField,
  validateOptionalHttpUrl,
  validatePlanType,
  validateRemindDays,
} from '../../_lib/team-subs.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireConsoleAuth(request, env, 'team_subs');
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  let rows = [];
  let memberRows = [];
  try {
    const res = await env.DB.prepare(
      `SELECT id, domain, admin_email_enc, plan_type, status, started_at, expires_at,
              remind_days_json, card_label_enc, gemini_admin_url_enc, billing_cancel_url_enc,
              notes_enc, cancelled_at, created_by, created_at, updated_at
       FROM team_master_accounts
       ORDER BY expires_at ASC, updated_at DESC`,
    ).all();
    rows = res?.results || [];

    const memRes = await env.DB.prepare(
      `SELECT master_account_id, seat_status FROM team_member_accounts`,
    ).all();
    memberRows = memRes?.results || [];
  } catch {
    return jsonResponse(
      { error: 'Team subscriptions tables are not ready. Run migration 0010 first.' },
      503,
    );
  }

  const countsMap = new Map();
  for (const m of memberRows) {
    const cur = countsMap.get(m.master_account_id) || { total: 0, assigned: 0 };
    cur.total += 1;
    if (m.seat_status === 'assigned') cur.assigned += 1;
    countsMap.set(m.master_account_id, cur);
  }

  const nowMs = Date.now();
  const decrypted = [];
  for (const row of rows) {
    try {
      decrypted.push(
        await decryptMasterRow(row, env, nowMs, countsMap.get(row.id) || { total: 0, assigned: 0 }),
      );
    } catch {
      // Skip unreadable row without failing the whole board
    }
  }

  const accounts = sortMasterAccounts(decrypted);
  const activeAccounts = accounts.filter((a) => a.status !== 'cancelled');
  const summary = {
    total: accounts.length,
    active: activeAccounts.length,
    urgent3d: activeAccounts.filter((a) => typeof a.daysLeft === 'number' && a.daysLeft <= 3).length,
    warning7d: activeAccounts.filter(
      (a) => typeof a.daysLeft === 'number' && a.daysLeft > 3 && a.daysLeft <= 7,
    ).length,
    cancelled: accounts.filter((a) => a.status === 'cancelled').length,
    assignedSeats: activeAccounts.reduce((acc, a) => acc + Number(a.assignedMembers || 0), 0),
  };

  return jsonResponse({
    canManage: Boolean(auth.user.isSuperAdmin),
    summary,
    accounts,
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }
  if (!getEncryptionSecret(env)) {
    return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const domainRes = validateDomain(body?.domain);
  if (!domainRes.ok) return jsonResponse({ error: domainRes.error }, 400);

  const emailRes = validateEmailField(body?.adminEmail, '超管邮箱');
  if (!emailRes.ok) return jsonResponse({ error: emailRes.error }, 400);

  const planRes = validatePlanType(body?.planType, 'team_standard_trial');
  if (!planRes.ok) return jsonResponse({ error: planRes.error }, 400);

  const startedRes = validateDateField(body?.startedAt, { required: false, label: '开通日期' });
  if (!startedRes.ok) return jsonResponse({ error: startedRes.error }, 400);

  const expiresRes = validateDateField(body?.expiresAt, { required: true, label: '到期/扣费日期' });
  if (!expiresRes.ok) return jsonResponse({ error: expiresRes.error }, 400);

  const remindRes = validateRemindDays(body?.remindDays);
  if (!remindRes.ok) return jsonResponse({ error: remindRes.error }, 400);

  const cardRes = validateCardLabel(body?.cardLabel);
  if (!cardRes.ok) return jsonResponse({ error: cardRes.error }, 400);

  const geminiUrlRes = validateOptionalHttpUrl(body?.geminiAdminUrl, DEFAULT_GEMINI_ADMIN_URL);
  if (!geminiUrlRes.ok) return jsonResponse({ error: `Gemini 后台 URL：${geminiUrlRes.error}` }, 400);

  const cancelUrlRes = validateOptionalHttpUrl(body?.billingCancelUrl, '');
  if (!cancelUrlRes.ok) return jsonResponse({ error: `取消订阅页 URL：${cancelUrlRes.error}` }, 400);

  const notes = String(body?.notes || '').trim().slice(0, 400);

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

  const id = randomId('tma');
  const now = new Date().toISOString();
  const createdBy = String(auth.user.email || auth.user.id || '').trim().toLowerCase() || null;

  try {
    await env.DB.prepare(
      `INSERT INTO team_master_accounts (
         id, domain, admin_email_enc, plan_type, status, started_at, expires_at,
         remind_days_json, card_label_enc, gemini_admin_url_enc, billing_cancel_url_enc,
         notes_enc, cancelled_at, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    )
      .bind(
        id,
        domainRes.value,
        encrypted.adminEmailEnc,
        planRes.value,
        startedRes.value,
        expiresRes.value,
        JSON.stringify(remindRes.value),
        encrypted.cardLabelEnc,
        encrypted.geminiAdminUrlEnc,
        encrypted.billingCancelUrlEnc,
        encrypted.notesEnc,
        createdBy,
        now,
        now,
      )
      .run();

    await recordSubscriptionEvent(env, {
      masterAccountId: id,
      eventType: 'created',
      detail: `登记主账户 ${domainRes.value}（${planRes.value}，到期日 ${expiresRes.value}）`,
      actorEmail: createdBy,
    });
  } catch {
    return jsonResponse(
      { error: 'Failed to create subscription record. Ensure migration 0010 has been applied.' },
      503,
    );
  }

  const created = await env.DB.prepare(
    `SELECT id, domain, admin_email_enc, plan_type, status, started_at, expires_at,
            remind_days_json, card_label_enc, gemini_admin_url_enc, billing_cancel_url_enc,
            notes_enc, cancelled_at, created_by, created_at, updated_at
     FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse({ account: await decryptMasterRow(created, env) }, 201);
}
