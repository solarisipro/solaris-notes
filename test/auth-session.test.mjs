import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SESSION_COOKIE_NAME,
  SESSION_TOKEN_VERSION,
  SESSION_TTL_SEC,
  createSessionForUser,
  getCurrentSession,
  parseCookies,
  signToken,
  verifyToken,
} from '../functions/_lib/auth.js';
import { onRequestGet as authMeGet } from '../functions/api/auth/me.js';

function createMockUserDb(users = []) {
  return {
    prepare(sql) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      let bound = [];
      return {
        bind(...args) {
          bound = args;
          return this;
        },
        async first() {
          if (normalized.includes('FROM users WHERE id = ?')) {
            return users.find((u) => u.id === bound[0]) || null;
          }
          return null;
        },
      };
    },
  };
}

const SECRET = 'test-auth-session-secret-v2';
const MOCK_USER = {
  id: 'usr_1',
  email: 'dev@example.com',
  name: 'Dev User',
  avatar_url: 'https://example.com/avatar.png',
};

function makeEnv() {
  return {
    DB: createMockUserDb([MOCK_USER]),
    SESSION_SECRET: SECRET,
    ADMIN_EMAIL: 'admin@example.com',
  };
}

test('SESSION_TTL_SEC is strictly 12 hours and createSessionForUser issues browser-session cookie', async () => {
  assert.equal(SESSION_TTL_SEC, 12 * 60 * 60);
  const req = new Request('https://solaris-sub.xyz/api/auth/google/callback');
  const setCookie = await createSessionForUser('usr_1', req, makeEnv());

  assert.match(setCookie, new RegExp(`^${SESSION_COOKIE_NAME}=`));
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);
  assert.doesNotMatch(setCookie, /Max-Age=/i);
  assert.doesNotMatch(setCookie, /Expires=/i);

  const parsed = parseCookies(new Request('https://solaris-sub.xyz/', { headers: { Cookie: setCookie } }));
  const payload = await verifyToken(parsed[SESSION_COOKIE_NAME], SECRET);
  assert.equal(payload.v, SESSION_TOKEN_VERSION);
  assert.equal(payload.uid, 'usr_1');
  assert.ok(typeof payload.iat === 'number');
  assert.ok(payload.exp - payload.iat === SESSION_TTL_SEC * 1000);
});

test('legacy 30-day token without v:2 is rejected and cleared via Set-Cookie Max-Age=0', async () => {
  const legacyToken = await signToken(
    { uid: 'usr_1', exp: Date.now() + 60 * 60 * 24 * 25 * 1000 },
    SECRET,
  );
  const req = new Request('https://solaris-sub.xyz/api/auth/me', {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(legacyToken)}` },
  });

  const session = await getCurrentSession(req, makeEnv());
  assert.equal(session.user, null);
  assert.equal(session.expiresAt, null);
  assert.equal(session.hasInvalidCookie, true);

  const res = await authMeGet({ request: req, env: makeEnv() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  const clearHeader = res.headers.get('Set-Cookie') || '';
  assert.match(clearHeader, new RegExp(`^${SESSION_COOKIE_NAME}=;`));
  assert.match(clearHeader, /Max-Age=0/);
  const data = await res.json();
  assert.equal(data.user, null);
  assert.equal(data.sessionExpiresAt, null);
});

test('expired v:2 token is rejected and triggers cookie clear', async () => {
  const expiredToken = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: 'usr_1', iat: Date.now() - 13 * 3600_000, exp: Date.now() - 1000 },
    SECRET,
  );
  const req = new Request('https://solaris-sub.xyz/api/auth/me', {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(expiredToken)}` },
  });

  const res = await authMeGet({ request: req, env: makeEnv() });
  const clearHeader = res.headers.get('Set-Cookie') || '';
  assert.match(clearHeader, /Max-Age=0/);
  const data = await res.json();
  assert.equal(data.user, null);
});

test('valid v:2 token returns user and sessionExpiresAt without clearing cookie', async () => {
  const now = Date.now();
  const exp = now + 6 * 3600_000;
  const validToken = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: 'usr_1', iat: now, exp },
    SECRET,
  );
  const req = new Request('https://solaris-sub.xyz/api/auth/me', {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validToken)}` },
  });

  const res = await authMeGet({ request: req, env: makeEnv() });
  assert.equal(res.headers.get('Set-Cookie'), null);
  const data = await res.json();
  assert.equal(data.user.id, 'usr_1');
  assert.equal(data.user.email, 'dev@example.com');
  assert.equal(data.sessionExpiresAt, exp);
});

test('OAuth state token without v field remains accepted by verifyToken', async () => {
  const stateToken = await signToken(
    { nonce: 'abc123', returnTo: '/tools/', exp: Date.now() + 600_000 },
    SECRET,
  );
  const payload = await verifyToken(stateToken, SECRET);
  assert.equal(payload.nonce, 'abc123');
  assert.equal(payload.returnTo, '/tools/');
});
