---
title: "零基础手把手接入 Google 登录：新版 GCP Auth Platform + Cloudflare Pages 完整保姆级教程"
summary: "从新版 Google Auth Platform 4 个配置页面、发布正式版避坑、零 SDK Cloudflare Pages Functions 后端代码，到 wrangler 安全写密钥与上线 3 步验收——小白照着做一遍就跑通。"
date: 2026-12-11
lang: zh
translationKey: google-oauth-login-step-by-step-guide
category: indie-dev
sourceType: original
tags:
  - "Google 登录"
  - "OAuth 2.0"
  - "Cloudflare Pages"
cover: "/notes/google-oauth-login-step-by-step-guide/cover-zh.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "仅申请 openid email profile 基础权限时，Google 登录完全免费（$0）、免绑卡，点发布应用即可正式对外开放，无需等待人工审核。"
  - "新版 GCP 控制台「发布应用」按钮灰掉，99% 是因为品牌塑造页没填应用首页、隐私政策或服务条款 URL。"
  - "Cloudflare Pages 写入 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET 后不会热更新，必须重跑一次部署；命令行写密钥务必用 printf '%s' 防末尾多出换行符。"
slides:
  - src: "/notes/google-oauth-login-step-by-step-guide/cover-zh.png"
    caption: "零基础一次跑通 Google 登录全景图"
  - src: "/notes/google-oauth-login-step-by-step-guide/slide-2-zh.png"
    caption: "GCP 新版 4 页配置与 Cloudflare 写入要点"
  - src: "/notes/google-oauth-login-step-by-step-guide/slide-3-zh.png"
    caption: "上线 3 步验收与 8 个高频报错速查"
---

很多独立开发者卡在网站会员系统第一步：**「怎么把 Google 一键登录接到自己的站点里？」**

网上旧教程大多还在讲老版控制台菜单，一打开 Google Cloud Console 却发现界面早就改成了全新的 **Google Auth Platform**；再加上如果“品牌页链接没填全”，“发布应用”按钮直接灰掉点不动；写完密钥忘了重部署，接口又一直报未配置。

这篇教程就是把我们在生产站从零跑通的全流程拆成**傻瓜级照抄步骤**：**零第三方 SDK、全部使用标准 Web API**，哪怕你第一次接触 OAuth 2.0 和 Cloudflare Pages，照着从上到下做一遍就能成功。

---

## 一、先花 1 分钟看懂原理与费用

### 1. 要花钱吗？要审核吗？
- **费用：$0（完全免费）**。使用 Google OAuth 2.0 授权登录不需要开通付费结算，也不用绑定信用卡。
- **审核：免人工审核**。只要你只申请最基础的三个权限（`openid`、`email`、`profile`，用来拿用户邮箱、昵称和头像），点击「发布应用」后会**秒变正式版**，全世界任何 Google 账号都能直接登录，不需要录制演示视频提交 Google 审核。

### 2. 登录到底是怎么流转的？（Authorization Code Flow）

Google 登录并不是“前端弹窗拿个邮箱完事”，标准安全流程共有 5 步闭环：

```text
[用户浏览器]
   │ 1. 点击「使用 Google 登录」→ 访问 /api/auth/google/start
   ▼
[你的服务端 /start]
   │ 2. 生成随机 nonce，用 SESSION_SECRET 签名存进 HttpOnly Cookie (sn_oauth_state)
   │    返回 302 重定向到 accounts.google.com/o/oauth2/v2/auth
   ▼
[Google 授权页]
   │ 3. 用户点确认授权 → Google 302 跳回 /api/auth/google/callback?code=...&state=...
   ▼
[你的服务端 /callback]
   │ 4. 校验 URL 的 state 与 Cookie 签名一致（防 CSRF 伪造）
   │    服务端后台拿 code + Client Secret 向 oauth2.googleapis.com 换 access_token
   │    再拿 access_token 向 openidconnect.googleapis.com 拉取已验证邮箱与头像
   ▼
[写入数据库 + 登录完成]
   │ 5. 写入/更新用户表，签发 30 天 HttpOnly 登录 Cookie，跳回用户刚才看的页面
```

