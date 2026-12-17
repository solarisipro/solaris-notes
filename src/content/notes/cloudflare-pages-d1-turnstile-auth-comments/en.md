---
title: "Zero-Cost Auth & Anti-Spam Comments with Cloudflare Pages, D1, and Turnstile"
summary: "Skip Giscus lock-in, Disqus ad bloat, and sleeping hobby databases. Build a $0/month production authentication and comments backend on Cloudflare Pages Functions, D1 SQLite, Web Crypto HMAC cookies, Resend OTP, and Turnstile."
date: 2026-12-17
lang: en
translationKey: cloudflare-pages-d1-turnstile-auth-comments
category: free-cloud
sourceType: original
tags:
  - "Cloudflare Pages"
  - "Cloudflare D1"
  - "Turnstile"
  - "Full-Stack"
productCta: solaris-hub
takeaways:
  - "Combining Cloudflare Pages Functions, D1, Turnstile, and Resend free tiers runs a full-featured auth and comments backend at $0/month with zero servers to maintain."
  - "Stateless Web Crypto HMAC-SHA256 HttpOnly cookies paired with a honeypot field, Turnstile siteverify, and salted IP-hash rate limits block comment spam and OTP abuse cleanly."
  - "The five most common production failures happen around Turnstile hostname allowlists after domain migration, missing --remote on D1 migrations, Secure cookies on localhost, and Resend DNS records during NS moves."
cover: "/notes/cloudflare-pages-d1-turnstile-auth-comments/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0/mo · Serverless SQL, Auth & Anti-Spam Code"
---

When you ship a static site with Astro, Next.js, or Hugo, adding lightweight interactivity—article comments, bookmarks, or saved tool history—often forces an awkward choice. Spinning up a VPS just for a comment box adds patching and uptime overhead, while off-the-shelf widgets come with painful compromises:

- **Giscus / Utterances** require every commenter to have a GitHub account and lock your discussion data inside GitHub Discussions.
- **Disqus** injects heavy third-party JavaScript and ads on its free plan, hurting Core Web Vitals and competing directly with your own monetization.
- **Supabase / Firebase** offer generous free tiers, but paused free-tier databases after 7 days of inactivity and cross-region cold starts feel heavy for a content or developer tools site.

This guide breaks down the exact production architecture running on Solaris Notes: **Cloudflare Pages Functions + D1 (edge SQLite) + Turnstile + Resend**. It supports guest comments, passwordless email OTP sign-in, and Google OAuth under a single domain at **$0/month**, with full ownership of your SQLite data.

---

## 1. Architecture Overview & Stack Comparison

Everything lives inside one Cloudflare Pages repository. Astro builds static HTML into `dist/`, while API routes live under `functions/api/`. Cloudflare deploys both together under your primary domain, which eliminates CORS preflight headaches and third-party cookie blocking.

```text
Browser (Static Astro Pages)
  ├── GET  /api/comments?slug=...          -> Pages Function -> D1 (indexed read)
  ├── POST /api/comments                   -> Honeypot + Turnstile + IP rate limit -> D1
  ├── POST /api/auth/email/send            -> Turnstile + rate limits -> D1 (hashed OTP) + Resend
  ├── POST /api/auth/email/verify          -> Hash check -> HMAC-SHA256 HttpOnly Cookie
  └── GET  /api/auth/google/{start,callback} -> OAuth 2.0 exchange -> Same HMAC Cookie
```

### Comparing Zero-Cost Comment & Lightweight Auth Stacks

| Dimension | Cloudflare Pages + D1 + Turnstile | Giscus (GitHub Discussions) | Disqus Free Tier | Supabase Free Tier |
| :--- | :--- | :--- | :--- | :--- |
| **Monthly Cost** | **$0** (within free limits) | $0 | $0 (ad-supported) | $0 (pauses after 7d idle) |
| **Visitor Friction** | Guest nickname, Email OTP, or Google | GitHub account required | Disqus account required | Custom frontend + auth |
| **Data Ownership** | Standard SQLite (`wrangler d1 export`) | Tied to GitHub repo | Hosted on Disqus | Managed Postgres |
| **Performance Impact** | Minimal (on-demand JSON fetch) | Moderate (iframe) | Heavy (third-party scripts) | Low to moderate |
| **Anti-Spam Stack** | Turnstile + Honeypot + D1 rate limits | GitHub account gating | Built-in moderation | DIY CAPTCHA integration |
| **Best Fit** | Indie blogs, dev tools, docs & light SaaS | Open-source repo docs | Legacy publishers | Multi-table web apps |

