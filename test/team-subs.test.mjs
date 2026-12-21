import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SESSION_COOKIE_NAME,
  SESSION_TOKEN_VERSION,
  signToken,
} from '../functions/_lib/auth.js';
import {
  buildSafeIcsFilename,
  buildSubscriptionIcs,
  containsPossibleCardNumber,
  matchDueRemindDay,
  resolveEffectiveStatus,
  sortMasterAccounts,
  validateCardLabel,
  validateOptionalHttpUrl,
  validateRemindDays,
} from '../functions/_lib/team-subs.js';
import {
  onRequestGet as listTeamSubs,
  onRequestPost as createTeamSub,
} from '../functions/api/admin/team-subs.js';
import {
  onRequestDelete as deleteTeamSub,
  onRequestGet as getTeamSubDetail,
  onRequestPatch as patchTeamSub,
} from '../functions/api/admin/team-subs/[id].js';
import { onRequestPost as teamSubAction } from '../functions/api/admin/team-subs/[id]/action.js';
import { onRequestGet as teamSubIcs } from '../functions/api/admin/team-subs/[id]/ics.js';
import { onRequestPost as addTeamMember } from '../functions/api/admin/team-subs/[id]/members.js';
import {
  onRequestDelete as deleteTeamMember,
  onRequestPatch as patchTeamMember,
} from '../functions/api/admin/team-subs/[id]/members/[memberId].js';
import { onRequestPost as remindDuePost } from '../functions/api/internal/team-subs/remind-due.js';
import schedulerWorker, { SUB_REMIND_CRON } from '../workers/scheduler/src/index.js';

