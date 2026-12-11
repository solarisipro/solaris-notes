---
title: "Zero-to-Live Google Sign-In Guide: Google Auth Platform + Cloudflare Pages Step by Step"
summary: "A beginner-proof walkthrough from the new Google Auth Platform 4-page setup and publishing pitfalls to zero-SDK Cloudflare Pages Functions code, Wrangler secrets, and 3-step live verification."
date: 2026-12-11
lang: en
translationKey: google-oauth-login-step-by-step-guide
category: indie-dev
sourceType: original
tags:
  - "Google OAuth"
  - "Cloudflare Pages"
  - "Auth Guide"
cover: "/notes/google-oauth-login-step-by-step-guide/cover-en.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "Requesting only openid email profile scopes costs $0, needs no billing card, and goes live immediately upon clicking Publish App without manual review."
  - "If Publish App stays grayed out in Google Auth Platform, 99% of the time the Branding page is missing your home page, privacy policy, or terms URL."
  - "Cloudflare Pages does not hot-reload new secrets — redeploy once after putting secrets, and always pipe values with printf '%s' to avoid trailing newlines."
slides:
  - src: "/notes/google-oauth-login-step-by-step-guide/cover-en.png"
    caption: "End-to-end Google Sign-In blueprint"
  - src: "/notes/google-oauth-login-step-by-step-guide/slide-2-en.png"
    caption: "4 GCP Auth Platform pages & Cloudflare secrets"
  - src: "/notes/google-oauth-login-step-by-step-guide/slide-3-en.png"
    caption: "3-step smoke test & 8 common errors"
---

Most indie builders hit the same wall when adding user accounts: **Google Cloud Console moved everything into the new "Google Auth Platform"**, old tutorials no longer match the menus, "Publish App" stays mysteriously disabled, and Cloudflare Pages secrets silently do nothing until you redeploy.

This guide walks through the exact end-to-end setup we use in production — **zero third-party auth SDKs, pure Web Crypto + `fetch`, and every gotcha flagged up front** so you can follow it top to bottom and ship on the first try.

---

## 1. Cost, Review, and How the Flow Works (1-Minute Overview)

### Does it cost money or require Google review?
- **Cost: $0.** Google OAuth 2.0 Sign-In requires no billing account and no credit card.
- **Review: None required.** As long as you only request the three basic scopes (`openid`, `email`, `profile`), clicking **Publish App** pushes your app straight to **In production** so any Google user can sign in immediately.

### How the 5-step Authorization Code Flow works

```text
[User Browser]
   │ 1. Click "Continue with Google" → GET /api/auth/google/start
   ▼
[Your Backend /start]
   │ 2. Create random nonce, sign it with SESSION_SECRET into an HttpOnly cookie
   │    Return 302 redirect to accounts.google.com/o/oauth2/v2/auth
   ▼
[Google Consent Screen]
   │ 3. User approves → Google redirects 302 to /api/auth/google/callback?code=...&state=...
   ▼
[Your Backend /callback]
   │ 4. Verify query state matches signed cookie (blocks CSRF)
   │    Exchange code + Client Secret at oauth2.googleapis.com for access_token
   │    Fetch verified email & avatar from openidconnect.googleapis.com
   ▼
[Database + Session]
   │ 5. Upsert user, issue 30-day HttpOnly session cookie, redirect back to returnTo
```

Golden rule: **`Client Secret` lives only on your server environment — never in frontend code or Git.**

---

## 2. Before You Start (4 Prerequisites)

