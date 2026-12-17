# Solaris Notes

Bilingual developer guides, free AI/cloud tier breakdowns, and indie engineering playbooks for **Solaris Labs** (`https://solaris-sub.xyz`).

- **Stack**: Astro 5 (static output) + CSS Masonry waterfall + Cloudflare Pages Functions + D1 + Google OAuth / Resend OTP / Turnstile comments + RSS + Sitemap
- **Hosting**: Cloudflare Pages (zero-cost static hosting + serverless Functions, commercial-friendly)
- **Repo**: `https://github.com/solarisipro/solaris-notes`

## Local Development

```bash
npm install
npm run covers   # generate PNG covers & slide cards from Markdown frontmatter
npm run dev      # http://localhost:4321
```

## Adding a New Note

1. Create a folder or Markdown pair under `src/content/notes/<slug>/zh.md` (and optional `en.md` sharing the same `translationKey`).
2. Add frontmatter (`title`, `summary`, `date`, `lang`, `translationKey`, `category`, `tags`, `cover`, `coverRatio`, `slides`, `productCta`, `takeaways`).
3. Put real screenshots inside `public/notes/<slug>/`, or let `npm run covers` auto-generate clean Solaris-styled cover and summary PNGs.
4. Run `npm run build` to verify zero errors, then `git push` to deploy automatically.

## Community Digest Pipeline (`npm run digest`)

Pulls high-signal discussions from Hacker News, Reddit (`r/SideProject`, `r/SaaS`, `r/LocalLLaMA`, `r/webdev`), and GitHub Trending, then uses Gemini (`gemini-3.5-flash-lite`) to synthesize bilingual playbooks with original source links.

```bash
cp .env.example .env.local            # add GEMINI_API_KEY
npm run digest -- --dry-run --count 5 # test scraping & deduplication without spending quota
npm run digest -- --count 5           # generate 5 bilingual notes + PNG covers
```

### GitHub Actions Automation

Configure repository secrets under **Settings → Secrets and variables → Actions** to enable hands-free PR reviews & auto-deploy:

- `GEMINI_API_KEY` — required by `.github/workflows/digest.yml` (runs twice weekly and opens a PR for review).
- `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID` — required by `.github/workflows/deploy.yml` (automatically deploys `dist/` to Cloudflare Pages on every merge to `main`).
