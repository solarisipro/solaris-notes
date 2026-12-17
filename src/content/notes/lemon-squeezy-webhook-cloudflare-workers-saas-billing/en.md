---
title: "Serverless SaaS Billing & License Validation with Lemon Squeezy Webhooks and Cloudflare Workers"
summary: "Skip VPS upkeep and global sales-tax headaches. Pair Lemon Squeezy as Merchant of Record with Cloudflare Workers and D1 SQLite for raw-body HMAC-SHA256 webhook verification, idempotent event deduplication, subscription state sync, and License Key validation."
date: 2026-12-17
lang: en
translationKey: lemon-squeezy-webhook-cloudflare-workers-saas-billing
category: free-cloud
sourceType: original
tags:
  - "Lemon Squeezy"
  - "Cloudflare Workers"
  - "SaaS Billing"
  - "Cloudflare D1"
productCta: cultucore
takeaways:
  - "Using Lemon Squeezy as Merchant of Record offloads global VAT/sales tax and invoicing, while Cloudflare Workers + D1 runs the entire webhook and entitlement backend at $0 fixed server cost."
  - "Always verify X-Signature with Web Crypto HMAC-SHA256 against the raw request.text() body and deduplicate deliveries in a D1 webhook_events table so retries never double-grant entitlements."
  - "Avoid the five biggest billing bugs: parsing JSON before signature verification, mixing Test and Live signing secrets, revoking cancelled subscriptions before ends_at, blocking webhook responses with slow side effects, and forgetting order_refunded."
cover: "/notes/lemon-squeezy-webhook-cloudflare-workers-saas-billing/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0 Server Cost · Runnable Webhook, D1 & License Code"
---

When indie developers ship a global SaaS app, desktop utility, or Chrome extension, redirecting users to checkout is the easy part. The hard parts are **cross-border tax compliance (EU VAT and US state sales tax)** and **bulletproof post-payment synchronization**—handling retries, cancellations, refunds, and license checks without spinning up a dedicated billing server.

Combining **Lemon Squeezy** (as Merchant of Record) with **Cloudflare Workers + D1 SQLite** eliminates fixed infrastructure costs while giving you full SQL control over user entitlements. Below is the complete production blueprint: idempotent D1 schema, Web Crypto signature verification, state-machine sync, License Key validation, and five real-world pitfalls.

---

## 1. Global SaaS Billing Stack Comparison

| Dimension | Lemon Squeezy + Workers/D1 | Direct Stripe Integration | Manual Keys / Payment Links |
| :--- | :--- | :--- | :--- |
| **Tax & Invoicing** | **Handled globally by MoR** | DIY filing or paid Stripe Tax | Manual / none |
| **Fixed Infra Cost** | **$0/mo** (Cloudflare free tier) | Depends on backend hosting | $0 |
| **Transaction Fee** | ~5% + $0.50 (includes MoR tax) | ~2.9% + $0.30 (+ cross-border/tax) | Varies |
| **Built-in License Keys** | **Native** (activation & limits) | Build your own service | Manual delivery |
| **Best Fit** | Solo devs, global SaaS, browser extensions | Funded teams with tax counsel | First <10 validation sales |

---

## 2. D1 Schema: Idempotent Event Log & Entitlements

Lemon Squeezy retries webhooks with exponential backoff whenever your endpoint times out or returns a non-2xx status. Without database-level deduplication, a transient network blip can trigger duplicate credit grants or corrupted state.

Create `migrations/0002_billing.sql`:

```sql
-- 1. Idempotency log: primary key prevents duplicate processing on webhook retries
CREATE TABLE IF NOT EXISTS webhook_events (
  event_key TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  received_at TEXT NOT NULL
);

-- 2. Unified entitlements table for one-time orders and recurring subscriptions
CREATE TABLE IF NOT EXISTS entitlements (
  id TEXT PRIMARY KEY,
  customer_email TEXT NOT NULL,
  user_id TEXT,
  ls_order_id TEXT,
  ls_subscription_id TEXT UNIQUE,
  product_slug TEXT NOT NULL,
  plan_tier TEXT NOT NULL DEFAULT 'pro',
  status TEXT NOT NULL, -- active | past_due | cancelled | expired | refunded
  renews_at TEXT,
  ends_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entitlements_email
  ON entitlements (customer_email, status);

CREATE INDEX IF NOT EXISTS idx_entitlements_order
  ON entitlements (ls_order_id);
```