记住这个核心原则：**`Client Secret` 永远只留在你的服务端环境变量里，绝对不能出现在前端代码或 Git 仓库中。**

---

## 二、动手前准备清单（缺一不可）

开始点控制台之前，先确认手头有这 4 样东西：

1. **已绑定自定义域名的 HTTPS 网站**（本文以 `https://your-site.com` 为例，本地调试可另加 `http://localhost:8788`）。
2. **三个可公网正常访问（HTTP 200）的网页链接**（**极其关键，后面决定你能不能点亮「发布应用」按钮**）：
   - 应用首页：`https://your-site.com`
   - 隐私权政策页：`https://your-site.com/privacy.html`（若主站已有统一隐私页，同根域或子域地址也可）
   - 服务条款页：`https://your-site.com/terms.html`
3. **一个 Google 账号**（用来登录 Google Cloud Console）。
4. **一个目标服务端运行环境**（本文使用零冷启动、免费额度极高的 **Cloudflare Pages Functions**，这套思路放到 Vercel / Node / Workers 也完全通用）。

---

## 三、第一步：在 GCP 新版控制台（Google Auth Platform）逐页照填

打开 Google Cloud Console，先新建一个项目或选中已有项目（假设你的项目 ID 是 `your-project-id`）。下面按新版 **Google Auth Platform** 左侧菜单从上到下的 **4 个页面**逐项照填。

### 页面 1：概览（`/auth/overview`）

访问：`https://console.cloud.google.com/auth/overview?project=your-project-id`

如果提示尚未配置，点击 **「开始使用 / Get started」**，按顺序填这 4 项：
1. **应用名称（App name）**：填你的产品名，例如 `My App`（用户点 Google 登录时页面上会显示这个名字）。
2. **用户支持电子邮件（User support email）**：下拉选择你自己的邮箱（如 `you@gmail.com`）。
3. **受众群体（Audience）**：一定要选 **「外部（External）」**，这样所有普通 Google 用户才能登录（选「内部」只有你同组织的 Workspace 邮箱能用）。
4. **联系信息电子邮件（Contact email）**：填 `you@gmail.com`，勾选同意 Google API 服务政策，点 **「创建」**。

---

### 页面 2：品牌塑造（`/auth/branding`）—— 99% 的人卡在这里

访问：`https://console.cloud.google.com/auth/branding?project=your-project-id`

> **为什么一定要来这一页？** 哪怕初始化完成了，默认也不会让你填隐私政策和首页 URL；而这些项不填，下一页的「发布应用」按钮就是灰色的。

逐项核对并填齐下面内容：
1. **应用首页链接（Application home page）**：填 `https://your-site.com`
2. **应用隐私权政策链接（Application privacy policy link）**：填 `https://your-site.com/privacy.html`
3. **应用服务条款链接（Application terms of service link）**：填 `https://your-site.com/terms.html`
4. **已获授权的网域（Authorized domains）**：
   - 点 **「添加网域」**，**只填根域名**，例如 `your-site.com`
   - ⚠️ **不要带 `https://`**，也不要填子域名路径；例如站点是 `notes.your-site.com`，这里填 `your-site.com` 即可覆盖所有子域。
5. **开发者联系信息**：确认有 `you@gmail.com`。
6. **应用徽标（Logo）**：**先留空不要上传**！一旦上传 Logo，Google 会要求走人工品牌审核；不传徽标才能秒过发布。

全部填好后，拉到最下面点击 **「保存 / Save」**，看到页面左下角弹出 **「已保存品牌更改！」** 再去下一页。

---

### 页面 3：受众群体（`/auth/audience`）—— 点亮「正式版」

