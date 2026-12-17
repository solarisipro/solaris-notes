---
title: "Lemon Squeezy Webhook + Cloudflare Workers 零服务器接入 SaaS 支付与 License 校验"
summary: "不租 VPS、不碰复杂税务合规：用 Lemon Squeezy（Merchant of Record）搭配 Cloudflare Workers 与 D1 SQLite，完整实现原始请求体 HMAC-SHA256 验签、幂等事件去重、订阅状态机同步与 License Key 实时校验。"
date: 2026-12-17
lang: zh
translationKey: lemon-squeezy-webhook-cloudflare-workers-saas-billing
category: free-cloud
sourceType: original
tags:
  - "Lemon Squeezy"
  - "Cloudflare Workers"
  - "SaaS 支付"
  - "Cloudflare D1"
productCta: cultucore
takeaways:
  - "独立开发者面向全球收款时，Lemon Squeezy 作为 Merchant of Record 自动代扣 VAT/销售税并开具发票，搭配 Cloudflare Workers + D1 可实现 $0 固定服务器成本的完整支付闭环。"
  - "Webhook 验签必须对原始 request.text() 做 Web Crypto HMAC-SHA256 常量时间比对，并在 D1 中通过 webhook_events 唯一主键实现幂等去重，防止重放导致重复开通或误扣配额。"
  - "生产上线最容易踩的坑集中在：框架提前解析 JSON 导致 X-Signature 验签失败、测试模式与正式模式 Signing Secret 混用、Webhook 超时触发连续重试，以及忽略 order_refunded 导致退款后权限未回收。"
cover: "/notes/lemon-squeezy-webhook-cloudflare-workers-saas-billing/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0 服务器成本 · 完整 Webhook 验签/幂等/License 代码"
---

对于面向全球用户的独立软件、浏览器插件或轻量 SaaS，收款最耗精力的往往不是前端跳结账页，而是后面两件事：**全球税务合规（EU VAT / 美国各州销售税）**，以及**支付回调之后的权限同步、退款回收与 License 校验**。

用 **Lemon Squeezy（Merchant of Record，法定交易记录商）** 解决税务与收单，再用 **Cloudflare Workers + D1 SQLite** 承接 Webhook 和 License 校验 API，是目前独立开发者维护成本最低的生产级方案：零常驻服务器、边缘低延迟、按成交抽佣无固定月租。本文给出可直接落地的建表 SQL、Web Crypto 验签代码、幂等状态机以及 5 个生产排坑方案。

---

## 一、全球 SaaS 收款方案横向对比

| 维度 | Lemon Squeezy + Workers/D1 | Stripe 直接接入 | 手动发卡 / 外链收款 |
| :--- | :--- | :--- | :--- |
| **税务与发票合规** | **平台代扣全球 VAT/销售税（MoR）** | 需自行申报或额外付费开 Stripe Tax | 无自动化合规 |
| **固定服务器月费** | **$0**（Cloudflare 免费层内） | 取决于自建后端 | $0 |
| **交易费率参考** | 约 5% + $0.50（含 MoR 税务处理） | 约 2.9% + $0.30（不含跨境/税务加费） | 视渠道而定 |
| **内置 License Key** | **原生支持**（激活/停用/配额管理） | 需自行设计与发码 | 人工手动发放 |
| **适用场景** | 个人开发者、海外 SaaS、桌面软件、Chrome 插件 | 已有实体公司与税务代理的中大型团队 | 早期 10 单以内人工验证 |

---

## 二、D1 幂等事件表与授权状态表设计

Lemon Squeezy 在网络抖动或你的接口未在超时内返回 `2xx` 时，会按指数退避多次重投同一个 Webhook。如果直接把“收到 `order_created` 就给用户加 1000 积分”写成非幂等逻辑，一次超时重试就会双倍发权益。

核心原则是：**用独立 `webhook_events` 表记录唯一事件指纹，利用 SQLite `INSERT OR IGNORE` 与 `changes === 0` 在数据库层拦截重复事件。**

新建 `migrations/0002_billing.sql`：