### Free-Tier Quotas & Realistic Capacity

Before building, check the real-world ceilings of each service on its no-card free tier:

| Service | Published Free Quota | Practical Traffic Equivalent | Card Required |
| :--- | :--- | :--- | :--- |
| **Cloudflare Pages** | Unlimited static requests & bandwidth; **100,000 Functions requests/day** | ~20k–30k daily pageviews loading comments & auth state | No |
| **Cloudflare D1** | **5M rows read/day**, **100k rows written/day**, **5 GB** storage | Reading 100 comments/page ≈ 50k pageviews/day | No |
| **Cloudflare Turnstile** | Free unlimited basic verifications (subject to widget caps) | Covers all guest comments, OTP requests, and forms | No |
| **Resend Email API** | **3,000 emails/month**, **100 emails/day** | Up to 100 daily email OTP sign-ins | No |

---

## 2. D1 Schema & Composite Indexes

Cloudflare D1 meters usage by **rows read** and **rows written**. A missing index on a table with a few thousand rows can turn a simple rate-limit check into a full table scan that burns through your daily read quota. Design composite indexes around every query path from day one.

Create `migrations/0001_init.sql`:

```sql
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  avatar_url TEXT,
  google_sub TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_otps (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_otps_email_created
  ON email_otps (email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_otps_ip_created
  ON email_otps (ip_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  note_slug TEXT NOT NULL,
  user_id TEXT,
  author_name TEXT NOT NULL,
  author_avatar TEXT,
  is_guest INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_comments_slug_status_created
  ON comments (note_slug, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_ip_created
  ON comments (ip_hash, created_at DESC);
```

### Creating and Migrating the Database

```bash
# 1. Create the D1 database and note its database_id
npx wrangler d1 create my-notes-db

# 2. Apply schema to local dev simulator
npx wrangler d1 execute my-notes-db --local --file=./migrations/0001_init.sql

# 3. Apply schema to production remote D1 (always pass --remote)
npx wrangler d1 execute my-notes-db --remote --file=./migrations/0001_init.sql
```

In Cloudflare Pages under **Settings -> Functions -> D1 database bindings**, bind the database to `DB` so every Function can query `env.DB`.

**Privacy-by-design note**: Never store raw visitor IP addresses in SQLite. Compute `SHA-256(SESSION_SECRET + ":" + CF-Connecting-IP)` and store only `ip_hash`. You get reliable per-IP rate limiting without retaining raw PII in database exports.

---

## 3. Zero-Dependency Web Crypto Sessions & Turnstile Verification

Cloudflare Workers run on V8 isolates with native **Web Crypto API** support. Skipping third-party JWT packages keeps bundle size tiny and avoids Node.js polyfill bugs.

Create `functions/_lib/auth.js`:

