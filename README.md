# Solaris Notes

Bilingual Xiaohongshu-style field notes and operation playbooks for **Solaris Labs** (`https://notes.solaris-sub.xyz`).

- **Stack**: Astro 5 (static output) + CSS Masonry waterfall + Split-pane carousel modal + Giscus comments + RSS + Sitemap
- **Hosting**: Cloudflare Pages (zero-cost static hosting, commercial-friendly)
- **Repo**: `https://github.com/solarisipro/solaris-notes` (Public, required by Giscus)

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
