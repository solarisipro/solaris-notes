/**
 * Core domain logic, validation guardrails, AES-256-GCM encryption wrappers,
 * RFC 5545 .ics export builder, and Resend expiry reminder sender for
 * Gemini Team / AI subscription & anti-chargeback management.
 */

import { EMAIL_REGEX, getAdminEmail, randomId } from './auth.js';
import { decryptSecret, encryptSecret } from './ai-crypto.js';

export const PLAN_TYPES = [
  'team_standard_trial',
  'team_standard',
  'team_premium',
  'workspace_payg',
  'google_ai_pro',
  'other',
];

export const PLAN_TYPE_LABELS = {
  team_standard_trial: 'Gemini Team Standard (Trial)',
  team_standard: 'Gemini Team Standard',
  team_premium: 'Gemini Team Premium',
  workspace_payg: 'Workspace PAYG',
  google_ai_pro: 'Google AI Pro',
  other: '其他订阅',
};

export const MASTER_STATUSES = ['active', 'expiring_soon', 'cancelled', 'expired'];
export const MEMBER_ROLES = ['admin', 'member'];
export const SEAT_STATUSES = ['assigned', 'revoked'];
export const DEFAULT_GEMINI_ADMIN_URL = 'https://gemini.admin.google.com';
export const DEFAULT_REMIND_DAYS = [7, 3, 1];
export const CANCEL_CHECKLIST = [
  '确认当前浏览器已登录对应的组织超管邮箱（避免取消错账号）。',
  '核对付款方式别名/尾号以及当前订阅的试用结束/扣费日期。',
  '进入 Billing > Subscriptions，点击 Cancel subscription 完成人工确认后再返回本页「标记已取消」。',
];

const PLAN_SET = new Set(PLAN_TYPES);
const ROLE_SET = new Set(MEMBER_ROLES);
const SEAT_STATUS_SET = new Set(SEAT_STATUSES);

export function validateDomain(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value.length < 2 || value.length > 120) {
    return { ok: false, error: '域名或资产标识长度需在 2–120 个字符之间。' };
  }
  if (/[\s<>"'`]/.test(value)) {
    return { ok: false, error: '域名或资产标识不能包含空格或特殊 HTML 字符。' };
  }
  return { ok: true, value };
}

export function validateEmailField(raw, label = '邮箱') {
  const value = String(raw || '').trim().toLowerCase();
  if (!value || value.length > 160 || !EMAIL_REGEX.test(value)) {
    return { ok: false, error: `请输入有效的${label}地址。` };
  }
  return { ok: true, value };
}

export function validatePlanType(raw, defaultValue = 'team_standard_trial') {
  const value = String(raw || defaultValue).trim();
  if (!PLAN_SET.has(value)) {
    return { ok: false, error: `无效的套餐类型：${value}` };
  }
  return { ok: true, value };
}

export function validateMemberRole(raw, defaultValue = 'member') {
  const value = String(raw || defaultValue).trim();
  if (!ROLE_SET.has(value)) {
    return { ok: false, error: `无效的成员角色：${value}` };
  }
  return { ok: true, value };
}

export function validateSeatStatus(raw, defaultValue = 'assigned') {
  const value = String(raw || defaultValue).trim();
  if (!SEAT_STATUS_SET.has(value)) {
    return { ok: false, error: `无效的席位状态：${value}` };
  }
  return { ok: true, value };
}

export function validateDateField(raw, { required = false, label = '日期' } = {}) {
  const str = String(raw ?? '').trim();
  if (!str) {
    if (required) {
      return { ok: false, error: `${label}不能为空，格式为 YYYY-MM-DD。` };
    }
    return { ok: true, value: null };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return { ok: false, error: `${label}格式必须为 YYYY-MM-DD。` };
  }
  const ts = Date.parse(`${str}T00:00:00Z`);
  if (!Number.isFinite(ts) || new Date(ts).toISOString().slice(0, 10) !== str) {
    return { ok: false, error: `${label}不是合法的日历日期。` };
  }
  return { ok: true, value: str };
}

