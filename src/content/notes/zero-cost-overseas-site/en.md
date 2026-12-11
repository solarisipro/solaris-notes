---
title: "Zero-Cost Indie Dev Playbook Site with Astro & Cloudflare Pages"
summary: "How we built a bilingual visual-card notes site with zero backend, auto-generated PNG covers, Giscus comments, and free Cloudflare Pages hosting."
date: 2026-12-07
lang: en
translationKey: zero-cost-overseas-site
category: indie-dev
tags:
  - Astro
  - CloudflarePages
  - IndieDev
cover: "/notes/zero-cost-overseas-site/cover-en.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "Static Astro + Cloudflare Pages: free unlimited bandwidth and commercial-friendly"
  - "Local Markdown + Python cover script turns notes into visual cards in minutes"
  - "Giscus runs comments on GitHub Discussions with zero database upkeep"
slides:
  - src: "/notes/zero-cost-overseas-site/cover-en.png"
    caption: "Why static Astro + Cloudflare Pages beats heavy CMS setups"
  - src: "/notes/zero-cost-overseas-site/slide-2-en.png"
    caption: "Core zero-cost building blocks"
  - src: "/notes/zero-cost-overseas-site/slide-3-en.png"
    caption: "Launch checklist from repo to custom subdomain"
---

Most indie makers want a place to document real product builds and teardowns, yet get stuck either maintaining a database-backed CMS or hand-coding static pages until they burn out.

When setting up **Solaris Notes**, we enforced three constraints: **zero hosting bills, card-first browsing, and under 10 minutes from Markdown draft to live post**.

## Why This Stack Works

- **Astro static build**: Compiles Markdown collections into fast, SEO-friendly HTML with built-in RSS and sitemap support.
- **Cloudflare Pages**: Free tier includes unlimited bandwidth and permits linking to commercial SaaS tools without upgrade pressure.
- **Giscus Discussions**: Making the content repo public unlocks GitHub-backed comments with zero spam-filtering backend to maintain.

## Automating Visual Cards

A card-based waterfall falls apart without consistent visuals, but manually designing covers in Figma for every short note kills momentum.

Instead, `scripts/gen-covers.py` reads each post's frontmatter (`title`, `summary`, and `takeaways`) and renders crisp, brand-consistent cover and summary slides automatically. Whenever a post has real product screenshots, we simply drop them into `public/notes/<slug>/`.

## Deployment Flow

1. Push the repository to GitHub (`solarisipro/solaris-notes`).
2. Connect Cloudflare Pages with `npm run build` and output directory `dist`.
3. Point a single `CNAME` record from `notes.solaris-sub.xyz` to the Pages domain for automatic HTTPS.
