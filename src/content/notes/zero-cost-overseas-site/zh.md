---
title: "0 成本搭建独立开发者全栈内容站：Astro + Cloudflare Pages + D1 完整架构实战"
summary: "从 Astro 静态构建、Content Collections 双语路由、Cloudflare Pages Functions + D1 评论与收藏接口，到根域 DNS 与 301 重定向配置，完整复盘 Solaris Notes 自身的 $0 生产架构。"
date: 2026-12-07
lang: zh
translationKey: zero-cost-overseas-site
category: free-cloud
sourceType: original
tags:
  - "Astro"
  - "Cloudflare Pages"
  - "Cloudflare D1"
  - "独立开发"
productCta: solaris-hub
takeaways:
  - "Astro 静态输出 + Cloudflare Pages 免费层不限带宽，且允许商业项目与产品导流，适合作为长期主站底座。"
  - "通过 Pages Functions + Cloudflare D1 SQLite，无需购买 VPS 即可实现登录、收藏、阅读计数与防垃圾评论接口。"
  - "配合统一的 astro.config.mjs、sitemap 过滤与 public/_redirects 301 规则，可确保 SEO 与 AdSense 审核链路干净。"
cover: "/notes/zero-cost-overseas-site/cover.jpg"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0 服务器成本 · 全球免费 CDN + D1 边缘数据库完整配置"
---

很多独立开发者想把日常踩坑记录、开源工具与产品文档沉淀成一个长期可控的站点，但一动手就容易掉进两个极端：要么上 WordPress / 自建数据库 VPS，每个月付服务器费还要操心安全补丁与备份；要么只丢一个单页静态站，缺少站内搜索、收藏、评论与中英双语结构，既留不住读者也难以通过 SEO 与广告变现审核。

**Solaris Notes** 自身就跑在一套 **$0 固定服务器开销**的全栈无服务器架构上：**Astro（静态生成） + Cloudflare Pages（全球 CDN 托管） + Pages Functions（边缘 API） + Cloudflare D1（SQLite 边缘数据库）**。这篇文章把这套真实跑在线上的架构、关键配置文件、成本边界和踩过的坑完整拆出来，照着做 1 小时就能搭出同款生产站点。

---

## 一、架构选型对比：为什么是 Astro + Cloudflare 全家桶？

在决定技术栈前，我们对比了独立开发者最常用的 4 种托管组合：

| 方案 | 固定月成本 | 带宽与商用限制 | 动态接口（评论/收藏/登录） | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **Astro + Cloudflare Pages + D1** | **$0**（仅域名年费） | 静态资源**不限带宽**，免费层允许商用导流 | 原生 `functions/api/*` + D1 免费层（每日 10 万次 Worker 请求） | **内容站 + 交互工具 + 产品官网首选** |
| Next.js + Vercel Hobby | $0（商用需 Pro $20/月） | Hobby 仅限非商用个人项目，超出带宽按量计费 | Serverless Functions 方便，但数据库需另接 | 个人 Demo 与非盈利技术原型 |
| GitHub Pages + Giscus | $0 | 仅纯静态，有软性流量与仓库体积限制 | 依赖 GitHub Discussions，国内/非程序员读者登录门槛高 | 纯极客博客或开源项目文档 |
| 自购 VPS + WordPress / Ghost | $5–$15/月 | 需自配 CDN、SSL、防 CC 与定期备份 | 完全自由，但运维与安全补丁负担重 | 需要复杂插件生态的传统媒体站 |

选型结论很直接：**静态内容用 Astro 预渲染拿到满分首屏速度与 SEO，少量动态状态（阅读量、评论、书签）交给 Cloudflare Pages Functions + D1**，既摆脱了服务器运维，又不牺牲交互体验。

---

## 二、核心工程配置模板（可直接复用）

### 1. `astro.config.mjs`：统一主域、自动 Sitemap 与过滤规则

上线前务必把 `site` 锁定为最终规范域名，并把 `/me/`、`/404/` 这类非内容页从 Sitemap 中剔除，避免搜索引擎抓取大量低价值或空状态页面：

```js
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://solaris-sub.xyz',
  output: 'static',
  integrations: [
    sitemap({
      filter: (page) => {
        const pathname = new URL(page).pathname;
        return (
          pathname !== '/me/' &&
          pathname !== '/en/me/' &&
          pathname !== '/404/' &&
          pathname !== '/404.html'
        );
      },
    }),
  ],
});
```

### 2. `wrangler.toml` 与 D1 数据库初始化

在项目根目录声明 Cloudflare Pages 与 D1 绑定，本地即可用 `wrangler pages dev` 完整模拟生产接口：

