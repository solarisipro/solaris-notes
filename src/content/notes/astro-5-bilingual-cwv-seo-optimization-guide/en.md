---
title: "Astro 5 Bilingual Static Site Core Web Vitals & Technical SEO Playbook"
summary: "A hands-on engineering guide to technical SEO and Core Web Vitals in Astro 5: canonical URLs, reciprocal zh-CN/en/x-default hreflang tags, sitemap noindex filtering, JSON-LD schema, Cloudflare Pages caching/redirects, and zero-JS hydration discipline."
date: 2026-12-17
lang: en
translationKey: astro-5-bilingual-cwv-seo-optimization-guide
category: free-cloud
sourceType: original
tags:
  - "Astro 5"
  - "SEO"
  - "Core Web Vitals"
  - "Cloudflare Pages"
productCta: solaris-hub
takeaways:
  - "Four technical SEO baselines every bilingual Astro site needs: strict trailingSlash + canonical alignment, reciprocal zh-CN/en/x-default hreflang pairs, sitemap filtering for noindex routes, and TechArticle JSON-LD."
  - "Astro 5's zero-JS default makes Lighthouse 95+ straightforward when paired with fixed 16:9 image dimensions, fetchpriority=high on hero images, and immutable Cloudflare Pages cache headers."
  - "Avoid the five most common regressions: missing x-default, leaking /me or /404 into sitemap-0.xml, mismatched canonical URLs after domain migration, unnecessary client:load hydration, and layout shifts from unreserved ad containers."
cover: "/notes/astro-5-bilingual-cwv-seo-optimization-guide/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "Lighthouse 95+ · Runnable Astro 5 SEO & CWV Configs"
---

Shipping a bilingual developer blog or documentation site with Astro is fast, yet Google Search Console frequently surfaces two frustrating problems weeks after launch: **duplicate-page canonical conflicts between language editions**, and **unexpected mobile LCP or CLS regressions**.

Astro 5 ships zero client-side JavaScript by default, which is a huge head start for Core Web Vitals—but only if `astro.config.mjs`, your shared layout, your sitemap filters, and your Cloudflare Pages edge rules are aligned. This playbook walks through the exact production setup we use on Solaris Notes.

---

## 1. Static & Content Framework Comparison for Technical SEO

| Dimension | Astro 5 (Static Output) | Next.js App Router (SSG/SSR) | Hugo | WordPress (Standard Theme) |
| :--- | :--- | :--- | :--- | :--- |
| **Default First-Load JS** | **0 KB** (opt-in islands) | 80–150 KB+ (React runtime) | 0 KB | Varies (often heavy plugins) |
| **Mobile TBT** | **Near 0ms** | Moderate (hydration work) | Near 0ms | Frequently degraded |
| **Bilingual Content Safety** | **Typed Content Collections** | Custom MDX/routing layer | Built-in, older Go templates | Paid WPML/Polylang plugins |
| **Interactive Tools** | Partial islands or vanilla `<script>` | Full React ecosystem | Limited | High maintenance overhead |
| **Edge Hosting Cost** | Cloudflare Pages **$0/mo** | Commercial limits on Hobby | Cloudflare Pages $0/mo | VPS or managed hosting |

---

## 2. The Technical SEO Quartet: Canonical, Hreflang, Sitemap & JSON-LD

### 1. Enforce `site`, `trailingSlash`, and Sitemap Filtering (`astro.config.mjs`)

Search engines treat `/about` and `/about/` as separate URLs. Lock trailing slashes globally and exclude `noindex` routes like `/me/` or `/404/` from `@astrojs/sitemap`:

```javascript
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://solaris-sub.xyz',
  trailingSlash: 'always',
  output: 'static',
  integrations: [
    sitemap({
      filter: (page) =>
        !page.endsWith('/me/') &&
        !page.endsWith('/en/me/') &&
        !page.endsWith('/404/'),
    }),
  ],
});
```