访问：`https://console.cloud.google.com/auth/audience?project=your-project-id`

1. 找到 **「发布状态」**，此时会显示 **「测试中 / Testing」**。
2. 如果刚才品牌塑造页已保存成功，下方的 **「发布应用 / Publish App」** 按钮已经从灰色变成可点击状态。
3. 点击 **「发布应用」** → 弹窗确认 **「要推送至生产模式吗？」** → 点击 **「确认」**。
4. 刷新确认状态变成 **「正式版 / In production」**。

> **兜底方案**：如果你的隐私页暂时还没上线、按钮一时点不了，也可以先在同一页下方的「测试用户」点「Add users」把自己和朋友的 Gmail 加进去（上限 100 个测试用户），先把开发跑通，等网站条款上线后再回来点发布。

---

### 页面 4：客户端（`/auth/clients`）—— 拿到 Client ID 和 Secret

访问：`https://console.cloud.google.com/auth/clients?project=your-project-id`

点击 **「+ 创建客户端 / + Create client」**，严格照下面填：

1. **应用类型（Application type）**：选 **「Web 应用（Web application）」**
2. **名称（Name）**：填 `My App Web`（自己好认就行）
3. **已获授权的 JavaScript 来源（Authorized JavaScript origins）**：
   - 点「添加 URI」，填入：`https://your-site.com`
   - ⚠️ 注意：**末尾千万不要加斜杠 `/`**！不能写成 `https://your-site.com/`。
4. **已获授权的重定向 URI（Authorized redirect URIs）**：
   - 点「添加 URI」，填入：`https://your-site.com/api/auth/google/callback`
   - ⚠️ 必须与你后端代码里拼接的 `redirect_uri` **一字不差**（协议 `https`、域名、路径大小写、有没有末尾 `/` 都要完全相同）。
5. 点击 **「创建」**，在弹出的窗口里把这两串值立刻复制保存好（先放到本地密码管理器，别写进代码）：
   - **客户端 ID（Client ID）**：形如 `1234567890-xxxxxxxx.apps.googleusercontent.com`
   - **客户端密钥（Client Secret）**：形如 `GOCSPX-xxxxxxxxxxxxxxxxxxxx`

---

## 四、第二步：后端与前端最小实现（零依赖，直接抄代码）

下面以 **Cloudflare Pages Functions** 为例（不需要装任何 `googleapis` 或 `passport` 依赖，纯 Web Crypto + `fetch` 即可运行）。

### 1. 前端：自感知按钮 + 一行跳转链接

不要把 Google 登录按钮写死显示——万一新环境还没配好密钥，用户点进去就会直接报错。最佳实践是：

1. 前端在页面加载时请求一次 `GET /api/auth/me`：
   ```javascript
   const res = await fetch('/api/auth/me', { cache: 'no-store' });
   const { user, providers } = await res.json();
   // 当 providers.google === false 时，禁用或隐藏 Google 登录按钮
   ```
2. 登录按钮本质上就是一个普通跳转链接，把用户当前所在页面路径带在 `returnTo` 里，登录完自动跳回原文章：
   ```html
   <a id="google-login-btn" href="/api/auth/google/start?returnTo=/">
     使用 Google 账号一键登录
   </a>
   ```

### 2. 后端通用签名工具：`functions/_lib/auth.js`

核心只做三件事：HMAC-SHA256 签名校验（防伪造 `state` 和会话 Cookie）、构建安全的 `HttpOnly` Cookie、防开放重定向（Open Redirect）校验。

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

// 防止黑客把 returnTo 改成 https://evil.com 钓鱼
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

### 3. 发起授权：`functions/api/auth/google/start.js`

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

  // 把随机 nonce 和 returnTo 一起签名放进临时 Cookie（10 分钟有效）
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