```sql
-- 1. 幂等事件去重表：event_key 由 event_name + 资源 ID + updated_at 组成
CREATE TABLE IF NOT EXISTS webhook_events (
  event_key TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  received_at TEXT NOT NULL
);

-- 2. 用户订阅与一次性购买授权表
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

执行远程迁移（务必带 `--remote`）：

```bash
npx wrangler d1 execute my-saas-db --remote --file=./migrations/0002_billing.sql
```

---

## 三、原始 Body 验签与幂等 Webhook Worker 实现

Lemon Squeezy 会在每个 Webhook 请求头中携带 `X-Signature`，值为 **原始请求体（Raw Body）** 与你在后台配置的 **Signing Secret** 计算出的十六进制 `HMAC-SHA256`。

**绝对不能先 `await request.json()` 再 `JSON.stringify()` 验签**——只要空格、字段顺序或转义字符有一字节差异，签名就会永久校验失败。正确做法是先 `const rawBody = await request.text()` 验签，通过后再 `JSON.parse(rawBody)`。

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

    // 1. 读取原始文本并做 HMAC-SHA256 验签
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

    // 2. 数据库层幂等去重
    const dedup = await env.DB.prepare(
      'INSERT OR IGNORE INTO webhook_events (event_key, event_name, resource_id, received_at) VALUES (?, ?, ?, ?)',
    )
      .bind(eventKey, eventName, resourceId, new Date().toISOString())
      .run();

    if ((dedup.meta?.changes || 0) === 0) {
      return Response.json({ ok: true, deduplicated: true });
    }

    // 3. 按事件类型推进状态机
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

## 四、桌面软件 / Chrome 插件的 License Key 校验端点

如果你卖的是一次性源码工具或浏览器扩展，可以直接复用 Lemon Squeezy 官方 **License API**，并在 Workers 中包一层代理校验接口，避免把业务逻辑直接暴露在客户端：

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

客户端每次启动不需要高频打官方 API：可在 Workers 验证通过后签发一张有效期 24–72 小时的短周期 HMAC 离线凭证，既减少上游调用延迟，又能在退款或吊销后于 1–3 天内自动失效。

---

## 五、生产上线 5 大常见踩坑与排查方案

### 1. `X-Signature` 永远返回 401
- **根因**：在中间件（如 Hono / Express / Astro middleware）里提前调用了 `req.json()`，或者重新序列化后再算 HMAC；另一个高频原因是把 Test Mode 的 Signing Secret 填到了 Production 环境变量里。
- **排查**：在 Worker 第一行先读取 `rawBody = await request.text()`，核对 Lemon Squeezy 后台右上角是否切换到了正确的 Live / Test 模式。

### 2. 结账时漏传 `custom_data`，导致付款邮箱和站点登录邮箱对不上
- **现象**：用户用 A 邮箱登录你的网站，结账时 Apple Pay 自动填了 B 邮箱，Webhook 找不到对应账号。
- **修复**：生成结账链接时通过 URL 参数显式透传 `checkout[custom][user_id]=usr_xxx`（切记只传内部用户 ID，后端结合 `user_id` 优先匹配，其次再按 `customer_email` 兜底）。

### 3. `subscription_cancelled` 立刻停用功能引发客诉
- **根因**：用户在计费周期刚过 3 天时点了“取消自动续订”，Lemon Squeezy 发出 `subscription_cancelled`，但用户其实已付完整个月费。
- **修复**：鉴权判断是否有权使用时，不仅看 `status === 'active'`，对 `status === 'cancelled'` 的记录同时放行至 `ends_at > now` 为止，真正到期时由 `subscription_expired` 关闭权限。

### 4. Webhook 里同步发邮件/调外部 API 导致超时重放
- **现象**：处理耗时超过 Lemon Squeezy 的等待阈值，触发连续重试。
- **修复**：Webhook 入口只做“验签 + 写 D1 状态”并立即返回 `200 OK`；欢迎邮件、Slack 通知等非关键副作用放进 `ctx.waitUntil(...)` 异步执行。

### 5. 忘记订阅 `order_refunded` 事件
- **现象**：后台通过退款后，用户依然永久保留 Pro 权限或有效状态。
- **修复**：在 Lemon Squeezy Webhook 配置里务必勾选 `order_refunded`、`subscription_expired` 与 `subscription_payment_failed`，保证权限状态机双向闭环。

---

## 六、上线前最小冒烟测试

切入 Live Mode 之前，在 Lemon Squeezy Test Mode 跑一遍完整生命周期即可覆盖 90% 的边界：
1. 用测试卡下单一次，核对 `webhook_events` 与 `entitlements` 正确落库；
2. 在 Lemon Squeezy Webhook 日志页手动点击 **Resend** 重放同一事件，确认返回 `{"ok": true, "deduplicated": true}` 且权益未重复累加；
3. 在后台执行一次测试退款，确认 `entitlements.status` 自动变为 `refunded`。


---

## 七、服务端生成带 `custom_data` 的结账链接与权限查询接口

为了避免前文提到的“Apple Pay 邮箱与站内登录邮箱不一致”问题，推荐在业务后端（同样跑在 Cloudflare Pages Functions 上）动态拼装结账链接，把已登录用户的内部 `user_id` 与产品标识一起写入 `checkout[custom]` 参数；在用户打开应用时，则通过单条索引查询实时判断当前是否拥有有效权益：

```javascript
// 1. 生成绑定当前登录用户的 Lemon Squeezy 结账 URL
export function buildCheckoutUrl(baseCheckoutUrl, user, productSlug) {
  const url = new URL(baseCheckoutUrl);
  url.searchParams.set('checkout[email]', user.email);
  url.searchParams.set('checkout[custom][user_id]', user.id);
  url.searchParams.set('checkout[custom][product_slug]', productSlug);
  url.searchParams.set('embed', '1');
  return url.toString();
}

// 2. 运行时权限判定：兼容 cancelled 但尚未过 ends_at 的已付费周期
export async function hasActiveEntitlement(env, user, productSlug) {
  const nowIso = new Date().toISOString();
  const row = await env.DB.prepare(
    `SELECT status, ends_at FROM entitlements
     WHERE (user_id = ? OR customer_email = ?) AND product_slug = ?
     ORDER BY updated_at DESC LIMIT 1`,
  )
    .bind(user.id, user.email.toLowerCase(), productSlug)
    .first();

  if (!row) return false;
  if (row.status === 'active') return true;
  if (row.status === 'cancelled' && row.ends_at && row.ends_at > nowIso) return true;
  return false;
}
```

对于订阅类用户，还可以直接读取 Lemon Squeezy 订阅对象里的 `urls.customer_portal` 链接，放到个人中心的“管理账单与发票”按钮里。用户自助换卡、下载 PDF 税务发票或取消续订全部由 Lemon Squeezy 托管，你的后端无需额外编写任何账单页面代码。
