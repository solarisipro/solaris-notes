import { jsonResponse } from '../../../../../_lib/auth.js';
import { getEncryptionSecret } from '../../../../../_lib/ai-crypto.js';
import { requireSuperAdmin } from '../../../../../_lib/rbac.js';
import {
  decryptMemberRow,
  encryptMemberFields,
  recordSubscriptionEvent,
  validateDateField,
  validateEmailField,
  validateMemberRole,
  validateSeatStatus,
} from '../../../../../_lib/team-subs.js';

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);
  if (!getEncryptionSecret(env)) return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);

  const masterAccountId = String(params?.id || '').trim();
  const memberId = String(params?.memberId || '').trim();
  if (!masterAccountId || !memberId) return jsonResponse({ error: 'Missing id.' }, 400);

  const existing = await env.DB.prepare(
    `SELECT id, master_account_id, member_email_enc, role, seat_status, assigned_at, notes_enc, created_at, updated_at
     FROM team_member_accounts
     WHERE id = ? AND master_account_id = ? LIMIT 1`,
  )
    .bind(memberId, masterAccountId)
    .first();
  if (!existing) return jsonResponse({ error: 'Member account not found.' }, 404);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const current = await decryptMemberRow(existing, env);

  const emailRes =
    body?.memberEmail !== undefined
      ? validateEmailField(body.memberEmail, '成员邮箱')
      : { ok: true, value: current.memberEmail };
  if (!emailRes.ok) return jsonResponse({ error: emailRes.error }, 400);

  const roleRes =
    body?.role !== undefined
      ? validateMemberRole(body.role)
      : { ok: true, value: current.role };
  if (!roleRes.ok) return jsonResponse({ error: roleRes.error }, 400);

  const seatRes =
    body?.seatStatus !== undefined
      ? validateSeatStatus(body.seatStatus)
      : { ok: true, value: current.seatStatus };
  if (!seatRes.ok) return jsonResponse({ error: seatRes.error }, 400);

  const assignedRes =
    body?.assignedAt !== undefined
      ? validateDateField(body.assignedAt, { required: false, label: '分配日期' })
      : { ok: true, value: current.assignedAt };
  if (!assignedRes.ok) return jsonResponse({ error: assignedRes.error }, 400);

  const notes =
    body?.notes !== undefined ? String(body.notes || '').trim().slice(0, 200) : current.notes;

  const encrypted = await encryptMemberFields({ memberEmail: emailRes.value, notes }, env);
  const now = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE team_member_accounts
     SET member_email_enc = ?, role = ?, seat_status = ?, assigned_at = ?, notes_enc = ?, updated_at = ?
     WHERE id = ? AND master_account_id = ?`,
  )
    .bind(
      encrypted.memberEmailEnc,
      roleRes.value,
      seatRes.value,
      assignedRes.value,
      encrypted.notesEnc,
      now,
      memberId,
      masterAccountId,
    )
    .run();

  await recordSubscriptionEvent(env, {
    masterAccountId,
    eventType: 'seat_updated',
    detail: `更新成员 ${emailRes.value}（${roleRes.value} / ${seatRes.value}）`,
    actorEmail: auth.user.email || auth.user.id || null,
  });

  const updated = await env.DB.prepare(
    `SELECT id, master_account_id, member_email_enc, role, seat_status, assigned_at, notes_enc, created_at, updated_at
     FROM team_member_accounts WHERE id = ? AND master_account_id = ? LIMIT 1`,
  )
    .bind(memberId, masterAccountId)
    .first();

  return jsonResponse({ member: await decryptMemberRow(updated, env) });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);

  const masterAccountId = String(params?.id || '').trim();
  const memberId = String(params?.memberId || '').trim();
  if (!masterAccountId || !memberId) return jsonResponse({ error: 'Missing id.' }, 400);

  const existing = await env.DB.prepare(
    `SELECT id, master_account_id, member_email_enc, role, seat_status, assigned_at, notes_enc, created_at, updated_at
     FROM team_member_accounts
     WHERE id = ? AND master_account_id = ? LIMIT 1`,
  )
    .bind(memberId, masterAccountId)
    .first();
  if (!existing) return jsonResponse({ error: 'Member account not found.' }, 404);

  let label = memberId;
  try {
    if (getEncryptionSecret(env)) {
      const dec = await decryptMemberRow(existing, env);
      label = dec.memberEmail || memberId;
    }
  } catch {
    label = memberId;
  }

  await env.DB.prepare(
    `DELETE FROM team_member_accounts WHERE id = ? AND master_account_id = ?`,
  )
    .bind(memberId, masterAccountId)
    .run();

  await recordSubscriptionEvent(env, {
    masterAccountId,
    eventType: 'seat_updated',
    detail: `移除成员 ${label}`,
    actorEmail: auth.user.email || auth.user.id || null,
  });

  return jsonResponse({ ok: true, id: memberId });
}