1. **A live HTTPS domain** (we'll use `https://your-site.com` as the placeholder).
2. **Three publicly reachable (`HTTP 200`) URLs** — *critical for unlocking the Publish App button later*:
   - Application home page: `https://your-site.com`
   - Privacy policy: `https://your-site.com/privacy.html`
   - Terms of service: `https://your-site.com/terms.html`
3. **A Google account** for Google Cloud Console.
4. **A serverless backend** — examples below use **Cloudflare Pages Functions**, and the exact same code pattern works on Workers, Vercel, or Node.

---

## 3. Step 1: Configure the 4 Pages in Google Auth Platform

Open Google Cloud Console and create or select your project (`your-project-id`). Walk down these 4 pages in order.

### Page 1: Overview (`/auth/overview`)
URL: `https://console.cloud.google.com/auth/overview?project=your-project-id`

If uninitialized, click **Get started** and fill in:
1. **App name**: e.g. `My App` (shown on Google's sign-in prompt)
2. **User support email**: pick `you@gmail.com`
3. **Audience**: choose **External** (choosing Internal locks out everyone outside a Google Workspace org)
4. **Contact email**: `you@gmail.com`, accept the policy, click **Create**.

### Page 2: Branding (`/auth/branding`) — Where 99% Get Stuck
URL: `https://console.cloud.google.com/auth/branding?project=your-project-id`

Even after initializing Overview, Google leaves the policy URLs empty — and **Publish App remains disabled until you save them here**:

1. **Application home page**: `https://your-site.com`
2. **Privacy policy link**: `https://your-site.com/privacy.html`
3. **Terms of service link**: `https://your-site.com/terms.html`
4. **Authorized domains**: click **Add domain** and enter **only the root domain**, e.g. `your-site.com` (no `https://`, no subdomain path; `your-site.com` covers subdomains like `notes.your-site.com`).
5. **Developer contact email**: `you@gmail.com`
6. **App logo**: **leave it blank** unless you want to trigger manual brand review.

Click **Save** at the bottom and wait for the saved confirmation toast.

### Page 3: Audience (`/auth/audience`) — Publish to Production
URL: `https://console.cloud.google.com/auth/audience?project=your-project-id`

1. Under **Publishing status**, you will see **Testing**.
2. Now that Branding is saved, click **Publish App** → **Confirm** in the "Push to production?" modal.
3. Verify the status changes to **In production**.

*(Fallback: if your policy pages aren't live yet, click **Add users** under Test users on this page and add up to 100 test Gmail accounts while developing.)*

### Page 4: Clients (`/auth/clients`) — Create Web Credentials
URL: `https://console.cloud.google.com/auth/clients?project=your-project-id`

Click **+ Create client**:
1. **Application type**: `Web application`
2. **Name**: `My App Web`
3. **Authorized JavaScript origins**: `https://your-site.com` (**no trailing slash!**)
4. **Authorized redirect URIs**: `https://your-site.com/api/auth/google/callback` (**must match your backend code character-for-character**)
5. Click **Create** and copy both values safely into your password manager:
   - **Client ID**: `1234567890-xxxxxxxx.apps.googleusercontent.com`
   - **Client Secret**: `GOCSPX-xxxxxxxxxxxxxxxxxxxx`

---

## 4. Step 2: Zero-SDK Frontend & Cloudflare Pages Functions Code

### 1. Frontend: Provider Check + Plain Link
Query `/api/auth/me` on load so the Google button only activates when `providers.google === true`:

```html
<a id="google-login-btn" href="/api/auth/google/start?returnTo=/">
  Continue with Google
</a>
```

### 2. Shared HMAC & Cookie Helpers: `functions/_lib/auth.js`

```javascript
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const OAUTH_STATE_COOKIE = 'app_oauth_state';
export const SESSION_COOKIE = 'app_session';

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const pad = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signToken(payload, secret) {
  const data = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return `${data}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifyToken(token, secret) {
  if (!token || !secret || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  try {
    const key = await importHmacKey(secret);
    const expected = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
    if (toBase64Url(new Uint8Array(expected)) !== sig) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(data)));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function randomNonce() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `st_${toBase64Url(bytes)}`;
}

// Block open-redirect attacks like ?returnTo=//evil.com
export function sanitizeReturnTo(raw) {
  if (!raw || typeof raw !== 'string') return '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

export function buildCookie(name, value, maxAgeSec, request) {
  const isHttps = new URL(request.url).protocol === 'https:';
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function parseCookies(request) {
  const map = {};
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { map[k] = decodeURIComponent(v); } catch { map[k] = v; }
    }
  }
  return map;
}
```

### 3. Start Endpoint: `functions/api/auth/google/start.js`

```javascript
import {
  OAUTH_STATE_COOKIE,
  buildCookie,
  randomNonce,
  sanitizeReturnTo,
  signToken,
} from '../../../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  if (!env?.GOOGLE_CLIENT_ID || !env?.GOOGLE_CLIENT_SECRET || !env?.SESSION_SECRET) {
    return Response.json({ error: 'Google login is not configured yet.' }, { status: 503 });
  }

  const reqUrl = new URL(request.url);
  const returnTo = sanitizeReturnTo(reqUrl.searchParams.get('returnTo'));
  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;
  const nonce = randomNonce();

  const stateCookieVal = await signToken(
    { nonce, returnTo, exp: Date.now() + 10 * 60 * 1000 },
    env.SESSION_SECRET,
  );

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', nonce);
  authUrl.searchParams.set('prompt', 'select_account');

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': buildCookie(OAUTH_STATE_COOKIE, stateCookieVal, 600, request),
      'Cache-Control': 'no-store',
    },
  });
}
```

### 4. Callback Endpoint: `functions/api/auth/google/callback.js`

```javascript
import {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  buildCookie,
  parseCookies,
  sanitizeReturnTo,
  signToken,
  verifyToken,
} from '../../../_lib/auth.js';