export function validateRemindDays(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: [...DEFAULT_REMIND_DAYS] };
  }
  let list = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: [...DEFAULT_REMIND_DAYS] };
    if (trimmed.startsWith('[')) {
      try {
        list = JSON.parse(trimmed);
      } catch {
        return { ok: false, error: '提醒提前天数 JSON 格式无效。' };
      }
    } else {
      list = trimmed.split(/[,\s，]+/).filter(Boolean);
    }
  }
  if (!Array.isArray(list)) {
    return { ok: false, error: '提醒提前天数必须是数组或逗号分隔的整数。' };
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const n = Number(item);
    if (!Number.isInteger(n) || n < 0 || n > 90) {
      return { ok: false, error: '提醒提前天数必须是 0–90 之间的整数。' };
    }
    if (!seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  if (out.length === 0) {
    return { ok: true, value: [...DEFAULT_REMIND_DAYS] };
  }
  if (out.length > 6) {
    return { ok: false, error: '最多设置 6 档提前提醒天数。' };
  }
  out.sort((a, b) => b - a);
  return { ok: true, value: out };
}

/**
 * Reject full payment card numbers (13-19 contiguous digits after stripping separators).
 */
export function containsPossibleCardNumber(text) {
  const str = String(text || '');
  const compact = str.replace(/[\s-]/g, '');
  return /\d{13,19}/.test(compact);
}

export function validateCardLabel(raw) {
  const value = String(raw || '').trim();
  if (!value) return { ok: true, value: '' };
  if (value.length > 60) {
    return { ok: false, error: '支付方式别名/尾号不能超过 60 个字符。' };
  }
  if (containsPossibleCardNumber(value)) {
    return {
      ok: false,
      error: '安全拦截：检测到疑似完整银行卡号，请仅填写别名或后四位（例如 "Visa *1234"）。',
    };
  }
  return { ok: true, value };
}

export function validateOptionalHttpUrl(raw, defaultValue = '') {
  const str = String(raw ?? '').trim();
  const effective = str || defaultValue;
  if (!effective) return { ok: true, value: '' };
  if (/[\r\n]/.test(effective)) {
    return { ok: false, error: 'URL 不能包含换行符。' };
  }
  if (effective.length > 500) {
    return { ok: false, error: 'URL 长度不能超过 500 个字符。' };
  }
  if (!/^https?:\/\//i.test(effective)) {
    return { ok: false, error: 'URL 必须以 https:// 或 http:// 开头。' };
  }
  try {
    const parsed = new URL(effective);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'URL 仅支持 https:// 或 http:// 协议。' };
    }
    return { ok: true, value: effective };
  } catch {
    return { ok: false, error: 'URL 格式不合法。' };
  }
}

export function computeDaysLeft(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return null;
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const todayUtcMs = Date.parse(`${todayStr}T00:00:00Z`);
  const expUtcMs = Date.parse(`${expiresAt}T00:00:00Z`);
  if (!Number.isFinite(todayUtcMs) || !Number.isFinite(expUtcMs)) return null;
  return Math.round((expUtcMs - todayUtcMs) / 86_400_000);
}

export function resolveEffectiveStatus(storedStatus, daysLeft) {
  if (storedStatus === 'cancelled') return 'cancelled';
  if (typeof daysLeft === 'number' && daysLeft < 0) return 'expired';
  if (typeof daysLeft === 'number' && daysLeft <= 3) return 'expiring_soon';
  return 'active';
}

export function sortMasterAccounts(items) {
  return [...items].sort((a, b) => {
    const aCancelled = a.status === 'cancelled';
    const bCancelled = b.status === 'cancelled';
    if (aCancelled !== bCancelled) return aCancelled ? 1 : -1;
    if (aCancelled && bCancelled) {
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    }
    const aDays = typeof a.daysLeft === 'number' ? a.daysLeft : Number.MAX_SAFE_INTEGER;
    const bDays = typeof b.daysLeft === 'number' ? b.daysLeft : Number.MAX_SAFE_INTEGER;
    if (aDays !== bDays) return aDays - bDays;
    return String(a.domain || '').localeCompare(String(b.domain || ''));
  });
}

export function parseRemindDaysJson(raw) {
  if (!raw) return [...DEFAULT_REMIND_DAYS];
  try {
    const parsed = JSON.parse(raw);
    const res = validateRemindDays(parsed);
    return res.ok ? res.value : [...DEFAULT_REMIND_DAYS];
  } catch {
    return [...DEFAULT_REMIND_DAYS];
  }
}

/**
 * Determine which reminder threshold day triggers for a subscription today.
 * Returns null if cancelled or no reminder threshold matches.
 * Returns 0 as a catch-all when due today or already expired.
 */
export function matchDueRemindDay(master, nowMs = Date.now()) {
  const daysLeft =
    typeof master?.daysLeft === 'number' ? master.daysLeft : computeDaysLeft(master?.expiresAt, nowMs);
  const status = resolveEffectiveStatus(master?.status, daysLeft);
  if (status === 'cancelled' || typeof daysLeft !== 'number') return null;
  if (daysLeft <= 0) return 0;
  const days = Array.isArray(master?.remindDays) ? master.remindDays : [...DEFAULT_REMIND_DAYS];
  if (days.includes(daysLeft)) return daysLeft;
  return null;
}