### 4. 处理回调：`functions/api/auth/google/callback.js`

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

  // 1. 校验 state Cookie 与 URL query 中的 state 是否一致（防 CSRF）
  const cookies = parseCookies(request);
  const statePayload = await verifyToken(cookies[OAUTH_STATE_COOKIE], env.SESSION_SECRET);
  const returnTo = sanitizeReturnTo(statePayload?.returnTo || '/');

  if (errorParam || !code || !stateParam || !statePayload || statePayload.nonce !== stateParam) {
    return failRedirect(reqUrl.origin, returnTo, errorParam || 'invalid_state');
  }

  // 2. 用授权码 code 向 Google 换取 access_token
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

  // 3. 拉取用户信息，必须校验 email_verified === true
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!infoRes.ok) return failRedirect(reqUrl.origin, returnTo, 'userinfo_failed');

  const profile = await infoRes.json();
  if (!profile?.email || !profile?.email_verified) {
    return failRedirect(reqUrl.origin, returnTo, 'email_not_verified');
  }

  // 4. 在此写入你的数据库（如 D1 upsertUser），并签发 30 天登录态 Cookie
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
  headers.append('Set-Cookie', buildCookie(OAUTH_STATE_COOKIE, '', 0, request)); // 清掉临时 state

  return new Response(null, { status: 302, headers });
}
```

### 5. 状态探测：`functions/api/auth/me.js`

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

## 五、第三步：把 3 个密钥安全写入 Cloudflare Pages

我们需要写入 3 个加密环境变量（**Secret**）：
- `GOOGLE_CLIENT_ID`：GCP 拿到的客户端 ID
- `GOOGLE_CLIENT_SECRET`：GCP 拿到的客户端密钥
- `SESSION_SECRET`：服务端用来签名 Cookie 的随机密钥（本地用 `openssl rand -hex 32` 生成一串 64 位十六进制字符串即可）

### 方法 A：网页控制台图形化填入
1. 登录 Cloudflare 控制台 → **Workers & Pages** → 点进你的 Pages 项目。
2. 进入 **Settings → Variables and Secrets** → Production 环境点 **Add**。
3. 类型务必选 **Secret（加密）**，依次把上面 3 个变量名和对应值填进去并保存。

### 方法 B：用 `wrangler` 命令行极速写入（推荐，不易出错）

在项目目录下执行（注意用 `printf '%s'` 而不是 `echo`，避免末尾多塞进一个隐藏换行符 `\n`！）：

```bash
# 生成 SESSION_SECRET（如还没配过）
openssl rand -hex 32

# 逐个加密写入 Production 环境
printf '%s' '你的-SESSION_SECRET' | npx wrangler pages secret put SESSION_SECRET --project-name=你的项目名
printf '%s' '你的-CLIENT_ID.apps.googleusercontent.com' | npx wrangler pages secret put GOOGLE_CLIENT_ID --project-name=你的项目名
printf '%s' 'GOCSPX-你的-CLIENT_SECRET' | npx wrangler pages secret put GOOGLE_CLIENT_SECRET --project-name=你的项目名

# 核对是否全部写入
npx wrangler pages secret list --project-name=你的项目名
```

### ⚠️ 极易忽略的关键一步：写完 Secret 必须重部署！
Cloudflare Pages 修改完环境变量或 Secrets 后，**正在跑的线上版本不会自动热加载**！你必须做一次下面任一操作才会生效：
- 去 Cloudflare Pages → **Deployments** → 对最新一条部署点右上角 `...` → **Retry deployment**；或者
- 在 GitHub Actions 手动触发一次部署工作流（如 `gh workflow run deploy.yml`）或推一个新 commit。

---

## 六、第四步：上线后 3 步验收清单

部署完成后，按顺序做这 3 步测试，全部通过就说明彻底稳了：

### 1. 检查后端配置探测接口
```bash
curl -sS "https://your-site.com/api/auth/me"
```
期望输出包含：`"providers":{"google":true}`。如果还是 `false`，99% 是写完密钥后还没重新部署。

### 2. 用真实 `GET` 测跳转和 Cookie（别用 `curl -I`！）
```bash
curl -sS -D - -o /dev/null "https://your-site.com/api/auth/google/start" | grep -iE "^HTTP|^location:|^set-cookie:"
```
期望看到 3 行关键响应头：
- `HTTP/2 302`
- `location: https://accounts.google.com/o/oauth2/v2/auth?...redirect_uri=https%3A%2F%2Fyour-site.com%2Fapi%2Fauth%2Fgoogle%2Fcallback...`
- `set-cookie: app_oauth_state=...; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure`