function failRedirect(origin, returnTo, code) {
  const dest = new URL(sanitizeReturnTo(returnTo), origin);
  dest.searchParams.set('auth_error', code);
  return Response.redirect(dest.toString(), 302);
}

export async function onRequestGet({ request, env }) {
  const reqUrl = new URL(request.url);
  const code = reqUrl.searchParams.get('code');
  const stateParam = reqUrl.searchParams.get('state');
  const errorParam = reqUrl.searchParams.get('error');

  if (!env?.SESSION_SECRET || !env?.GOOGLE_CLIENT_ID || !env?.GOOGLE_CLIENT_SECRET) {
    return failRedirect(reqUrl.origin, '/', 'oauth_unconfigured');
  }

  const cookies = parseCookies(request);
  const statePayload = await verifyToken(cookies[OAUTH_STATE_COOKIE], env.SESSION_SECRET);
  const returnTo = sanitizeReturnTo(statePayload?.returnTo || '/');

  if (errorParam || !code || !stateParam || !statePayload || statePayload.nonce !== stateParam) {
    return failRedirect(reqUrl.origin, returnTo, errorParam || 'invalid_state');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${reqUrl.origin}/api/auth/google/callback`,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) return failRedirect(reqUrl.origin, returnTo, 'token_exchange_failed');

  const tokenData = await tokenRes.json();
  if (!tokenData?.access_token) return failRedirect(reqUrl.origin, returnTo, 'missing_access_token');

  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!infoRes.ok) return failRedirect(reqUrl.origin, returnTo, 'userinfo_failed');

  const profile = await infoRes.json();
  if (!profile?.email || !profile?.email_verified) {
    return failRedirect(reqUrl.origin, returnTo, 'email_not_verified');
  }

  const sessionToken = await signToken(
    {
      email: profile.email,
      name: profile.name || profile.email.split('@')[0],
      avatarUrl: profile.picture || null,
      sub: profile.sub,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    },
    env.SESSION_SECRET,
  );

  const headers = new Headers({
    Location: new URL(returnTo, reqUrl.origin).toString(),
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', buildCookie(SESSION_COOKIE, sessionToken, 60 * 60 * 24 * 30, request));
  headers.append('Set-Cookie', buildCookie(OAUTH_STATE_COOKIE, '', 0, request));

  return new Response(null, { status: 302, headers });
}
```

### 5. Status Endpoint: `functions/api/auth/me.js`

```javascript
import { SESSION_COOKIE, parseCookies, verifyToken } from '../../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  const cookies = parseCookies(request);
  const user = await verifyToken(cookies[SESSION_COOKIE], env?.SESSION_SECRET);

  return Response.json(
    {
      user: user ? { email: user.email, name: user.name, avatarUrl: user.avatarUrl } : null,
      providers: {
        google: Boolean(env?.GOOGLE_CLIENT_ID && env?.GOOGLE_CLIENT_SECRET),
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
```

---

## 5. Step 3: Upload the 3 Secrets to Cloudflare Pages

You need 3 encrypted production secrets: `SESSION_SECRET` (generate with `openssl rand -hex 32`), `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`.

- **Dashboard UI**: Cloudflare → **Workers & Pages → your project → Settings → Variables and Secrets → Add** (choose **Secret**).
- **Wrangler CLI** (recommended — always pipe with `printf '%s'` instead of `echo` so no trailing newline sneaks into your Client Secret):

```bash
openssl rand -hex 32

printf '%s' 'YOUR_SESSION_SECRET' | npx wrangler pages secret put SESSION_SECRET --project-name=your-pages-project
printf '%s' 'YOUR_CLIENT_ID.apps.googleusercontent.com' | npx wrangler pages secret put GOOGLE_CLIENT_ID --project-name=your-pages-project
printf '%s' 'GOCSPX-YOUR_CLIENT_SECRET' | npx wrangler pages secret put GOOGLE_CLIENT_SECRET --project-name=your-pages-project

npx wrangler pages secret list --project-name=your-pages-project
```

> **Critical**: Cloudflare Pages does **not** reload secrets on an already-deployed build. Right after adding secrets, open **Deployments → Retry deployment** (or trigger your GitHub Actions deploy workflow).

---

## 6. Step 4: 3-Step Live Verification

1. **Check provider status**:
   ```bash
   curl -sS "https://your-site.com/api/auth/me"
   ```
   Expect `"providers":{"google":true}`.
2. **Test the 302 redirect with a real `GET` (never `curl -I`)**:
   ```bash
   curl -sS -D - -o /dev/null "https://your-site.com/api/auth/google/start" | grep -iE "^HTTP|^location:|^set-cookie:"
   ```
   Expect `HTTP/2 302`, `location: https://accounts.google.com/o/oauth2/v2/auth?...`, and `set-cookie: app_oauth_state=...; HttpOnly; SameSite=Lax; Secure`. *(Why skip `curl -I`? `curl -I` sends a `HEAD` request, which bypasses `onRequestGet` and can fall through to a `200` static fallback.)*
3. **Incognito end-to-end check**: open an incognito window, sign in with a separate Gmail account (to confirm In production works for non-test users), refresh the page to confirm the session persists, and sign out to confirm the cookie clears.

---

## 7. Quick Troubleshooting Table (8 Common Errors)

| Symptom / Error | Root Cause | Quick Fix |
| :--- | :--- | :--- |
| **Publish App button disabled** | Branding page is missing home page, privacy, or terms URL | Fill all 3 live URLs at `/auth/branding`, click Save, then return to Audience |
| **`Error 400: redirect_uri_mismatch`** | Redirect URI in GCP differs from `${reqUrl.origin}/api/auth/google/callback` | Match protocol, host, path, and trailing slash character-for-character |
| **`Error 403: access_denied` for other users** | App is still in Testing mode | Click **Publish App → Confirm** on `/auth/audience` |
| **`providers.google` still `false` after putting secrets** | Pages hasn't been redeployed since adding secrets | Click **Retry deployment** in Cloudflare Pages or rerun CI deploy |
| **`?auth_error=invalid_state`** | `Secure` cookie dropped on `http://` localhost, or cross-domain jump | Tie `Secure` flag to HTTPS and start/finish auth on the same origin |
| **`?auth_error=token_exchange_failed`** | Trailing `\n` inside `GOOGLE_CLIENT_SECRET` or rotated secret | Re-upload with `printf '%s'` + `wrangler pages secret put` and redeploy |
| **`curl -I` returns `200` instead of `302`** | `HEAD` request hits static fallback instead of `onRequestGet` | Test with `curl -sS -D - -o /dev/null` |
| **Secret accidentally committed to Git** | `.env` or plaintext secret pushed to repo | Rotate the Client Secret in GCP immediately and add `.env*` to `.gitignore` |