function createMockDb({ users = [], adminMembers = [] } = {}) {
  const userMap = new Map(users.map((u) => [u.id, { ...u }]));
  const memberAclMap = new Map(
    adminMembers.map((m) => [String(m.email).toLowerCase(), { ...m }]),
  );
  const masters = new Map();
  const teamMembers = new Map();
  const events = [];

  function prepare(sql) {
    const q = sql.replace(/\s+/g, ' ').trim();
    return {
      _args: [],
      bind(...args) {
        this._args = args;
        return this;
      },
      async first() {
        const a = this._args;
        if (q.startsWith('SELECT id, email, name, avatar_url FROM users WHERE id = ?')) {
          return userMap.get(a[0]) || null;
        }
        if (q.includes('FROM admin_members WHERE email = ?')) {
          const row = memberAclMap.get(String(a[0]).toLowerCase());
          return row ? { ...row } : null;
        }
        if (q.includes('FROM team_master_accounts WHERE id = ?')) {
          const row = masters.get(a[0]);
          return row ? { ...row } : null;
        }
        if (q.includes('FROM team_member_accounts WHERE id = ? AND master_account_id = ?')) {
          const row = teamMembers.get(a[0]);
          if (!row || row.master_account_id !== a[1]) return null;
          return { ...row };
        }
        if (q.includes('FROM team_member_accounts WHERE id = ?')) {
          const row = teamMembers.get(a[0]);
          return row ? { ...row } : null;
        }
        if (q.includes('FROM subscription_events WHERE master_account_id = ? AND event_type = \'remind_sent\'')) {
          const hit = events.find(
            (ev) =>
              ev.master_account_id === a[0] &&
              ev.event_type === 'remind_sent' &&
              ev.remind_for_expires_at === a[1] &&
              Number(ev.remind_day) === Number(a[2]),
          );
          return hit ? { id: hit.id } : null;
        }
        return null;
      },
      async all() {
        const a = this._args;
        if (q.includes('FROM team_master_accounts') && q.includes("status != 'cancelled'")) {
          return {
            results: Array.from(masters.values())
              .filter((r) => r.status !== 'cancelled')
              .sort((x, y) => String(x.expires_at).localeCompare(String(y.expires_at)))
              .map((r) => ({ ...r })),
          };
        }
        if (q.includes('FROM team_master_accounts')) {
          return {
            results: Array.from(masters.values())
              .sort((x, y) => String(x.expires_at).localeCompare(String(y.expires_at)))
              .map((r) => ({ ...r })),
          };
        }
        if (q.includes('FROM team_member_accounts WHERE master_account_id = ?')) {
          return {
            results: Array.from(teamMembers.values())
              .filter((m) => m.master_account_id === a[0])
              .sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at)))
              .map((r) => ({ ...r })),
          };
        }
        if (q.includes('FROM team_member_accounts')) {
          return {
            results: Array.from(teamMembers.values()).map((r) => ({
              master_account_id: r.master_account_id,
              seat_status: r.seat_status,
            })),
          };
        }
        if (q.includes('FROM subscription_events WHERE master_account_id = ?')) {
          return {
            results: events
              .filter((ev) => ev.master_account_id === a[0])
              .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))
              .slice(0, 20)
              .map((r) => ({ ...r })),
          };
        }
        return { results: [] };
      },
      async run() {
        const a = this._args;
        if (q.startsWith('INSERT INTO team_master_accounts')) {
          masters.set(a[0], {
            id: a[0],
            domain: a[1],
            admin_email_enc: a[2],
            plan_type: a[3],
            status: 'active',
            started_at: a[4],
            expires_at: a[5],
            remind_days_json: a[6],
            card_label_enc: a[7],
            gemini_admin_url_enc: a[8],
            billing_cancel_url_enc: a[9],
            notes_enc: a[10],
            cancelled_at: null,
            created_by: a[11],
            created_at: a[12],
            updated_at: a[13],
          });
          return { success: true };
        }
        if (q.startsWith('UPDATE team_master_accounts SET domain = ?')) {
          const row = masters.get(a[13]);
          if (row) {
            row.domain = a[0];
            row.admin_email_enc = a[1];
            row.plan_type = a[2];
            row.status = a[3];
            row.started_at = a[4];
            row.expires_at = a[5];
            row.remind_days_json = a[6];
            row.card_label_enc = a[7];
            row.gemini_admin_url_enc = a[8];
            row.billing_cancel_url_enc = a[9];
            row.notes_enc = a[10];
            row.cancelled_at = a[11];
            row.updated_at = a[12];
          }
          return { success: true };
        }
        if (q.startsWith("UPDATE team_master_accounts SET status = 'cancelled'")) {
          const row = masters.get(a[2]);
          if (row) {
            row.status = 'cancelled';
            row.cancelled_at = a[0];
            row.updated_at = a[1];
          }
          return { success: true };
        }
        if (q.startsWith("UPDATE team_master_accounts SET status = 'active'")) {
          const row = masters.get(a[1]);
          if (row) {
            row.status = 'active';
            row.cancelled_at = null;
            row.updated_at = a[0];
          }
          return { success: true };
        }
        if (q.startsWith('DELETE FROM team_member_accounts WHERE master_account_id = ?')) {
          for (const [k, v] of teamMembers.entries()) {
            if (v.master_account_id === a[0]) teamMembers.delete(k);
          }
          return { success: true };
        }
        if (q.startsWith('DELETE FROM subscription_events WHERE master_account_id = ?')) {
          for (let i = events.length - 1; i >= 0; i -= 1) {
            if (events[i].master_account_id === a[0]) events.splice(i, 1);
          }
          return { success: true };
        }
        if (q.startsWith('DELETE FROM team_master_accounts WHERE id = ?')) {
          masters.delete(a[0]);
          return { success: true };
        }
        if (q.startsWith('INSERT INTO team_member_accounts')) {
          teamMembers.set(a[0], {
            id: a[0],
            master_account_id: a[1],
            member_email_enc: a[2],
            role: a[3],
            seat_status: a[4],
            assigned_at: a[5],
            notes_enc: a[6],
            created_at: a[7],
            updated_at: a[8],
          });
          return { success: true };
        }
        if (q.startsWith('UPDATE team_member_accounts SET member_email_enc = ?')) {
          const row = teamMembers.get(a[6]);
          if (row && row.master_account_id === a[7]) {
            row.member_email_enc = a[0];
            row.role = a[1];
            row.seat_status = a[2];
            row.assigned_at = a[3];
            row.notes_enc = a[4];
            row.updated_at = a[5];
          }
          return { success: true };
        }
        if (q.startsWith('DELETE FROM team_member_accounts WHERE id = ? AND master_account_id = ?')) {
          const row = teamMembers.get(a[0]);
          if (row && row.master_account_id === a[1]) teamMembers.delete(a[0]);
          return { success: true };
        }
        if (q.startsWith('INSERT INTO subscription_events')) {
          events.push({
            id: a[0],
            master_account_id: a[1],
            event_type: a[2],
            remind_day: a[3],
            remind_for_expires_at: a[4],
            detail_enc: a[5],
            actor_email: a[6],
            created_at: a[7],
          });
          return { success: true };
        }
        return { success: true };
      },
    };
  }

  return { prepare, _masters: masters, _teamMembers: teamMembers, _events: events };
}