> **为什么别用 `curl -I`？** `curl -I` 发的是 `HEAD` 请求；在 Cloudflare Pages Functions 中，如果你只导出了 `onRequestGet`，`HEAD` 请求可能穿透回退到静态网页并返 `200`，让你误以为跳转坏了。

### 3. 无痕窗口端到端人工走一遍
1. 打开浏览器**无痕窗口**访问 `https://your-site.com/`。
2. 点击「使用 Google 账号一键登录」→ 确认弹窗里显示的是你的应用名 `My App`，且用**另一个未加进测试列表的普通 Gmail** 也能正常授权（证明「正式版」已生效）。
3. 授权后跳回原页面，确认右上角出现头像和名字；**刷新网页**，确认登录态依然保持；点退出登录后再刷新，确认 Cookie 已清理干净。

---

## 七、小白必看：8 个高频报错速查表

| 现象 / 报错 | 真正原因 | 一句话解法 |
| :--- | :--- | :--- |
| **「发布应用」按钮是灰色的点不动** | 品牌塑造页缺了应用首页、隐私政策或服务条款链接 | 去 GCP `/auth/branding` 把 3 个公网 200 URL 填全并点保存，再回受众页刷新 |
| **`Error 400: redirect_uri_mismatch`** | GCP 里填的重定向 URI 与代码里的 `redirect_uri` 不一致（多/少斜杠、http/https 错） | 检查代码 `${reqUrl.origin}/api/auth/google/callback` 是否和 GCP 客户端页一字不差 |
| **别人登录报 `Error 403: access_denied`** | 应用还在「测试中」状态，只允许测试白名单用户登录 | 去 GCP `/auth/audience` 点 **「发布应用」→「确认」** 切到正式版 |
| **密钥已写入，`/api/auth/me` 仍显示 `google: false`** | Cloudflare Pages 改 Secrets 后未重新部署 | 去 Deployments 点 **Retry deployment** 或重新触发一次 CI 部署 |
| **回调跳回首页带 `?auth_error=invalid_state`** | 本地用 `http://` 测试却强制写了 `Secure` Cookie，或域名跨主域跳转导致 Cookie 丢失 | 确保本地开发按协议判断是否加 `Secure`，且始终从同域名发起登录 |
| **回调报 `?auth_error=token_exchange_failed`** | `Client Secret` 粘贴或通过 `echo` 写入时末尾多了一个换行符 `\n`，或 Secret 已重置 | 改用 `printf '%s' '...' \| npx wrangler pages secret put ...` 重新写入并重部署 |
| **用 `curl -I /api/auth/google/start` 返回 `200` 而非 `302`** | `curl -I` 默认发送 `HEAD` 请求，未命中 `onRequestGet` | 改用 `curl -D - -o /dev/null` 发真实 `GET` 请求验证 |
| **把密钥不小心 commit 进 Git** | 把 `.env` 或明文 Secret 写进了仓库文件 | 立刻去 GCP 客户端详情页点击重置 / 新增密钥并作废旧密钥，把 `.env*` 加入 `.gitignore` |

---

照着这四步走下来，一套**零费用、免审核、带防 CSRF 与 HttpOnly 安全态**的 Google 登录系统就正式上线了。以后再做新站点，直接复用同一套 `functions/api/auth/` 代码，改一下 GCP 客户端的域名和回调地址就能十分钟再搭一套。
