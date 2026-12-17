---
title: "Cloudflare Pages + D1 + Turnstile 零成本构建登录与防刷评论系统实战"
summary: "不依赖 Giscus、Disqus 或付费后端：基于 Cloudflare Pages Functions、D1 SQLite、Web Crypto HMAC Cookie、Resend 邮箱验证码与 Turnstile，从建表、鉴权到双层限流与生产踩坑完整拆解零成本评论与轻量登录架构。"
date: 2026-12-17
lang: zh
translationKey: cloudflare-pages-d1-turnstile-auth-comments
category: free-cloud
sourceType: original
tags:
  - "Cloudflare Pages"
  - "Cloudflare D1"
  - "Turnstile"
  - "全栈实战"
productCta: solaris-hub
takeaways:
  - "Cloudflare Pages Functions + D1 + Turnstile + Resend 免费层组合可在 $0/月 成本下支撑日均数万次读取的登录与评论系统，无需常驻服务器。"
  - "使用 Web Crypto API 实现无状态 HMAC-SHA256 HttpOnly Cookie，结合 Honeypot、Turnstile siteverify 与基于加盐 IP 哈希的 D1 限流，可低成本挡住绝大多数垃圾评论与验证码轰炸。"
  - "生产上线最容易踩的 5 个坑集中在：主域迁移后的 Turnstile Hostname 白名单、D1 远程迁移命令漏写 --remote、本地 HTTP 下 Secure Cookie 丢失、以及 Resend 发信域 DNS 记录未生效。"
cover: "/notes/cloudflare-pages-d1-turnstile-auth-comments/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0/月 · 免服务器 + 完整 SQL/鉴权/防刷代码"
---

很多独立开发者用 Astro、Next.js 或 Hugo 搭完静态站点后，很快会遇到同一个问题：**想加评论区和轻量用户登录（收藏文章、保存工具记录），但不想为了这点交互专门租一台 VPS 或维护传统数据库。**

常见替代方案各有明显短板：
- **Giscus / Utterances**：强依赖 GitHub 账号，普通非技术访客根本没法留言，且评论数据绑死在 GitHub Discussions；
- **Disqus**：免费版自带重型广告与追踪脚本，既拖慢首屏（LCP/TBT），又容易和 Google AdSense 抢位；
- **Supabase / Firebase**：免费层够用，但 Supabase 免费实例 7 天无活跃会自动休眠，冷启动与跨区延迟在轻量博客场景下体感偏重。

这篇文章结合本站（Solaris Notes）正在线上运行的真实架构，完整拆解如何用 **Cloudflare Pages Functions + D1（边缘 SQLite）+ Turnstile + Resend** 搭出一套 **$0/月、无需维护服务器、支持 Google OAuth + 邮箱 OTP + 游客防刷评论** 的生产级系统。所有代码均为精简后的可运行实现。

---

## 一、架构总览与方案对比

整套系统部署在同一个 Cloudflare Pages 项目下：静态页面由 Astro 构建到 `dist/`，动态 API 放在项目根目录的 `functions/api/` 中。Cloudflare Pages 在部署时会自动将 `functions/` 编译为边缘 Workers，与前端共享同一个域名，天然没有跨域（CORS）和第三方 Cookie 被拦截的问题。

```text
浏览器 (Astro 静态页)
  ├── GET  /api/comments?slug=...        → Pages Function → D1 (读取评论)
  ├── POST /api/comments                 → Honeypot + Turnstile + IP 限流 → D1 (写入评论)
  ├── POST /api/auth/email/send          → Turnstile + 频控 → D1 (存哈希 OTP) + Resend 发信
  ├── POST /api/auth/email/verify        → 校验哈希 + 签发 HMAC HttpOnly Cookie
  └── GET  /api/auth/google/{start,callback} → OAuth 2.0 换取用户信息 → 签发同款 Cookie
```

### 主流零成本评论/轻量后端方案对比