function daysFromToday(offset) {
  const nowStr = new Date().toISOString().slice(0, 10);
  const ts = Date.parse(`${nowStr}T00:00:00Z`) + offset * 86_400_000;
  return new Date(ts).toISOString().slice(0, 10);
}

async function makeCookie(uid, secret) {
  const token = await signToken(
    { v: SESSION_TOKEN_VERSION, uid, exp: Date.now() + 3600_000 },
    secret,
  );
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

function jsonReq(url, { method = 'GET', body, cookie, headers = {} } = {}) {
  const h = new Headers(headers);
  if (cookie) h.set('Cookie', cookie);
  if (body !== undefined) h.set('Content-Type', 'application/json');
  return new Request(url, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

test('pure helpers: card number guardrail, remind days, status, sorting & ICS', () => {
  assert.equal(containsPossibleCardNumber('Visa *1234'), false);
  assert.equal(containsPossibleCardNumber('4111 1111 1111 1111'), true);
  assert.equal(containsPossibleCardNumber('4111-1111-1111-1111'), true);
  assert.equal(validateCardLabel('4111111111111111').ok, false);
  assert.equal(validateCardLabel('Visa *4242').ok, true);
  assert.equal(validateOptionalHttpUrl('http://localhost/ok\r\nSUMMARY:Injected').ok, false);

  assert.deepEqual(validateRemindDays('1, 7, 3, 7').value, [7, 3, 1]);
  assert.equal(validateRemindDays('99').ok, false);

  assert.equal(resolveEffectiveStatus('cancelled', -2), 'cancelled');
  assert.equal(resolveEffectiveStatus('active', -1), 'expired');
  assert.equal(resolveEffectiveStatus('active', 2), 'expiring_soon');
  assert.equal(resolveEffectiveStatus('active', 10), 'active');

  const sorted = sortMasterAccounts([
    { id: 'c', status: 'cancelled', daysLeft: 1, updatedAt: '2026-12-01T00:00:00Z' },
    { id: 'a', status: 'active', daysLeft: 10 },
    { id: 'b', status: 'expiring_soon', daysLeft: 2 },
  ]);
  assert.deepEqual(sorted.map((x) => x.id), ['b', 'a', 'c']);

  assert.equal(matchDueRemindDay({ status: 'cancelled', daysLeft: 1, remindDays: [7, 3, 1] }), null);
  assert.equal(matchDueRemindDay({ status: 'active', daysLeft: 3, remindDays: [7, 3, 1] }), 3);
  assert.equal(matchDueRemindDay({ status: 'active', daysLeft: 0, remindDays: [7, 3, 1] }), 0);
  assert.equal(matchDueRemindDay({ status: 'active', daysLeft: -3, remindDays: [7, 3, 1] }), 0);
  assert.equal(matchDueRemindDay({ status: 'active', daysLeft: 5, remindDays: [7, 3, 1] }), null);

  assert.equal(buildSafeIcsFilename('Demo.Example.COM/path'), 'sub-reminder-demo.example.com-path.ics');
  const ics = buildSubscriptionIcs({
    id: 'tma_demo',
    domain: 'demo.example.com',
    adminEmail: 'admin@demo.example.com',
    planType: 'team_standard_trial',
    planLabel: 'Gemini Team Standard (Trial)',
    expiresAt: '2027-01-15',
    remindDays: [7, 3, 1],
    cardLabel: 'Visa *4242',
    geminiAdminUrl: 'https://gemini.admin.google.com',
    billingCancelUrl: 'https://admin.google.com/ac/billing/demo',
    notes: 'Verify manually',
  });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270115/);
  assert.match(ics, /TRIGGER:-P7D/);
  assert.match(ics, /TRIGGER:-P3D/);
  assert.match(ics, /TRIGGER:-P1D/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});

test('Team Subs API: RBAC isolation, AES-GCM encryption, card guardrail, members CRUD & ICS', async () => {
  const secret = 'test-session-secret-0123456789abcdef';
  const db = createMockDb({
    users: [
      { id: 'u_super', email: 'owner@demo.example.com', name: 'Owner', avatar_url: null },
      { id: 'u_collab', email: 'ops@demo.example.com', name: 'Ops', avatar_url: null },
      { id: 'u_reader', email: 'reader@demo.example.com', name: 'Reader', avatar_url: null },
    ],
    adminMembers: [
      {
        email: 'ops@demo.example.com',
        display_name: 'Ops',
        permissions_json: JSON.stringify(['team_subs']),
        allowed_ops_link_ids_json: '[]',
        enabled: 1,
      },
    ],
  });
  const env = {
    DB: db,
    SESSION_SECRET: secret,
    ADMIN_EMAIL: 'owner@demo.example.com',
  };

  const superCookie = await makeCookie('u_super', secret);
  const collabCookie = await makeCookie('u_collab', secret);
  const readerCookie = await makeCookie('u_reader', secret);

  // 401 unauthenticated, 403 reader
  assert.equal((await listTeamSubs({ request: jsonReq('https://example.test/api/admin/team-subs'), env })).status, 401);
  assert.equal((await listTeamSubs({ request: jsonReq('https://example.test/api/admin/team-subs', { cookie: readerCookie }), env })).status, 403);

  // Full card number must be rejected
  const badCardRes = await createTeamSub({
    request: jsonReq('https://example.test/api/admin/team-subs', {
      method: 'POST',
      cookie: superCookie,
      body: {
        domain: 'demo.example.com',
        adminEmail: 'admin@demo.example.com',
        expiresAt: daysFromToday(2),
        cardLabel: '4242 4242 4242 4242',
      },
    }),
    env,
  });
  assert.equal(badCardRes.status, 400);

  // Collaborator cannot create
  const collabCreate = await createTeamSub({
    request: jsonReq('https://example.test/api/admin/team-subs', {
      method: 'POST',
      cookie: collabCookie,
      body: {
        domain: 'demo.example.com',
        adminEmail: 'admin@demo.example.com',
        expiresAt: daysFromToday(2),
      },
    }),
    env,
  });
  assert.equal(collabCreate.status, 403);

  // Super admin creates urgent & far-future accounts
  const createUrgent = await createTeamSub({
    request: jsonReq('https://example.test/api/admin/team-subs', {
      method: 'POST',
      cookie: superCookie,
      body: {
        domain: 'urgent.example.com',
        adminEmail: 'lead@urgent.example.com',
        planType: 'team_standard_trial',
        startedAt: daysFromToday(-10),
        expiresAt: daysFromToday(2),
        remindDays: [7, 3, 1],
        cardLabel: 'Visa *1234',
        billingCancelUrl: 'https://admin.google.com/ac/billing/urgent',
        notes: 'private memo',
      },
    }),
    env,
  });
  assert.equal(createUrgent.status, 201);
  const urgent = (await createUrgent.json()).account;
  assert.equal(urgent.status, 'expiring_soon');

  // Verify raw D1 row does not store plaintext email, card label, cancel URL, or note
  const rawRow = db._masters.get(urgent.id);
  assert.ok(!String(rawRow.admin_email_enc).includes('lead@urgent.example.com'));
  assert.ok(!String(rawRow.card_label_enc).includes('Visa *1234'));
  assert.ok(!String(rawRow.billing_cancel_url_enc).includes('ac/billing/urgent'));
  assert.ok(!String(rawRow.notes_enc).includes('private memo'));

  const createLater = await createTeamSub({
    request: jsonReq('https://example.test/api/admin/team-subs', {
      method: 'POST',
      cookie: superCookie,
      body: {
        domain: 'later.example.com',
        adminEmail: 'lead@later.example.com',
        expiresAt: daysFromToday(15),
      },
    }),
    env,
  });
  const later = (await createLater.json()).account;

  // Board returns urgent first
  const listRes = await listTeamSubs({
    request: jsonReq('https://example.test/api/admin/team-subs', { cookie: collabCookie }),
    env,
  });
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.equal(listData.canManage, false);
  assert.equal(listData.accounts[0].id, urgent.id);
  assert.equal(listData.accounts[1].id, later.id);
  assert.equal(listData.summary.urgent3d, 1);

  // Add member, toggle seat, delete member
  const addMemRes = await addTeamMember({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}/members`, {
      method: 'POST',
      cookie: superCookie,
      body: { memberEmail: 'dev@urgent.example.com', role: 'member', seatStatus: 'assigned' },
    }),
    env,
    params: { id: urgent.id },
  });
  assert.equal(addMemRes.status, 201);
  const member = (await addMemRes.json()).member;
  assert.ok(!String(db._teamMembers.get(member.id).member_email_enc).includes('dev@urgent.example.com'));

  const patchMemRes = await patchTeamMember({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}/members/${member.id}`, {
      method: 'PATCH',
      cookie: superCookie,
      body: { seatStatus: 'revoked' },
    }),
    env,
    params: { id: urgent.id, memberId: member.id },
  });
  assert.equal(patchMemRes.status, 200);
  assert.equal((await patchMemRes.json()).member.seatStatus, 'revoked');

  // Collaborator can open cancel link and export .ics
  const openRes = await teamSubAction({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}/action`, {
      method: 'POST',
      cookie: collabCookie,
      body: { action: 'open_cancel_link' },
    }),
    env,
    params: { id: urgent.id },
  });
  assert.equal(openRes.status, 200);
  assert.equal((await openRes.json()).billingCancelUrl, 'https://admin.google.com/ac/billing/urgent');

  const icsRes = await teamSubIcs({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}/ics`, { cookie: collabCookie }),
    env,
    params: { id: urgent.id },
  });
  assert.equal(icsRes.status, 200);
  assert.match(icsRes.headers.get('Content-Type') || '', /text\/calendar/);
  assert.match(await icsRes.text(), /BEGIN:VEVENT/);

  // Collaborator cannot mark_cancelled
  const collabCancel = await teamSubAction({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}/action`, {
      method: 'POST',
      cookie: collabCookie,
      body: { action: 'mark_cancelled' },
    }),
    env,
    params: { id: urgent.id },
  });
  assert.equal(collabCancel.status, 403);

  // Unauthenticated action with invalid JSON must still return 401 before body parsing
  const unauthAction = await teamSubAction({
    request: new Request(`http://localhost/api/admin/team-subs/${urgent.id}/action`, {
      method: 'POST',
      body: '{invalid-json',
    }),
    env,
    params: { id: urgent.id },
  });
  assert.equal(unauthAction.status, 401);

  // Collaborator cannot patch/delete master or mutate members
  assert.equal((await patchTeamSub({
    request: jsonReq(`http://localhost/api/admin/team-subs/${urgent.id}`, {
      method: 'PATCH',
      cookie: collabCookie,
      body: { notes: 'blocked' },
    }),
    env,
    params: { id: urgent.id },
  })).status, 403);
  assert.equal((await deleteTeamSub({
    request: jsonReq(`http://localhost/api/admin/team-subs/${urgent.id}`, {
      method: 'DELETE',
      cookie: collabCookie,
    }),
    env,
    params: { id: urgent.id },
  })).status, 403);
  assert.equal((await addTeamMember({
    request: jsonReq(`http://localhost/api/admin/team-subs/${urgent.id}/members`, {
      method: 'POST',
      cookie: collabCookie,
      body: { memberEmail: 'blocked@urgent.example.com' },
    }),
    env,
    params: { id: urgent.id },
  })).status, 403);

  // Super admin marks cancelled -> sinks to bottom
  const cancelRes = await teamSubAction({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}/action`, {
      method: 'POST',
      cookie: superCookie,
      body: { action: 'mark_cancelled' },
    }),
    env,
    params: { id: urgent.id },
  });
  assert.equal(cancelRes.status, 200);
  assert.equal((await cancelRes.json()).account.status, 'cancelled');

  const afterList = await (await listTeamSubs({
    request: jsonReq('https://example.test/api/admin/team-subs', { cookie: superCookie }),
    env,
  })).json();
  assert.equal(afterList.accounts[0].id, later.id);
  assert.equal(afterList.accounts[1].id, urgent.id);
  assert.equal(afterList.summary.cancelled, 1);

  // Detail returns members + events
  const detailRes = await getTeamSubDetail({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}`, { cookie: superCookie }),
    env,
    params: { id: urgent.id },
  });
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.members.length, 1);
  assert.ok(detail.events.some((e) => e.eventType === 'cancel_link_opened'));
  assert.ok(detail.events.some((e) => e.eventType === 'ics_exported'));
  assert.ok(detail.events.some((e) => e.eventType === 'marked_cancelled'));

  // Delete member & cascade delete master
  assert.equal((await deleteTeamMember({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}/members/${member.id}`, {
      method: 'DELETE',
      cookie: superCookie,
    }),
    env,
    params: { id: urgent.id, memberId: member.id },
  })).status, 200);

  assert.equal((await deleteTeamSub({
    request: jsonReq(`https://example.test/api/admin/team-subs/${urgent.id}`, {
      method: 'DELETE',
      cookie: superCookie,
    }),
    env,
    params: { id: urgent.id },
  })).status, 200);
  assert.equal(db._masters.has(urgent.id), false);
  assert.equal(db._events.filter((e) => e.master_account_id === urgent.id).length, 0);
});