export async function encryptMasterFields(
  { adminEmail, cardLabel, geminiAdminUrl, billingCancelUrl, notes },
  env,
) {
  const adminEmailEnc = await encryptSecret(adminEmail, env);
  const cardLabelEnc = cardLabel ? await encryptSecret(cardLabel, env) : null;
  const geminiAdminUrlEnc = geminiAdminUrl ? await encryptSecret(geminiAdminUrl, env) : null;
  const billingCancelUrlEnc = billingCancelUrl ? await encryptSecret(billingCancelUrl, env) : null;
  const notesEnc = notes ? await encryptSecret(notes, env) : null;
  return {
    adminEmailEnc,
    cardLabelEnc,
    geminiAdminUrlEnc,
    billingCancelUrlEnc,
    notesEnc,
  };
}

export async function decryptMasterRow(row, env, nowMs = Date.now(), memberCounts = null) {
  const adminEmail = await decryptSecret(row.admin_email_enc, env);
  const cardLabel = row.card_label_enc ? await decryptSecret(row.card_label_enc, env) : '';
  const geminiAdminUrl = row.gemini_admin_url_enc
    ? await decryptSecret(row.gemini_admin_url_enc, env)
    : DEFAULT_GEMINI_ADMIN_URL;
  const billingCancelUrl = row.billing_cancel_url_enc
    ? await decryptSecret(row.billing_cancel_url_enc, env)
    : '';
  const notes = row.notes_enc ? await decryptSecret(row.notes_enc, env) : '';
  const remindDays = parseRemindDaysJson(row.remind_days_json);
  const daysLeft = computeDaysLeft(row.expires_at, nowMs);
  const effectiveStatus = resolveEffectiveStatus(row.status, daysLeft);

  return {
    id: row.id,
    domain: row.domain,
    adminEmail,
    planType: row.plan_type || 'team_standard_trial',
    planLabel: PLAN_TYPE_LABELS[row.plan_type] || row.plan_type || '其他订阅',
    storedStatus: row.status || 'active',
    status: effectiveStatus,
    startedAt: row.started_at || null,
    expiresAt: row.expires_at,
    daysLeft,
    remindDays,
    cardLabel,
    geminiAdminUrl: geminiAdminUrl || DEFAULT_GEMINI_ADMIN_URL,
    billingCancelUrl,
    notes,
    cancelledAt: row.cancelled_at || null,
    totalMembers: memberCounts ? Number(memberCounts.total || 0) : 0,
    assignedMembers: memberCounts ? Number(memberCounts.assigned || 0) : 0,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function encryptMemberFields({ memberEmail, notes }, env) {
  const memberEmailEnc = await encryptSecret(memberEmail, env);
  const notesEnc = notes ? await encryptSecret(notes, env) : null;
  return { memberEmailEnc, notesEnc };
}

export async function decryptMemberRow(row, env) {
  const memberEmail = await decryptSecret(row.member_email_enc, env);
  const notes = row.notes_enc ? await decryptSecret(row.notes_enc, env) : '';
  return {
    id: row.id,
    masterAccountId: row.master_account_id,
    memberEmail,
    role: row.role || 'member',
    seatStatus: row.seat_status || 'assigned',
    assignedAt: row.assigned_at || null,
    notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function recordSubscriptionEvent(
  env,
  {
    masterAccountId,
    eventType,
    detail = '',
    actorEmail = null,
    remindDay = null,
    remindForExpiresAt = null,
  },
) {
  const id = randomId('subev');
  const createdAt = new Date().toISOString();
  const detailText = String(detail || '').trim().slice(0, 400);
  const detailEnc = detailText ? await encryptSecret(detailText, env) : null;

  await env.DB.prepare(
    `INSERT INTO subscription_events (
       id, master_account_id, event_type, remind_day, remind_for_expires_at,
       detail_enc, actor_email, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      masterAccountId,
      eventType,
      remindDay === null || remindDay === undefined ? null : Number(remindDay),
      remindForExpiresAt || null,
      detailEnc,
      actorEmail ? String(actorEmail).trim().toLowerCase() : null,
      createdAt,
    )
    .run();

  return { id, createdAt };
}

export async function decryptEventRow(row, env) {
  let detail = '';
  if (row.detail_enc) {
    try {
      detail = await decryptSecret(row.detail_enc, env);
    } catch {
      detail = '';
    }
  }
  return {
    id: row.id,
    masterAccountId: row.master_account_id,
    eventType: row.event_type,
    remindDay: row.remind_day === null || row.remind_day === undefined ? null : Number(row.remind_day),
    remindForExpiresAt: row.remind_for_expires_at || null,
    detail,
    actorEmail: row.actor_email || null,
    createdAt: row.created_at,
  };
}

function escapeIcsText(val) {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcsDateCompact(dateStr) {
  return String(dateStr || '').replace(/-/g, '');
}

function formatIcsStamp(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function addDaysToDateStr(dateStr, days) {
  const ts = Date.parse(`${dateStr}T00:00:00Z`) + days * 86_400_000;
  return new Date(ts).toISOString().slice(0, 10);
}

export function buildSafeIcsFilename(domain) {
  const slug = String(domain || 'subscription')
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `sub-reminder-${slug || 'item'}.ics`;
}

export function buildSubscriptionIcs(master, nowMs = Date.now()) {
  const dtStart = formatIcsDateCompact(master.expiresAt);
  const dtEnd = formatIcsDateCompact(addDaysToDateStr(master.expiresAt, 1));
  const dtStamp = formatIcsStamp(nowMs);
  const uid = `${master.id}-${dtStart}@solaris-notes.local`;
  const summary = `[防扣费提醒] ${master.domain} · ${master.planLabel || master.planType} 到期`;
  const descLines = [
    `域名/资产: ${master.domain}`,
    `超管邮箱: ${master.adminEmail}`,
    `套餐类型: ${master.planLabel || master.planType}`,
    `到期/扣费日: ${master.expiresAt}`,
    master.cardLabel ? `支付方式备注: ${master.cardLabel}` : null,
    `Gemini 后台: ${master.geminiAdminUrl || DEFAULT_GEMINI_ADMIN_URL}`,
    master.billingCancelUrl ? `取消订阅直达: ${master.billingCancelUrl}` : null,
    master.notes ? `备注: ${master.notes}` : null,
    '',
    '核对步骤:',
    ...CANCEL_CHECKLIST.map((line, i) => `${i + 1}. ${line}`),
  ].filter((v) => v !== null);

  const remindDays = Array.isArray(master.remindDays) && master.remindDays.length > 0
    ? master.remindDays
    : [...DEFAULT_REMIND_DAYS];

  const alarms = remindDays.map((day) => {
    const trigger = day === 0 ? '-PT0M' : `-P${day}D`;
    return [
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(summary)}（提前 ${day} 天）`,
      `TRIGGER:${trigger}`,
      'END:VALARM',
    ].join('\r\n');
  });

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Solaris Notes//Team Subscription Guard//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
    master.billingCancelUrl ? `URL:${master.billingCancelUrl}` : null,
    ...alarms,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].filter((v) => v !== null);

  return lines.join('\r\n');
}

export async function sendExpiryReminderEmail({
  env,
  master,
  triggerDay,
  isTest = false,
  fetchImpl = fetch,
}) {
  if (!env?.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is not configured.');
  }
  const to = getAdminEmail(env);
  const fromAddr = env.RESEND_FROM || 'Solaris Notes <noreply@solaris-sub.xyz>';
  const urgent = typeof triggerDay === 'number' ? triggerDay <= 3 : (master.daysLeft ?? 99) <= 3;
  const tag = isTest ? '[测试提醒]' : urgent ? '[紧急防扣费]' : '[订阅到期提醒]';
  const dayText = isTest
    ? `当前剩余 ${master.daysLeft ?? '?'} 天`
    : triggerDay === 0
      ? '已到期/今日到期'
      : `距到期仅剩 ${triggerDay} 天`;

  const subject = `${tag} ${master.domain} (${dayText})`;
  const textLines = [
    `订阅防扣费提醒 — ${master.domain}`,
    '',
    `套餐类型：${master.planLabel || master.planType}`,
    `超管邮箱：${master.adminEmail}`,
    `到期/首次扣费日期：${master.expiresAt}（${dayText}）`,
    master.cardLabel ? `支付方式备注：${master.cardLabel}` : null,
    `Gemini 管理后台：${master.geminiAdminUrl || DEFAULT_GEMINI_ADMIN_URL}`,
    master.billingCancelUrl ? `取消订阅直达页：${master.billingCancelUrl}` : '取消订阅直达页：（未配置，请登录 admin.google.com > Billing > Subscriptions）',
    master.notes ? `备注：${master.notes}` : null,
    '',
    '取消前人工核对步骤：',
    ...CANCEL_CHECKLIST.map((line, i) => `${i + 1}. ${line}`),
  ].filter((v) => v !== null);

  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddr,
      to: [to],
      subject,
      text: textLines.join('\n'),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Resend HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  return { to, subject };
}