Apply the migration to your remote D1 instance (always include `--remote`):

```bash
npx wrangler d1 execute my-saas-db --remote --file=./migrations/0002_billing.sql
```

---

## 3. Raw-Body HMAC-SHA256 Verification & Webhook Worker

Lemon Squeezy sends an `X-Signature` header containing the hex-encoded **HMAC-SHA256** digest of the **raw request body** signed with your Webhook Signing Secret.

**Never call `await request.json()` and re-stringify before verifying the signature.** Any whitespace or key-order difference invalidates the HMAC. Always read `rawBody = await request.text()` first, verify the signature in constant time, and only then parse JSON.

```javascript
const encoder = new TextEncoder();

function timingSafeHexEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyLemonSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
  return timingSafeHexEqual(expectedHex, signatureHeader.trim().toLowerCase());
}

function mapSubscriptionStatus(lsStatus) {
  switch (lsStatus) {
    case 'active':
    case 'on_trial':
      return 'active';
    case 'past_due':
    case 'unpaid':
      return 'past_due';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'expired';
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/api/webhooks/lemonsqueezy') {
      return new Response('Not Found', { status: 404 });
    }

    // 1. Read raw body and verify HMAC-SHA256 signature
    const rawBody = await request.text();
    const signature = request.headers.get('X-Signature') || '';
    const valid = await verifyLemonSignature(rawBody, signature, env.LEMON_WEBHOOK_SECRET);
    if (!valid) {
      return new Response('Invalid signature', { status: 401 });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return new Response('Invalid JSON', { status: 400 });
    }

    const eventName = payload?.meta?.event_name || '';
    const resourceId = String(payload?.data?.id || '');
    const attrs = payload?.data?.attributes || {};
    const updatedAt = String(attrs.updated_at || attrs.created_at || new Date().toISOString());
    const eventKey = `${eventName}:${resourceId}:${updatedAt}`;

    // 2. Database-level idempotency check
    const dedup = await env.DB.prepare(
      'INSERT OR IGNORE INTO webhook_events (event_key, event_name, resource_id, received_at) VALUES (?, ?, ?, ?)',
    )
      .bind(eventKey, eventName, resourceId, new Date().toISOString())
      .run();

    if ((dedup.meta?.changes || 0) === 0) {
      return Response.json({ ok: true, deduplicated: true });
    }

    // 3. Apply state transition
    const email = String(attrs.user_email || '').trim().toLowerCase();
    const customUserId = payload?.meta?.custom_data?.user_id || null;
    const productSlug = String(payload?.meta?.custom_data?.product_slug || attrs.product_name || 'default');
    const now = new Date().toISOString();

    if (eventName === 'order_created' && attrs.status === 'paid') {
      await env.DB.prepare(
        `INSERT INTO entitlements (id, customer_email, user_id, ls_order_id, product_slug, plan_tier, status, updated_at)
         VALUES (?, ?, ?, ?, ?, 'lifetime', 'active', ?)
         ON CONFLICT(id) DO UPDATE SET status = 'active', updated_at = excluded.updated_at`,
      )
        .bind(`ord_${resourceId}`, email, customUserId, resourceId, productSlug, now)
        .run();
    } else if (eventName === 'order_refunded') {
      await env.DB.prepare(
        `UPDATE entitlements SET status = 'refunded', updated_at = ? WHERE ls_order_id = ?`,
      )
        .bind(now, resourceId)
        .run();
    } else if (
      eventName === 'subscription_created' ||
      eventName === 'subscription_updated' ||
      eventName === 'subscription_cancelled' ||
      eventName === 'subscription_expired'
    ) {
      const nextStatus = mapSubscriptionStatus(attrs.status);
      await env.DB.prepare(
        `INSERT INTO entitlements
          (id, customer_email, user_id, ls_subscription_id, product_slug, plan_tier, status, renews_at, ends_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pro', ?, ?, ?, ?)
         ON CONFLICT(ls_subscription_id) DO UPDATE SET
           status = excluded.status,
           renews_at = excluded.renews_at,
           ends_at = excluded.ends_at,
           updated_at = excluded.updated_at`,
      )
        .bind(
          `sub_${resourceId}`,
          email,
          customUserId,
          resourceId,
          productSlug,
          nextStatus,
          attrs.renews_at || null,
          attrs.ends_at || null,
          now,
        )
        .run();
    }

    return Response.json({ ok: true, event: eventName });
  },
};
```

---

## 4. License Key Validation Endpoint for Extensions & Desktop Apps

For one-time developer kits or Chrome extensions, wrap Lemon Squeezy's License API behind a thin Worker route so your client never depends directly on upstream schema changes:

```javascript
export async function verifyLicenseKey(licenseKey, instanceName) {
  const res = await fetch('https://api.lemonsqueezy.com/v1/licenses/validate', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      license_key: licenseKey.trim(),
      ...(instanceName ? { instance_name: instanceName } : {}),
    }),
  });
  if (!res.ok) return { valid: false, reason: `http_${res.status}` };
  const data = await res.json();
  return {
    valid: Boolean(data?.valid && data?.license_key?.status === 'active'),
    status: data?.license_key?.status || 'unknown',
    activationUsage: data?.license_key?.activation_usage || 0,
    activationLimit: data?.license_key?.activation_limit || 0,
  };
}
```

Once verified, issue a short-lived signed offline token (24–72 hours) so clients do not hit the validation endpoint on every page load while still revoking refunded licenses automatically within a few days.

---

## 5. Five Real Production Pitfalls & Fixes

### 1. `X-Signature` always fails with HTTP 401
- **Cause**: A framework middleware already consumed and re-serialized the JSON body, or you pasted the Test Mode signing secret into your Live Worker environment.
- **Fix**: Read `await request.text()` before any middleware touches the stream, and verify that Test Mode vs. Live Mode secrets match the Lemon Squeezy dashboard toggle.

### 2. Checkout email does not match the signed-in user's account email
- **Symptom**: Users sign in with Gmail, then pay with Apple Pay using an iCloud address—your webhook cannot link the purchase.
- **Fix**: Append `?checkout[custom][user_id]=usr_xxx` when generating checkout URLs so `meta.custom_data.user_id` links directly to the user record, falling back to `customer_email` only for guest purchases.

### 3. Revoking access immediately on `subscription_cancelled`
- **Cause**: Customers who cancel auto-renewal mid-cycle have already paid through `ends_at`. Locking them out immediately triggers support tickets and chargebacks.
- **Fix**: Grant access whenever `status === 'active'` OR (`status === 'cancelled'` AND `ends_at > now`). Let `subscription_expired` handle final revocation.

### 4. Slow side effects causing webhook timeouts and replay storms
- **Cause**: Sending transactional emails or calling third-party CRMs synchronously inside the webhook handler delays the `200 OK` response.
- **Fix**: Persist the D1 state change, return `200 OK` immediately, and offload non-critical work (welcome emails, Discord/Slack alerts) to `ctx.waitUntil(...)`.

### 5. Forgetting to subscribe to `order_refunded`
- **Symptom**: Refunded customers keep lifetime Pro access indefinitely.
- **Fix**: Explicitly subscribe to `order_refunded`, `subscription_expired`, and `subscription_payment_failed` in Lemon Squeezy's webhook settings so access revocation is fully automated.

---

## 6. Pre-Launch Smoke Test in Test Mode

Before switching to Live Mode, verify three transitions in Lemon Squeezy Test Mode:
1. Complete one test checkout and confirm rows appear in both `webhook_events` and `entitlements`.
2. Click **Resend** on that delivery in the Lemon Squeezy webhook log and confirm your Worker returns `{"ok": true, "deduplicated": true}` without altering entitlement state.
3. Issue a test refund and verify `entitlements.status` flips to `refunded` automatically.