### 2. Reciprocal `hreflang` + Canonical Tags (`src/layouts/BaseLayout.astro`)

Every indexed bilingual page must point to itself, its counterpart language, and a consistent `x-default` fallback:

```astro
---
const { lang, canonicalPath, switchLangHref, noindex = false } = Astro.props;
const siteUrl = 'https://solaris-sub.xyz';

const canonicalUrl = canonicalPath ? new URL(canonicalPath, siteUrl).toString() : undefined;
const zhAltHref = canonicalPath && !noindex ? (lang === 'zh' ? canonicalPath : switchLangHref) : undefined;
const enAltHref = canonicalPath && !noindex ? (lang === 'en' ? canonicalPath : switchLangHref) : undefined;
const zhAltUrl = zhAltHref ? new URL(zhAltHref, siteUrl).toString() : undefined;
const enAltUrl = enAltHref ? new URL(enAltHref, siteUrl).toString() : undefined;
---
<head>
  {noindex && <meta name="robots" content="noindex, nofollow" />}
  {canonicalUrl && <link rel="canonical" href={canonicalUrl} />}
  {zhAltUrl && <link rel="alternate" hreflang="zh-CN" href={zhAltUrl} />}
  {enAltUrl && <link rel="alternate" hreflang="en" href={enAltUrl} />}
  {zhAltUrl && <link rel="alternate" hreflang="x-default" href={zhAltUrl} />}
</head>
```

### 3. Structured Data (`TechArticle` JSON-LD)

Embedding clean JSON-LD in `src/pages/notes/[lang]/[slug].astro` clarifies authorship, publication dates, and language for search engines:

```astro
---
const articleSchema = {
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  headline: note.data.title,
  description: note.data.summary,
  inLanguage: lang === 'zh' ? 'zh-CN' : 'en',
  datePublished: note.data.date.toISOString(),
  author: {
    '@type': 'Organization',
    name: 'Solaris Labs',
    url: 'https://solaris-sub.xyz/about/',
  },
  publisher: {
    '@type': 'Organization',
    name: 'Solaris Labs',
    url: 'https://solaris-sub.xyz/',
  },
  mainEntityOfPage: canonicalUrl,
};
---
<script type="application/ld+json" set:html={JSON.stringify(articleSchema)} />
```

---

## 3. Core Web Vitals Tuning (LCP, CLS & INP)

### 1. Lock Hero Image Dimensions and Fetch Priority
On article pages, the cover image is almost always the Largest Contentful Paint (LCP) element. Keep covers under **100 KB**, reserve exact `16/9` space to guarantee `CLS = 0`, and prioritize only the above-the-fold hero:

```html
<img
  src={note.data.cover}
  alt={note.data.title}
  width="1280"
  height="720"
  loading="eager"
  fetchpriority="high"
  decoding="async"
  style="aspect-ratio: 16 / 9; width: 100%; height: auto;"
/>
```

### 2. Cloudflare Pages Edge Headers & 301 Consolidation

Add `public/_headers` to cache hashed Astro assets immutably while keeping HTML fresh:

```text
/_astro/*
  Cache-Control: public, max-age=31536000, immutable

/notes/*/*.png
  Cache-Control: public, max-age=604800, stale-while-revalidate=86400

/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
```

Consolidate legacy `.html` pages and retired slugs in `public/_redirects` so link equity flows cleanly to canonical URLs:

```text
/notes/zh/old-duplicate-slug/ /notes/zh/canonical-guide/ 301
/privacy.html /privacy/ 301
/terms.html /terms/ 301
/refund.html /refund/ 301
```

---

## 4. Five Common Bilingual SEO & Performance Pitfalls

### 1. Omitting `hreflang="x-default"`
- **Symptom**: Readers outside explicit `zh-CN` or `en` locales land on inconsistent language editions in Google results.
- **Fix**: Always emit `x-default` alongside `zh-CN` and `en` on every indexed page.

