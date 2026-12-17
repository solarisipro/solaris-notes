---
title: "Zero-Cost Full-Stack Developer Site: Astro + Cloudflare Pages + D1 Production Architecture"
summary: "A complete blueprint of the $0 architecture powering Solaris Notes — covering Astro static builds, Cloudflare Pages Functions, D1 SQLite migrations, free-tier capacity math, and domain cutover pitfalls."
date: 2026-12-07
lang: en
translationKey: zero-cost-overseas-site
category: free-cloud
sourceType: original
tags:
  - "Astro"
  - "Cloudflare Pages"
  - "Cloudflare D1"
  - "Indie Dev"
productCta: solaris-hub
takeaways:
  - "Astro static output on Cloudflare Pages delivers unlimited bandwidth with commercial use permitted on the free tier."
  - "Cloudflare Pages Functions + D1 SQLite unlock native comments, bookmarks, and view counters without maintaining a VPS."
  - "Clean canonicals, filtered sitemaps, and edge _redirects rules keep SEO and AdSense verification healthy from day one."
cover: "/notes/zero-cost-overseas-site/cover.jpg"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0 Server Bill · Unlimited CDN + D1 Edge Database Blueprint"
---

When indie developers launch a technical publication or product hub, they usually fall into one of two traps: paying monthly for a VPS running WordPress or Ghost (plus ongoing OS patches and backups), or shipping a bare static page with no search, comments, or interactive tools — which struggles to retain readers or pass SEO and monetization reviews.

**Solaris Notes** itself runs on a **$0/month serverless stack**: **Astro (static HTML generation) + Cloudflare Pages (global edge CDN) + Pages Functions (edge API routes) + Cloudflare D1 (serverless SQLite)**. Below is the exact production architecture, copy-ready configuration templates, free-tier capacity math, and the real deployment gotchas we hit along the way.

---

## 1. Stack Comparison: Why Astro + Cloudflare?

Before locking in the stack, we compared four common hosting setups for solo developers:

| Stack | Monthly Fixed Cost | Bandwidth & Commercial Terms | Dynamic Features (Comments / Auth / Counters) | Best Fit |
| :--- | :--- | :--- | :--- | :--- |
| **Astro + Cloudflare Pages + D1** | **$0** (domain renewal only) | **Unlimited static bandwidth**, commercial projects allowed | Native `functions/api/*` + D1 free tier (100k req/day) | **Content publications, dev tools & studio hubs** |
| Next.js + Vercel Hobby | $0 ($20/mo Pro for commercial) | Hobby tier is non-commercial only; metered overages | Great DX, but requires an external database | Personal demos & non-commercial prototypes |
| GitHub Pages + Giscus | $0 | Static only; soft bandwidth & repo limits | Requires readers to hold a GitHub account to comment | Pure open-source documentation |
| Self-hosted VPS + Ghost / WP | $5–$15/month | Must manage CDN, TLS, backups, and security updates | Full control at higher operational overhead | Plugin-heavy editorial sites |

The takeaway is straightforward: **pre-render every article to static HTML with Astro for instant loads and clean crawling, then handle lightweight stateful features (views, bookmarks, comments) in Cloudflare Pages Functions + D1**.

---

## 2. Copy-Ready Production Templates

### 1. `astro.config.mjs`: Canonical Apex Domain & Filtered Sitemap

Lock `site` to your canonical domain and filter out utility routes (`/me/`, `/404/`) so crawlers focus strictly on indexable content:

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

### 2. `wrangler.toml` & D1 Schema Migration

Declare your D1 binding at the repo root so `wrangler pages dev` mirrors production locally:

```toml
name = "solaris-notes"
compatibility_date = "2026-01-01"
pages_build_output_dir = "dist"

[[d1_databases]]
binding = "DB"
database_name = "solaris-notes-db"
database_id = "<your-d1-database-id>"
```

Define minimal tables for article views and spam-protected comments:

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

Provision and apply migrations remotely:

```bash
npx wrangler d1 create solaris-notes-db
npx wrangler d1 migrations apply solaris-notes-db --remote
```

### 3. Edge API Route (`functions/api/views.js`)

Placing files under `functions/api/` automatically exposes them as serverless endpoints on the same origin — zero CORS headaches and zero extra repos:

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

### 4. Edge 301 Redirects via `public/_redirects`

Whenever you consolidate overlapping posts or change slugs, add native `301` rules to `public/_redirects`. Cloudflare evaluates them at the edge without consuming Worker invocations:

```text
/notes/en/old-duplicate-slug /notes/en/new-canonical-slug/ 301
/notes/en/old-duplicate-slug/ /notes/en/new-canonical-slug/ 301
```

---

## 3. Real Free-Tier Capacity Math

Knowing the actual ceilings keeps a free stack from surprising you as traffic grows:

- **Cloudflare Pages static assets**: Unlimited bandwidth and requests, capped at **500 builds/month**. If you run automated CI commits, avoid triggering full rebuilds every hour — serve volatile feeds from an external JSON branch instead.
- **Pages Functions / Workers**: **100,000 requests/day** and 10ms CPU time per invocation on the free plan. Easily supports ~10,000 daily pageviews as long as each page fires only 1–2 lightweight API calls.
- **Cloudflare D1**: **5GB storage, 5M row reads/day, and 100k row writes/day**. Indexing `comments(slug, created_at DESC)` ensures every article page reads only the rows it actually displays.

---

## 4. Production Deployment Pitfalls & Fixes

1. **`_redirects`, `robots.txt`, or `ads.txt` returns 404 after deploy**:
   - **Cause**: Files were placed outside `public/` or shadowed by an Astro route.
   - **Verify**: After `npm run build`, confirm `dist/_redirects`, `dist/ads.txt`, `dist/robots.txt`, and `dist/sitemap-0.xml` all exist at the output root.
2. **Duplicate indexing across apex, `www`, and legacy subdomains**:
   - **Fix**: Create Cloudflare **Rules → Redirect Rules** to `301` redirect `www.yourdomain.com` and legacy subdomains to `https://yourdomain.com/${1}`, and ensure every page emits a matching `<link rel="canonical">`.
3. **Functions work locally, but fail in production with `env.DB is undefined`**:
   - **Cause**: Dashboard-connected Git deploys do not always inherit D1 bindings from `wrangler.toml` automatically.
   - **Fix**: In Cloudflare Dashboard → Pages → **Settings → Functions → D1 database bindings**, explicitly bind `DB` for both Production and Preview, then trigger a fresh deploy.
4. **Google OAuth returns `redirect_uri_mismatch` after moving to the apex domain**:
   - **Fix**: Add `https://yourdomain.com/api/auth/google/callback` under Authorized Redirect URIs in Google Cloud Console and update your `SITE_URL` environment variable in Cloudflare Pages.

---

## 5. Pre-Launch Verification Script

Before pointing your apex domain at Cloudflare Pages, run a quick post-build sanity check in CI so broken canonicals, missing `ads.txt`, or stale subdomain links never reach production:

```bash
npm run build
test -f dist/robots.txt && test -f dist/ads.txt && test -f dist/_redirects
grep -q "sitemap-index.xml" dist/robots.txt
```

Keeping these checks inside your GitHub Actions deploy workflow guarantees every content update preserves clean canonicals, valid edge redirects, and uninterrupted crawler access.