| 维度 | Cloudflare Pages + D1 + Turnstile | Giscus (GitHub Discussions) | Disqus 免费版 | Supabase 免费层 |
| :--- | :--- | :--- | :--- | :--- |
| **月度成本** | **$0**（免费配额内） | $0 | $0（含第三方广告） | $0（7 天无活跃暂停） |
| **访客门槛** | 游客可直接评论，也支持邮箱/Google 登录 | 必须有 GitHub 账号 | 需注册 Disqus 账号 | 需自建前端与鉴权 |
| **数据归属** | 完整 SQLite 表，随时 `wrangler d1 export` | 绑在 GitHub 仓库 | 托管在 Disqus | 独立 Postgres |
| **首屏性能影响** | 极低（按需 fetch JSON） | 中（iframe 加载） | 差（重型第三方 JS） | 低～中 |
| **防垃圾评论能力** | Turnstile + Honeypot + D1 双层频控 | 依赖 GitHub 风控 | 内置过滤 | 需自行集成验证码 |
| **适用场景** | 独立博客、工具站、SaaS 文档与轻量会员 | 纯开源项目文档 | 早期媒体站（不推荐） | 中大型多表业务应用 |

### 免费层配额与真实容量测算

以 Cloudflare、Turnstile 与 Resend 的公开免费配额计算，个人站或中小型工具站几乎不可能撞上限：

| 服务组件 | 免费层核心配额 | 换算为实际站点承载量 | 绑卡要求 |
| :--- | :--- | :--- | :--- |
| **Cloudflare Pages** | 无限静态请求、无限带宽；Functions 每日 **10 万次**请求 | 日均 2 万～3 万 PV 的评论读取与接口交互 | 免绑卡 |
| **Cloudflare D1** | 每日 **500 万行读取**、**10 万行写入**、总存储 **5 GB** | 每次读 100 条评论 ≈ 5 万次/天页面访问；10 万次写入远超博客评论量 | 免绑卡 |
| **Cloudflare Turnstile** | 免费档无限基础校验（受站点 Widget 数量限制） | 覆盖所有游客评论、OTP 发信与表单提交 | 免绑卡 |
| **Resend 邮件 API** | 每月 **3,000 封**、每日 **100 封** | 日均 100 次邮箱验证码登录，足够早期独立站 | 免绑卡 |

---

## 二、D1 数据库 Schema 与复合索引设计

D1 底层是 SQLite，按“扫描行数”计费与计算配额。**写不好索引，一次全表扫描就会白白吃掉大量 `rows_read`。** 因此建表时必须围绕核心查询路径建立复合索引。

新建 `migrations/0001_init.sql`：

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

-- 按邮箱与 IP 两个维度做时间倒序索引，用于 60 秒冷却与每小时频控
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

