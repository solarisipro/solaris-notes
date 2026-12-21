import { jsonResponse, randomId } from '../../../../_lib/auth.js';
import { getEncryptionSecret } from '../../../../_lib/ai-crypto.js';
import { requireSuperAdmin } from '../../../../_lib/rbac.js';
import {
  decryptMemberRow,
  encryptMemberFields,
  recordSubscriptionEvent,
  validateDateField,
  validateEmailField,
  validateMemberRole,
  validateSeatStatus,
} from '../../../../_lib/team-subs.js';

export async function onRequestPost({ request, env, params }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) return jsonResponse({ error: 'Database is not configured.' }, 503);
  if (!getEncryptionSecret(env)) return jsonResponse({ error: 'Encryption secret is not configured.' }, 503);

  const masterAccountId = String(params?.id || '').trim();
  if (!masterAccountId) return jsonResponse({ error: 'Missing account id.' }, 400);

  const master = await env.DB.prepare(
    `SELECT id, domain FROM team_master_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(masterAccountId)
    .first();
  if (!master) return jsonResponse({ error: 'Subscription account not found.' }, 404);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const emailRes = validateEmailField(body?.memberEmail, '成员邮箱');
  if (!emailRes.ok) return jsonResponse({ error: emailRes.error }, 400);

  const roleRes = validateMemberRole(body?.role, 'member');
  if (!roleRes.ok) return jsonResponse({ error: roleRes.error }, 400);

  const seatRes = validateSeatStatus(body?.seatStatus, 'assigned');
  if (!seatRes.ok) return jsonResponse({ error: seatRes.error }, 400);

  const today = new Date().toISOString().slice(0, 10);
  const assignedRes =
    body?.assignedAt !== undefined && String(body.assignedAt).trim() !== ''
      ? validateDateField(body.assignedAt, { required: false, label: '分配日期' })
      : { ok: true, value: today };
  if (!assignedRes.ok) return jsonResponse({ error: assignedRes.error }, 400);

  const notes = String(body?.notes || '').trim().slice(0, 200);
  const encrypted = await encryptMemberFields({ memberEmail: emailRes.value, notes }, env);

  const id = randomId('tmb');
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO team_member_accounts (
       id, master_account_id, member_email_enc, role, seat_status, assigned_at, notes_enc, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      masterAccountId,
      encrypted.memberEmailEnc,
      roleRes.value,
      seatRes.value,
      assignedRes.value,
      encrypted.notesEnc,
      now,
      now,
    )
    .run();

  await recordSubscriptionEvent(env, {
    masterAccountId,
    eventType: 'seat_updated',
    detail: `新增成员 ${emailRes.value}（${roleRes.value} / ${seatRes.value}）`,
    actorEmail: auth.user.email || auth.user.id || null,
  });

  const created = await env.DB.prepare(
    `SELECT id, master_account_id, member_email_enc, role, seat_status, assigned_at, notes_enc, created_at, updated_at
     FROM team_member_accounts WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first();

  return jsonResponse({ member: await decryptMemberRow(created, env) }, 201);
}