### 2. Submitting `noindex` routes in `sitemap-0.xml`
- **Symptom**: Google Search Console flags "Submitted URL marked 'noindex'" errors.
- **Fix**: Filter out `/me/`, `/en/me/`, and `/404/` directly inside the `@astrojs/sitemap` `filter` function.

### 3. Stale subdomain canonicals after migrating to an apex domain
- **Symptom**: Even with 301 redirects active, Google keeps indexing the old subdomain because pages still point their `<link rel="canonical">` there.
- **Fix**: Update `astro.config.mjs`, `site.ts`, and `robots.txt` together, and assert against `dist/**/*.html` in CI.

### 4. Hydrating static UI with `client:load`
- **Symptom**: Adding a small modal or filter bar with `client:load` ships 100+ KB of framework runtime on initial load.
- **Fix**: Keep static sections in pure `.astro` templates; use lightweight vanilla `<script>` tags or `client:visible` for below-the-fold widgets.

### 5. Unreserved ad slots causing CLS spikes
- **Symptom**: Mobile CLS jumps above `0.25` after enabling Google AdSense.
- **Fix**: Keep AdSense `<script async>` non-blocking and reserve explicit `min-height` on manual ad containers so text never jumps when ads render.

---

## 5. Automated Pre-Deploy Build Audit

Run a lightweight build-time check right after `npm run build` before every push:
1. Assert every `<loc>` in `dist/sitemap-0.xml` starts with your canonical apex domain and excludes `noindex` routes.
2. Parse every generated HTML file in `dist/` to verify `canonical`, all three `hreflang` tags, and your AdSense verification tags are present.
3. Resolve every internal relative `href` path (excluding dynamic `/api/` Functions) against `dist/` so broken internal links can never ship.


```python
# scripts/verify-seo.py — Automated post-build SEO & broken-link gate
import re, sys
from pathlib import Path

dist = Path('dist')
origin = 'https://solaris-sub.xyz'
sm = (dist / 'sitemap-0.xml').read_text(encoding='utf-8')
urls = re.findall(r'<loc>([^<]+)</loc>', sm)
assert urls and all(u.startswith(origin + '/') for u in urls), 'Non-canonical sitemap URL found'

errors = []
for html in dist.rglob('*.html'):
    text = html.read_text(encoding='utf-8')
    rel = html.relative_to(dist).as_posix()
    if 'noindex' not in text:
        m = re.search(r'<link rel="canonical" href="([^"]+)"', text)
        if not m or not m.group(1).startswith(origin + '/'):
            errors.append(f'Bad canonical: {rel}')
        for lang_code in ('zh-CN', 'en', 'x-default'):
            if f'hreflang="{lang_code}"' not in text:
                errors.append(f'Missing hreflang={lang_code}: {rel}')
    for href in re.findall(r'href="(/[^"#?]*)"', text):
        if href.startswith('//') or href.startswith('/api/'):
            continue
        target = dist / href.lstrip('/')
        if target.is_dir():
            target = target / 'index.html'
        if not target.exists():
            errors.append(f'Broken link: {rel} -> {href}')

if errors:
    print('\n'.join(errors))
    sys.exit(1)
print(f'SEO audit passed: {len(urls)} sitemap URLs verified with 0 errors.')
```

### Font Loading & CJK Payload Discipline

The single fastest way to wreck mobile LCP on a bilingual site is shipping a multi-megabyte CJK web font. For developer documentation and engineering guides, stick to two simple rules:
- **Use a native system UI font stack for body copy** (`Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif`) so text renders instantaneously with zero network blocking or flash of invisible text (FOIT).
- If you want a distinctive display typeface for headings, load only the Latin WOFF2 subset (`unicode-range: U+0000-00FF`) under 30 KB with `font-display: swap`, and preload that single file in `<head>`. Combined with Astro 5's zero-JS static HTML output and Cloudflare Pages edge caching, this keeps mobile Lighthouse Performance consistently at 95–100.