-- 文章评论列表查询与按 IP 限流查询都走索引覆盖
CREATE INDEX IF NOT EXISTS idx_comments_slug_status_created
  ON comments (note_slug, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_ip_created
  ON comments (ip_hash, created_at DESC);
```

### 创建数据库并执行迁移

```bash
# 1. 创建 D1 数据库（记下返回的 database_id）
npx wrangler d1 create my-notes-db

# 2. 本地开发库执行迁移
npx wrangler d1 execute my-notes-db --local --file=./migrations/0001_init.sql

# 3. 生产远程库执行迁移（切记带 --remote）
npx wrangler d1 execute my-notes-db --remote --file=./migrations/0001_init.sql
```

在 Cloudflare Pages 控制台的 **Settings → Functions → D1 database bindings** 中，把变量名绑定为 `DB`，代码里即可通过 `env.DB` 直接操作。

**隐私设计要点**：表里不存明文 IP，而是存 `SHA-256(SESSION_SECRET + ":" + CF-Connecting-IP)` 的单向哈希 `ip_hash`。这样既能精准做 IP 限流，又不会在数据库泄露或导出时暴露访客真实 IP，更容易满足隐私政策合规要求。

---

## 三、零依赖 Web Crypto HMAC 会话与 Turnstile 校验

Cloudflare Workers / Pages Functions 运行在 V8 Isolate 中，支持标准 **Web Crypto API**，不需要引入沉重的 `jsonwebtoken` 或 Node.js `crypto` polyfill。

在 `functions/_lib/auth.js` 中封装核心工具：

```javascript
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const SESSION_COOKIE_NAME = 'sn_session';
export const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30 天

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

// 常量时间比较，避免签名校验时序侧信道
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
  if (!secret) return true; // 本地未配置密钥时放行，生产务必配置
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

这里有三个工程细节值得注意：
1. **`SameSite=Lax` 而非 `Strict`**：如果你接入了 Google OAuth 回调，从 `accounts.google.com` 重定向回本站时，`Strict` 会导致浏览器不携带 state Cookie，直接触发 CSRF 校验失败；`Lax` 既防御常规跨站 POST，又兼容顶层 GET 跳转。
2. **动态判断 `isHttps`**：本地 `wrangler pages dev` 默认走 `http://localhost:8788`，如果写死 `Secure`，浏览器会静默丢弃 Cookie，导致本地死活登不上。
3. **Turnstile 必须传 `remoteip`**：Cloudflare 边缘会自动在请求头注入真实的 `CF-Connecting-IP`，传给 `siteverify` 能显著提高人机识别准确率。

---

## 四、防刷评论 API 与 Resend 邮箱 OTP 限流实现

### 1. 评论接口：四层防刷（Honeypot + Turnstile + 冷却 + 小时上限）

在 `functions/api/comments.js` 中，区分“已登录用户”和“游客”采取差异化门槛：登录用户免重复过验证码，游客必须过 Turnstile，且两者都受 IP 哈希冷却与小时配额约束。

```javascript
export async function onRequestPost({ request, env }) {
  const payload = await request.json().catch(() => null);
  if (!payload) return jsonResponse({ error: 'Invalid JSON' }, 400);

  // 第 1 层：Honeypot 蜜罐字段（前端用 CSS 隐藏，正常人不会填）
  if (payload.website) return jsonResponse({ error: 'Spam rejected.' }, 400);

  const slug = String(payload.slug || '').trim();
  const body = String(payload.body || '').trim();
  if (!/^[a-z0-9-]{2,80}$/.test(slug) || body.length < 2 || body.length > 2000) {
    return jsonResponse({ error: 'Invalid slug or comment length.' }, 400);
  }

  const currentUser = await getCurrentUser(request, env);
  let authorName = currentUser?.name || String(payload.guestName || '').trim();
  const isGuest = currentUser ? 0 : 1;

  // 第 2 层：游客强制 Turnstile 服务端二次校验
  if (isGuest) {
    if (!authorName || authorName.length > 32) {
      return jsonResponse({ error: 'Guest nickname must be 1-32 chars.' }, 400);
    }
    const ok = await verifyTurnstile(payload.turnstileToken, request, env);
    if (!ok) return jsonResponse({ error: 'Security check failed.' }, 400);
  }

  // 第 3 & 4 层：按加盐 IP 哈希做冷却时间 + 每小时上限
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

### 2. Resend 邮箱 OTP：防额度被刷爆的关键细节

Resend 免费层每天 100 封的额度如果被恶意脚本扫一次，1 分钟就会耗尽。`functions/api/auth/email/send.js` 必须做三件事：
1. **先验 Turnstile，再查库，最后调 Resend**：绝不让未通过人机校验的请求触达发信 API；
2. **邮箱 + IP 双维度限流**：同一邮箱 60 秒内限 1 次、每小时限 5 次；同一 IP 每小时限 8 次；
3. **只存哈希不存明文 + 失败回滚**：验证码用 `SHA-256(SESSION_SECRET:email:code)` 存入 `email_otps`，若 Resend 返回非 2xx，立即 `DELETE` 该条记录，避免用户被白白锁住 60 秒冷却期。

```javascript
const code = randomOtpCode(); // crypto.getRandomValues 生成 6 位数字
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

## 五、生产上线 5 大常见踩坑与排查方案

这一套架构在本地跑通往往只需半天，但真正上线（尤其是迁移主域时）最容易卡在以下 5 个具体问题：

### 1. 切换主域后 Turnstile 全线报 `Security check failed`
- **现象**：从 `notes.example.com` 切到 `example.com` 后，前端 Turnstile 小组件不渲染或提交一直 400。
- **根因**：Cloudflare Turnstile 的 Widget 严格校验域名白名单，旧子域通过不代表根域自动放行。
- **排查与修复**：登录 Cloudflare Dashboard → **Turnstile** → 选中对应 Widget → **Settings → Hostname Management**，把新根域（如 `solaris-sub.xyz`）加入白名单，通常 1 分钟内生效。

### 2. `wrangler d1 execute` 执行成功但线上报 `no such table: comments`
- **现象**：明明在终端跑过迁移脚本，部署到 Cloudflare Pages 后 `/api/comments` 却报 500。
- **根因**：Wrangler v3+ 默认对 `--local` 本地模拟器执行 SQL，不加 `--remote` 不会改动线上 D1 实例。
- **排查与修复**：执行 `npx wrangler d1 execute <DB_NAME> --remote --command "SELECT name FROM sqlite_master WHERE type='table';"` 核对线上表清单，确认缺失后补跑带 `--remote` 的迁移命令。

### 3. Google OAuth 回调报 `redirect_uri_mismatch`
- **现象**：切主域后点击“Google 登录”直接被 Google 拦截。
- **根因**：`functions/api/auth/google/start.js` 通常基于 `new URL(request.url).origin` 动态拼接 `redirect_uri`，而 Google Cloud Console 仍只填了旧域名。
- **排查与修复**：在 Google Cloud Console → **APIs & Services → Credentials → OAuth 2.0 Client ID** 中，同时把新域名加入 **Authorized JavaScript origins**（`https://solaris-sub.xyz`）和 **Authorized redirect URIs**（`https://solaris-sub.xyz/api/auth/google/callback`）。迁移过渡期内保留旧域名，确认 301 重定向生效后再清理。

### 4. Resend 切 DNS 后突然发不出验证码（HTTP 403 / 502）
- **现象**：把域名 NS 从 Vercel / 域名商迁到 Cloudflare 后，邮箱登录报错。
- **根因**：切换 Nameserver 时漏搬了 Resend 的 **DKIM（TXT）**、**SPF（TXT）** 和 **send 子域 MX** 记录，导致 Resend 验证状态退回未验证。
- **排查与修复**：迁移 NS 之前，先在目标 DNS 面板把 Resend 所需全部 TXT/MX 记录预填完毕，再用 `dig TXT resend._domainkey.solaris-sub.xyz +short` 验证解析后再切 NS。

### 5. Pages Functions 环境变量改完没生效
- **现象**：在 Cloudflare Pages 控制台刚填完 `SESSION_SECRET` 或 `TURNSTILE_SECRET_KEY`，刷新页面接口依然读到空值。
- **根因**：Cloudflare Pages 的环境变量与 D1 Binding 变更**不会热更新到已部署的旧快照**。
- **排查与修复**：保存环境变量后，必须进入 **Deployments** 触发一次 **Retry deployment**（或推一次新 commit），新绑定才会注入到运行时 `env` 中。

---

## 六、上线前核对清单

部署到生产环境前，建议按顺序跑一遍最小验证闭环：
1. **建表验证**：远程 D1 确认存在 `users`、`email_otps`、`comments` 表及全部复合索引；
2. **环境变量**：Pages Production 环境已配置 `DB` 绑定、`SESSION_SECRET`（建议 32 字节以上随机串）、`TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`、`RESEND_API_KEY`、`RESEND_FROM`；
3. **端到端冒烟**：用无痕窗口分别测试一次游客评论（确认 Turnstile 校验与 20 秒冷却触发 429）、一次邮箱 OTP 登录（确认收到邮件且 `Set-Cookie` 包含 `HttpOnly; SameSite=Lax; Secure`），以及管理员删除评论权限。

只要配额和索引设计合理，这套架构可以在零服务器运维、$0 月度账单的前提下，稳定承接绝大多数独立博客、文档站和开发者工具站的交互需求。
