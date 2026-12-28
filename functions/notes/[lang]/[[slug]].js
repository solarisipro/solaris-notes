/**
 * 已彻底下线的 2026-12-15 旧 digest 文章（共 56 篇）：
 * 严格排除已配置 301 重定向的 5 篇与现存全部 17 篇有效文章，
 * 对命中项返回 HTTP 410 Gone，加速 Google 清理历史索引中的死链。
 */

const RETIRED_GONE_SLUGS = new Set([
  'ai-builder-burnout-playbook',
  'ai-exposes-alzheimers-paper-fraud',
  'ai-intelligence-explosion-2027',
  'ai-number-theory-proofs-breakdown',
  'ai-search-smuggling-confirmation-bias',
  'ai-token-volume-vs-human-internet',
  'ai-workflow-to-public-assets',
  'anthropic-ceo-libgen-torrent-lawsuit',
  'anthropic-trace-act-open-llms',
  'ask-hn-december-2026-indie-trends',
  'bring-back-netbooks',
  'classroom-air-purifiers-attendance',
  'cloudflare-1-1-1-1-belgium-withdrawal',
  'danish-nonprofit-social-network-launch',
  'datasette-auth-atproto-plugin',
  'datasette-sign-in-with-bluesky',
  'deepseek-ipo-valuation-analysis',
  'donald-knuth-claude-art-computer-programming',
  'evolution-strategies-llm-finetuning',
  'extended-riemann-hypothesis-ai-math',
  'forma-rust-blender-ai-agents',
  'github-sponsors-fee-bug-postmortem',
  'github-sponsors-withholding-funds',
  'gitlab-prompt-injection-instance-analysis',
  'gravity-linux-m4-macs-vulkan',
  'hashicorp-outage-postmortem',
  'hn-best-podcasts-2026-curated',
  'hn-favorite-niche-books-playbook',
  'hn-optimism-indie-dev-trends',
  'how-diplomats-see-the-world-analysis',
  'how-to-deal-with-ai-anxiety',
  'internet-crypto-locks-nsa-postmortem',
  'lenovo-thinkstation-pgx-hackathon',
  'libreoffice-surge-eu-tech-sovereignty',
  'llm-asm-bare-metal-ai-os',
  'llm-ui-smells-avoidance',
  'lutnick-nvidia-probe-fbi-controversy',
  'memory-safe-c-and-c-plus-plus-compile-time',
  'msnightmare-security-researcher-passing',
  'nano-banana-3-ai-image-generation',
  'open-source-math-models-reality-check',
  'openai-abc-conjecture-math-paper',
  'openai-skydive-release-breakdown',
  'openface-ai-model-archive',
  'portable-markdown-pdf-alternative',
  'private-equity-pet-care-decline',
  'stolen-bike-tracking-recovery-playbook',
  'stop-the-stop-csam-act-analysis',
  'tesla-spacex-merger-talks-end',
  'tolkien-longevity-and-modern-critique',
  'umbrella-brand-architecture',
  'us-govt-frontier-ai-open-weights',
  'us-healthcare-ceo-pay-analysis',
  'why-agentic-coding-feels-draining',
  'worst-car-rental-kafkaesque-support',
  'young-viewers-reject-ai-content',
]);

function isRetiredGoneRequest(params) {
  const lang = typeof params?.lang === 'string' ? params.lang.toLowerCase() : '';
  if (lang !== 'zh' && lang !== 'en') return null;

  const rawSlug = params?.slug;
  const parts = Array.isArray(rawSlug)
    ? rawSlug.filter(Boolean)
    : typeof rawSlug === 'string'
      ? rawSlug.split('/').filter(Boolean)
      : [];

  if (parts.length !== 1) return null;
  return RETIRED_GONE_SLUGS.has(parts[0].toLowerCase()) ? lang : null;
}

function buildGoneResponse(lang, isHead) {
  const isEn = lang === 'en';
  const homeHref = isEn ? '/en/' : '/';
  const archiveHref = isEn ? '/en/archive/' : '/archive/';
  const html = `<!doctype html>
<html lang="${isEn ? 'en' : 'zh-CN'}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>410 Gone — Solaris Notes</title>
  </head>
  <body style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;margin:72px auto;padding:0 24px;line-height:1.6;color:#1f2937;">
    <h1 style="font-size:24px;margin-bottom:12px;">${isEn ? '410 · Content Retired' : '410 · 内容已永久下线'}</h1>
    <p>${
      isEn
        ? 'This archived digest post has been permanently removed. Explore our curated guides in the archive.'
        : '这篇早期速报内容已永久下线。你可以前往首页或全部归档浏览当前维护的精选实战指南。'
    }</p>
    <p style="margin-top:24px;">
      <a href="${homeHref}" style="margin-right:16px;">${isEn ? 'Home' : '返回首页'}</a>
      <a href="${archiveHref}">${isEn ? 'All Guides' : '全部归档'}</a>
    </p>
  </body>
</html>`;

  return new Response(isHead ? null : html, {
    status: 410,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}

export async function onRequestGet({ params, next }) {
  const lang = isRetiredGoneRequest(params);
  if (!lang) return next();
  return buildGoneResponse(lang, false);
}

export async function onRequestHead({ params, next }) {
  const lang = isRetiredGoneRequest(params);
  if (!lang) return next();
  return buildGoneResponse(lang, true);
}