```javascript
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const SESSION_COOKIE_NAME = 'sn_session';
export const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 days

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(String(text)));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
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

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signToken(payload, secret) {
  const encodedPayload = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(encodedPayload));
  return `${encodedPayload}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifyToken(token, secret) {
  if (!token || !secret || !token.includes('.')) return null;
  const [encodedPayload, encodedSig] = token.split('.');
  try {
    const key = await importHmacKey(secret);
    const expected = await crypto.subtle.sign('HMAC', key, encoder.encode(encodedPayload));
    if (!timingSafeEqual(encodedSig, toBase64Url(new Uint8Array(expected)))) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(encodedPayload)));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function buildSessionCookie(token, request, maxAgeSec = SESSION_TTL_SEC) {
  const isHttps = !request || new URL(request.url).protocol === 'https:';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export async function verifyTurnstile(token, request, env) {
  const secret = env?.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Allows local dev without keys; always set in production
  if (!token) return false;
  const form = new URLSearchParams({ secret, response: String(token) });
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.set('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) return false;
  const data = await res.json();
  return Boolean(data?.success);
}
```

Three subtle details prevent hard-to-debug auth failures:
1. **Use `SameSite=Lax` rather than `Strict`**: Top-level redirects returning from Google OAuth (`accounts.google.com`) will drop `Strict` cookies and break OAuth state verification.
2. **Gate the `Secure` attribute on `https:`**: Local `wrangler pages dev` runs over plain HTTP; hardcoding `Secure` causes browsers to silently reject the session cookie during local testing.
3. **Always forward `CF-Connecting-IP` as `remoteip`**: Giving Turnstile the real client IP improves bot scoring and reduces false challenges.

---

## 4. Four-Layer Anti-Spam Comments & Protected Resend OTP

### Layered Comment Endpoint (`functions/api/comments.js`)

Authenticated users skip CAPTCHA friction while guests must pass Turnstile. Both paths enforce a honeypot trap, per-IP cooldown, and per-hour ceiling:

```javascript
export async function onRequestPost({ request, env }) {
  const payload = await request.json().catch(() => null);
  if (!payload) return jsonResponse({ error: 'Invalid JSON' }, 400);

  // Layer 1: Hidden honeypot field traps naive form bots
  if (payload.website) return jsonResponse({ error: 'Spam rejected.' }, 400);

  const slug = String(payload.slug || '').trim();
  const body = String(payload.body || '').trim();
  if (!/^[a-z0-9-]{2,80}$/.test(slug) || body.length < 2 || body.length > 2000) {
    return jsonResponse({ error: 'Invalid slug or comment length.' }, 400);
  }

  const currentUser = await getCurrentUser(request, env);
  const authorName = currentUser?.name || String(payload.guestName || '').trim();
  const isGuest = currentUser ? 0 : 1;

  // Layer 2: Server-side Turnstile verification for guest comments
  if (isGuest) {
    if (!authorName || authorName.length > 32) {
      return jsonResponse({ error: 'Guest nickname must be 1-32 chars.' }, 400);
    }
    const ok = await verifyTurnstile(payload.turnstileToken, request, env);
    if (!ok) return jsonResponse({ error: 'Security check failed.' }, 400);
  }

  // Layers 3 & 4: Salted IP-hash cooldown and hourly cap
  const ipHash = await getClientIpHash(request, env);
  const cooldownSec = isGuest ? 20 : 10;
  const hourlyLimit = isGuest ? 10 : 30;
  const cooldownCutoff = new Date(Date.now() - cooldownSec * 1000).toISOString();
  const hourCutoff = new Date(Date.now() - 3600 * 1000).toISOString();

  const latest = await env.DB.prepare(
    'SELECT created_at FROM comments WHERE ip_hash = ? ORDER BY created_at DESC LIMIT 1',
  ).bind(ipHash).first();
  if (latest && latest.created_at > cooldownCutoff) {
    return jsonResponse({ error: `Please wait ${cooldownSec}s between comments.` }, 429);
  }

  const hourly = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM comments WHERE ip_hash = ? AND created_at > ?',
  ).bind(ipHash, hourCutoff).first();
  if ((hourly?.cnt || 0) >= hourlyLimit) {
    return jsonResponse({ error: 'Comment rate limit reached.' }, 429);
  }

  const id = randomId('cmt');
  const createdAt = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO comments
      (id, note_slug, user_id, author_name, author_avatar, is_guest, body, ip_hash, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'visible', ?)`,
  ).bind(
    id, slug, currentUser?.id || null, authorName,
    currentUser?.avatarUrl || null, isGuest, body, ipHash, createdAt,
  ).run();

  return jsonResponse({ ok: true, id }, 201);
}
```

### Protecting Your Resend Daily Quota (`functions/api/auth/email/send.js`)

Because Resend's free tier caps outbound mail at 100 messages/day, an unprotected OTP endpoint can be drained in seconds. Always enforce three guards in order:
1. **Verify Turnstile first** before touching D1 or calling Resend.
2. **Apply dual-dimension rate limits**: 1 email per 60s and max 5/hour per target email, plus max 8/hour per `ip_hash`.
3. **Store only salted SHA-256 OTP hashes and roll back on failure**: If Resend returns a non-2xx response, delete the newly inserted `email_otps` row so legitimate users are not locked into a 60-second cooldown after a transient mail error.

```javascript
const code = randomOtpCode(); // 6-digit code via crypto.getRandomValues
const codeHash = await sha256Hex(`${env.SESSION_SECRET}:${email}:${code}`);
const id = randomId('otp');

await env.DB.prepare(
  'INSERT INTO email_otps (id, email, code_hash, ip_hash, attempts, expires_at, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
).bind(id, email, codeHash, ipHash, nowSec + 600, nowSec).run();

const resendRes = await fetch('https://api.resend.com/emails', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${env.RESEND_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    from: env.RESEND_FROM || 'Solaris Notes <noreply@solaris-sub.xyz>',
    to: [email],
    subject: `${code} is your sign-in code`,
    text: `Your verification code is: ${code} (expires in 10 minutes).`,
  }),
});

if (!resendRes.ok) {
  await env.DB.prepare('DELETE FROM email_otps WHERE id = ?').bind(id).run();
  return jsonResponse({ error: 'Failed to send verification email.' }, 502);
}
```

---

## 5. Five Real Production Pitfalls & Fixes

Most teams get this stack working locally in an afternoon, then hit friction on launch or during a domain migration. Here are the five issues that show up most often in production:

### 1. Turnstile fails with `Security check failed` right after a domain move
- **Symptom**: Everything worked on `notes.example.com`, but after moving to `example.com`, Turnstile widgets fail or `siteverify` returns `success: false`.
- **Cause**: Turnstile enforces strict hostname matching per widget; approving a subdomain does not automatically approve the apex domain.
- **Fix**: Open Cloudflare Dashboard -> **Turnstile** -> select your widget -> **Hostname Management**, and add the new apex domain. Changes propagate within a minute.

### 2. Migration succeeded locally, but production throws `no such table: comments`
- **Symptom**: `wrangler d1 execute` returned zero errors in your terminal, yet production API calls fail with HTTP 500.
- **Cause**: Wrangler v3+ targets the `--local` Miniflare simulator by default unless `--remote` is explicitly passed.
- **Fix**: Run `npx wrangler d1 execute <DB_NAME> --remote --command "SELECT name FROM sqlite_master WHERE type='table';"` to inspect production tables, then re-run your migration with `--remote`.

### 3. Google OAuth returns `redirect_uri_mismatch`
- **Symptom**: Clicking "Sign in with Google" fails immediately after binding a new custom domain.
- **Cause**: Your Functions dynamically construct `redirect_uri` from `new URL(request.url).origin`, while Google Cloud Console only lists the old subdomain.
- **Fix**: In Google Cloud Console -> **Credentials -> OAuth 2.0 Client ID**, add both the new **Authorized JavaScript origin** (`https://solaris-sub.xyz`) and **Authorized redirect URI** (`https://solaris-sub.xyz/api/auth/google/callback`). Keep the old entries during transition until 301 redirects are verified.

### 4. Resend OTP emails suddenly fail with HTTP 403/502 after changing nameservers
- **Symptom**: Email login breaks immediately after migrating DNS from Vercel or a registrar to Cloudflare.
- **Cause**: Resend's **DKIM (TXT)**, **SPF (TXT)**, and **send subdomain MX** records were not copied into the new DNS zone before switching NS records.
- **Fix**: Pre-populate every Resend DNS record in Cloudflare before cutting over nameservers, and verify with `dig TXT resend._domainkey.solaris-sub.xyz +short`.

### 5. Updated Pages environment variables do not take effect
- **Symptom**: You added `SESSION_SECRET` or `TURNSTILE_SECRET_KEY` in Cloudflare Pages settings, but Functions still read `undefined`.
- **Cause**: Environment variable and D1 binding updates in Cloudflare Pages only apply to subsequent deployments, not existing snapshots.
- **Fix**: Go to **Deployments** and trigger **Retry deployment** (or push a fresh commit) after changing any secret or binding.

---

## 6. Pre-Launch Verification Checklist

Before pointing live traffic to your new auth and comments stack, run one quick end-to-end smoke test:
1. Verify remote D1 tables and all four composite indexes exist via `wrangler d1 execute --remote`.
2. Confirm Production environment bindings include `DB`, a 32+ byte random `SESSION_SECRET`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY`, and `RESEND_FROM`.
3. Test in an incognito window: post a guest comment (confirm Turnstile passes and a second post within 20s returns HTTP 429), sign in via email OTP (confirm `Set-Cookie` carries `HttpOnly; SameSite=Lax; Secure`), and verify admin/author delete permissions.

With clean composite indexes and layered rate limits, this architecture gives indie sites and developer documentation a fast, self-owned interactive layer that scales comfortably inside free tiers.