test('Internal reminder endpoint: auth, Resend delivery, idempotent dedup, cancelled skip & reschedule', async () => {
  const secret = 'test-session-secret-0123456789abcdef';
  const db = createMockDb({
    users: [{ id: 'u_super', email: 'owner@demo.example.com', name: 'Owner', avatar_url: null }],
  });
  const env = {
    DB: db,
    SESSION_SECRET: secret,
    ADMIN_EMAIL: 'owner@demo.example.com',
    RESEND_API_KEY: 're_test_key',
    SUB_REMIND_SECRET: 'cron-secret-token',
  };
  const superCookie = await makeCookie('u_super', secret);

  // 503 if unconfigured, 401 if bad token
  assert.equal((await remindDuePost({
    request: jsonReq('https://example.test/api/internal/team-subs/remind-due', { method: 'POST' }),
    env: { ...env, SUB_REMIND_SECRET: '' },
  })).status, 503);

  assert.equal((await remindDuePost({
    request: jsonReq('https://example.test/api/internal/team-subs/remind-due', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong' },
    }),
    env,
  })).status, 401);

  // Seed 2 accounts: 1 due in 3 days (active), 1 due in 1 day (cancelled)
  const r1 = await createTeamSub({
    request: jsonReq('https://example.test/api/admin/team-subs', {
      method: 'POST',
      cookie: superCookie,
      body: {
        domain: 'due3.example.com',
        adminEmail: 'a@due3.example.com',
        expiresAt: daysFromToday(3),
        remindDays: [7, 3, 1],
      },
    }),
    env,
  });
  const accDue3 = (await r1.json()).account;

  const r2 = await createTeamSub({
    request: jsonReq('https://example.test/api/admin/team-subs', {
      method: 'POST',
      cookie: superCookie,
      body: {
        domain: 'skip.example.com',
        adminEmail: 'a@skip.example.com',
        expiresAt: daysFromToday(1),
        remindDays: [7, 3, 1],
      },
    }),
    env,
  });
  const accSkip = (await r2.json()).account;
  await teamSubAction({
    request: jsonReq(`https://example.test/api/admin/team-subs/${accSkip.id}/action`, {
      method: 'POST',
      cookie: superCookie,
      body: { action: 'mark_cancelled' },
    }),
    env,
    params: { id: accSkip.id },
  });

  const sentPayloads = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('api.resend.com/emails')) {
      sentPayloads.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: 'mail_1' }), { status: 200 });
    }
    return origFetch(url, init);
  };

  try {
    // First run sends 1 email (due3 only)
    const run1 = await (await remindDuePost({
      request: jsonReq('https://example.test/api/internal/team-subs/remind-due', {
        method: 'POST',
        headers: { Authorization: 'Bearer cron-secret-token' },
      }),
      env,
    })).json();
    assert.equal(run1.sent, 1);
    assert.equal(sentPayloads.length, 1);
    assert.match(sentPayloads[0].subject, /due3\.example\.com/);
    assert.equal(sentPayloads[0].to[0], 'owner@demo.example.com');

    // Second run same day is deduplicated
    const run2 = await (await remindDuePost({
      request: jsonReq('https://example.test/api/internal/team-subs/remind-due', {
        method: 'POST',
        headers: { Authorization: 'Bearer cron-secret-token' },
      }),
      env,
    })).json();
    assert.equal(run2.sent, 0);
    assert.equal(run2.skipped, 1);

    // Rescheduling expires_at to 7 days triggers a fresh reminder cycle
    await patchTeamSub({
      request: jsonReq(`https://example.test/api/admin/team-subs/${accDue3.id}`, {
        method: 'PATCH',
        cookie: superCookie,
        body: { expiresAt: daysFromToday(7) },
      }),
      env,
      params: { id: accDue3.id },
    });

    const run3 = await (await remindDuePost({
      request: jsonReq('https://example.test/api/internal/team-subs/remind-due', {
        method: 'POST',
        headers: { Authorization: 'Bearer cron-secret-token' },
      }),
      env,
    })).json();
    assert.equal(run3.sent, 1);
    assert.equal(sentPayloads.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('workers/scheduler: SUB_REMIND_CRON triggers reminder endpoint without affecting radar cron', async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, auth: init?.headers?.Authorization });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };

  try {
    await schedulerWorker.scheduled(
      { cron: SUB_REMIND_CRON },
      { SUB_REMIND_URL: 'https://example.test/api/internal/team-subs/remind-due', SUB_REMIND_SECRET: 's1' },
      ctx,
    );
    await Promise.all(pending);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://example.test/api/internal/team-subs/remind-due');
    assert.equal(calls[0].auth, 'Bearer s1');

    // Without secrets, skips gracefully instead of throwing
    await schedulerWorker.scheduled({ cron: SUB_REMIND_CRON }, {}, ctx);
    assert.equal(calls.length, 1);

    // Status endpoint reports subRemindConfigured
    const statusRes = await schedulerWorker.fetch(new Request('https://worker.test'), {
      GH_DISPATCH_TOKEN: 'gh',
      SUB_REMIND_URL: 'https://example.test/api/internal/team-subs/remind-due',
      SUB_REMIND_SECRET: 's1',
    });
    const statusJson = await statusRes.json();
    assert.equal(statusJson.subRemindConfigured, true);
    assert.equal(statusJson.schedules.subRemind, SUB_REMIND_CRON);
  } finally {
    globalThis.fetch = origFetch;
  }
});