```toml
name = "solaris-notes"
compatibility_date = "2026-01-01"
pages_build_output_dir = "dist"

[[d1_databases]]
binding = "DB"
database_name = "solaris-notes-db"
database_id = "<your-d1-database-id>"
```

用最小 SQL 迁移文件建表（示例为文章阅读计数与评论表）：

```sql
-- migrations/0001_init.sql
CREATE TABLE IF NOT EXISTS note_views (
  slug TEXT PRIMARY KEY,
  views INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_comments_slug_created
  ON comments (slug, created_at DESC);
```

执行建库与远端迁移命令：

```bash
npx wrangler d1 create solaris-notes-db
npx wrangler d1 migrations apply solaris-notes-db --remote
```

### 3. Cloudflare Pages Function 边缘接口示例（阅读计数）

在项目根目录创建 `functions/api/views.js`，Cloudflare Pages 会自动将其识别为 `/api/views` 路由，无需额外维护独立后端仓库：

```js
export async function onRequestPost({ request, env }) {
  const { slug } = await request.json();
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) {
    return Response.json({ error: 'Invalid slug' }, { status: 400 });
  }

  await env.DB.prepare(
    `INSERT INTO note_views (slug, views, updated_at)
     VALUES (?, 1, datetime('now'))
     ON CONFLICT(slug) DO UPDATE SET
       views = views + 1,
       updated_at = datetime('now')`
  ).bind(slug).run();

  const row = await env.DB.prepare('SELECT views FROM note_views WHERE slug = ?')
    .bind(slug)
    .first();

  return Response.json({ slug, views: row?.views ?? 1 });
}
```

### 4. `public/_redirects`：优雅处理旧文合并与 URL 变更

当合并重复文章或调整路径时，在 `public/_redirects` 里写明 `301` 跳转规则（构建时会自动复制到 `dist/_redirects` 并由 Cloudflare 边缘节点原生执行，不消耗 Worker 请求额度）：

```text
/notes/zh/old-duplicate-slug /notes/zh/new-canonical-slug/ 301
/notes/zh/old-duplicate-slug/ /notes/zh/new-canonical-slug/ 301
```

---

## 三、免费层真实容量边界（什么时候才需要花钱？）

在决定长期使用免费层前，必须清楚真实上限，而不是盲目相信“永久免费”：

- **Cloudflare Pages 静态请求**：不限带宽、不限请求数；但**每月构建次数上限 500 次**（如果配合 GitHub Actions 高频自动提交，很容易把构建配额打满，建议把高频数据改为读外部 JSON 或减少无意义自动推送）。
- **Pages Functions / Workers**：免费版每日 **100,000 次请求**、单次 CPU 时间 10ms。对于日 PV 1 万以下的内容站完全够用；只要别在每个页面加载时发 10 个无缓存 API 请求即可。
- **Cloudflare D1**：免费版包含 **5GB 存储、每日 500 万行读取、10 万行写入**。按每篇评论写入 1 行、每次首页列表查 1 次聚合视图计算，足以支撑日活数千人的社区交互。

---

## 四、部署与上线踩坑排查

1. **绑定自定义域名后 `_redirects` 或 `ads.txt` 没生效**：
   - **原因**：忘记把文件放在 `public/` 目录，或者 Astro 路由与文件名冲突。
   - **验证**：本地运行 `npm run build` 后，检查 `dist/_redirects`、`dist/ads.txt`、`dist/robots.txt` 与 `dist/sitemap-0.xml` 是否均已生成。
2. **自定义根域与 `www` / 旧子域重复收录导致 SEO 权重分散**：
   - **修复**：在 Cloudflare **Rules → Redirect Rules** 中将 `www.yourdomain.com/*` 与历史子域统一 `301` 跳转至 `https://yourdomain.com/${1}`，并在所有页面 `<head>` 输出指向根域的 `<link rel="canonical" ...>`。
3. **Pages Functions 本地能跑，线上报 `env.DB is undefined`**：
   - **原因**：`wrangler.toml` 里的 D1 绑定在部分 Git 自动构建场景下不会自动同步到控制台的 Production 环境。
   - **修复**：进入 Cloudflare Dashboard → Pages 项目 → **Settings → Functions → D1 database bindings**，手动在 Production 和 Preview 环境下把变量名 `DB` 绑定到对应的 D1 实例后重新部署。
4. **Google OAuth 切换主域后报 `redirect_uri_mismatch`**：
   - **修复**：站点从子域切换到根域后，务必同步前往 Google Cloud Console → Credentials，在已授权重定向 URI 中补上 `https://yourdomain.com/api/auth/google/callback`，并在 Cloudflare Pages 环境变量里更新 `SITE_URL`。
