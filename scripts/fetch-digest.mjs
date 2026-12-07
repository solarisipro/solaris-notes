#!/usr/bin/env node
/**
 * Fetch high-signal community discussions (HN, Reddit, GitHub Trending),
 * synthesize bilingual Solaris Notes playbooks via Gemini 2.5 Flash,
 * and generate cover/slide PNGs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const NOTES_DIR = path.join(ROOT, 'src', 'content', 'notes');
const HISTORY_PATH = path.join(ROOT, 'scripts', 'digest-history.json');

const USER_AGENT = 'solaris-notes-digest/1.0 (https://notes.solaris-sub.xyz)';
const PROHIBITED_PATTERN = /vendorakit|云创|\bICP\b|yunti/i;
const SUBREDDITS = ['SideProject', 'SaaS', 'LocalLLaMA', 'webdev'];

function loadLocalEnv() {
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.join(ROOT, filename);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    count: 2,
    sources: ['hn', 'reddit', 'github'],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--count' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (!Number.isNaN(n)) opts.count = Math.min(Math.max(n, 1), 10);
      i += 1;
    } else if (arg === '--sources' && argv[i + 1]) {
      opts.sources = argv[i + 1]
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      i += 1;
    }
  }
  return opts;
}

function stripHtml(input) {
  return String(input || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text, maxLen = 320) {
  const s = String(text || '').trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

function loadDedupState() {
  const urls = new Set();
  const slugs = new Set();
  let history = { processedUrls: [], processedSlugs: [] };

  if (fs.existsSync(HISTORY_PATH)) {
    try {
      history = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
      for (const u of history.processedUrls || []) urls.add(u);
      for (const s of history.processedSlugs || []) slugs.add(s);
    } catch {
      // Keep fresh history if file is malformed
    }
  }

  if (fs.existsSync(NOTES_DIR)) {
    for (const entry of fs.readdirSync(NOTES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      slugs.add(entry.name);
      const dir = path.join(NOTES_DIR, entry.name);
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.md')) continue;
        const text = fs.readFileSync(path.join(dir, f), 'utf8');
        const m = text.match(/^sourceUrl:\s*["']?([^"'\n]+)["']?/m);
        if (m) urls.add(m[1].trim());
      }
    }
  }

  return { urls, slugs, history };
}

async function fetchHackerNews(seenUrls) {
  try {
    const search = await fetchJson(
      'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=24',
    );
    const candidates = (search.hits || [])
      .filter((h) => h.title && (h.num_comments || 0) >= 20)
      .map((h) => ({
        source: 'hn',
        sourceLabel: '社区热议 · HN',
        sourceLabelEn: 'Community · HN',
        id: h.objectID,
        title: h.title,
        articleUrl: h.url || '',
        sourceUrl: `https://news.ycombinator.com/item?id=${h.objectID}`,
        points: h.points || 0,
        commentsCount: h.num_comments || 0,
        score: (h.num_comments || 0) * 1.5 + (h.points || 0) * 0.4,
      }))
      .filter((item) => !seenUrls.has(item.sourceUrl))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    for (const item of candidates) {
      try {
        const detail = await fetchJson(`https://hn.algolia.com/api/v1/items/${item.id}`);
        const comments = (detail.children || [])
          .filter((c) => c.text && !c.deleted)
          .slice(0, 12)
          .map((c) => `${c.author || 'anon'}: ${truncate(stripHtml(c.text), 300)}`);
        item.comments = comments;
        item.summaryText = stripHtml(detail.text || '');
      } catch {
        item.comments = [];
        item.summaryText = '';
      }
    }
    return candidates;
  } catch (err) {
    console.warn(`[warn] Hacker News fetch failed: ${err.message}`);
    return [];
  }
}

async function fetchReddit(seenUrls) {
  const results = [];
  for (const sub of SUBREDDITS) {
    try {
      const data = await fetchJson(`https://www.reddit.com/r/${sub}/hot.json?limit=8`);
      const posts = (data?.data?.children || []).map((c) => c.data).filter(Boolean);
      for (const p of posts) {
        if (p.stickied || p.over_18 || (p.num_comments || 0) < 8) continue;
        const sourceUrl = `https://www.reddit.com${p.permalink}`;
        if (seenUrls.has(sourceUrl)) continue;
        results.push({
          source: 'reddit',
          sourceLabel: `社区热议 · r/${sub}`,
          sourceLabelEn: `Community · r/${sub}`,
          permalink: p.permalink,
          title: p.title,
          articleUrl: p.url_overridden_by_dest || '',
          sourceUrl,
          points: p.score || 0,
          commentsCount: p.num_comments || 0,
          score: (p.num_comments || 0) * 1.8 + (p.score || 0) * 0.5,
          summaryText: truncate(p.selftext || '', 600),
          comments: [],
        });
      }
    } catch (err) {
      console.warn(`[warn] Reddit r/${sub} fetch failed: ${err.message}`);
    }
  }

  const top = results.sort((a, b) => b.score - a.score).slice(0, 5);
  for (const item of top) {
    try {
      const thread = await fetchJson(`https://www.reddit.com${item.permalink}.json?limit=15`);
      const commentNodes = thread?.[1]?.data?.children || [];
      item.comments = commentNodes
        .filter((n) => n.kind === 't1' && n.data?.body && n.data.body !== '[deleted]')
        .slice(0, 12)
        .map((n) => `${n.data.author || 'user'} (${n.data.score || 0}↑): ${truncate(n.data.body, 300)}`);
    } catch {
      item.comments = [];
    }
  }
  return top;
}

async function fetchGitHubTrending(seenUrls) {
  try {
    const sinceDate = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const headers = process.env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {};
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
      `created:>${sinceDate} stars:>40`,
    )}&sort=stars&order=desc&per_page=12`;
    const data = await fetchJson(url, headers);
    return (data.items || [])
      .filter((r) => r.description && !seenUrls.has(r.html_url))
      .map((r) => ({
        source: 'github',
        sourceLabel: '开源热榜 · GitHub',
        sourceLabelEn: 'Trending · GitHub',
        title: `${r.full_name} — ${truncate(r.description, 100)}`,
        articleUrl: r.homepage || '',
        sourceUrl: r.html_url,
        points: r.stargazers_count || 0,
        commentsCount: r.open_issues_count || 0,
        score: (r.stargazers_count || 0) * 0.25,
        summaryText: `${r.description} | Language: ${r.language || 'Mixed'} | Topics: ${(r.topics || []).join(', ')}`,
        comments: [
          `Stars: ${r.stargazers_count}, Forks: ${r.forks_count}, Language: ${r.language || 'N/A'}`,
        ],
      }))
      .slice(0, 5);
  } catch (err) {
    console.warn(`[warn] GitHub Trending fetch failed: ${err.message}`);
    return [];
  }
}

function selectBalancedCandidates(buckets, count) {
  const selected = [];
  const usedUrls = new Set();
  const queues = buckets.map((b) => [...b]);

  while (selected.length < count) {
    let addedInRound = false;
    for (const q of queues) {
      while (q.length > 0 && usedUrls.has(q[0].sourceUrl)) {
        q.shift();
      }
      if (q.length > 0 && selected.length < count) {
        const next = q.shift();
        usedUrls.add(next.sourceUrl);
        selected.push(next);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
  }
  return selected;
}

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  required: ['slug', 'category', 'coverRatio', 'productCta', 'zh', 'en'],
  properties: {
    slug: { type: 'STRING' },
    category: { type: 'STRING', enum: ['ai-workflow', 'indie-dev', 'growth', 'postmortem'] },
    coverRatio: { type: 'STRING', enum: ['3/4', '4/3'] },
    productCta: { type: 'STRING', enum: ['solaris-hub', 'cultucore', 'redditlead', 'mv3-kit'] },
    zh: {
      type: 'OBJECT',
      required: ['title', 'summary', 'tags', 'takeaways', 'slideCaptions', 'markdown'],
      properties: {
        title: { type: 'STRING' },
        summary: { type: 'STRING' },
        tags: { type: 'ARRAY', items: { type: 'STRING' } },
        takeaways: { type: 'ARRAY', items: { type: 'STRING' } },
        slideCaptions: { type: 'ARRAY', items: { type: 'STRING' } },
        markdown: { type: 'STRING' },
      },
    },
    en: {
      type: 'OBJECT',
      required: ['title', 'summary', 'tags', 'takeaways', 'slideCaptions', 'markdown'],
      properties: {
        title: { type: 'STRING' },
        summary: { type: 'STRING' },
        tags: { type: 'ARRAY', items: { type: 'STRING' } },
        takeaways: { type: 'ARRAY', items: { type: 'STRING' } },
        slideCaptions: { type: 'ARRAY', items: { type: 'STRING' } },
        markdown: { type: 'STRING' },
      },
    },
  },
};

async function synthesizeWithGemini(item) {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const baseUrl = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(
    /\/+$/,
    '',
  );

  const prompt = [
    'You are the editor of Solaris Notes (notes.solaris-sub.xyz), an indie software studio playbook site.',
    'Turn the following REAL community discussion into a sharp, Xiaohongshu-style bilingual (Chinese + English) breakdown.',
    '',
    'Requirements:',
    '- slug: lowercase kebab-case ASCII slug (3-6 words, max 48 chars).',
    '- category: choose best fit from ai-workflow, indie-dev, growth, postmortem.',
    '- coverRatio: vary between "3/4" and "4/3".',
    '- productCta: pick the most relevant Solaris Labs tool: solaris-hub (general indie tools), cultucore (game/worldbuilding APIs), redditlead (Reddit/community growth), mv3-kit (Chrome extensions).',
    '- Both zh and en must have:',
    '  * title: punchy, practical title (zh <= 34 chars, en <= 72 chars).',
    '  * summary: 1-2 sentence hook (no hype).',
    '  * tags: 3 concise tags.',
    '  * takeaways: exactly 3 crisp one-line takeaways for the visual card.',
    '  * slideCaptions: exactly 3 captions (cover, key debate breakdown, actionable checklist).',
    '  * markdown: comprehensive, practical playbook (700-1200 chars in zh, equivalent depth in en) using "## " headings: (1) Quick Diagnostic Table in Markdown (`| Symptom / 现象 | Root Cause / 原因 | Verified Fix / 已验证解法 | Trade-offs / 注意事项 |`), (2) Step-by-step verified solutions from the community (include concrete paths, commands, parameters, or copyable templates — never vague advice like "be careful" without telling how), (3) Verification & checklist (how to confirm it worked + edge cases). Keep strictly factual to the provided discussion; NEVER invent URLs or fake benchmarks; NEVER mention any Chinese domestic ICP/store domains.',
    '',
    'SOURCE DATA:',
    `Source: ${item.sourceLabelEn} (${item.sourceUrl})`,
    `Title: ${item.title}`,
    item.articleUrl ? `Linked URL: ${item.articleUrl}` : '',
    `Engagement: ${item.points} points/stars, ${item.commentsCount} comments/issues`,
    item.summaryText ? `Post Context: ${item.summaryText}` : '',
    item.comments.length > 0 ? `Top Comments:\n- ${item.comments.join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const endpoint = `${baseUrl}/v1beta/models/${model}:generateContent`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json',
        responseSchema: GEMINI_SCHEMA,
      },
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned empty response text');
  }
  return JSON.parse(rawText);
}

function sanitizeSlug(rawSlug, usedSlugs) {
  let base = String(rawSlug || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (!base) base = `community-digest-${Date.now()}`;
  let slug = base;
  let i = 2;
  while (usedSlugs.has(slug)) {
    slug = `${base}-${i}`;
    i += 1;
  }
  return slug;
}

function assertSafeContent(payload) {
  const serialized = JSON.stringify(payload);
  const hit = serialized.match(PROHIBITED_PATTERN);
  if (hit) {
    throw new Error(`Prohibited term detected in generated output: ${hit[0]}`);
  }
}

function formatNoteMarkdown({ lang, slug, dateStr, category, coverRatio, productCta, sourceUrl, sourceLabel, block }) {
  const slides = [
    { src: `/notes/${slug}/cover-${lang}.png`, caption: block.slideCaptions?.[0] || block.title },
    { src: `/notes/${slug}/slide-2-${lang}.png`, caption: block.slideCaptions?.[1] || (lang === 'zh' ? '核心拆解' : 'Key Breakdown') },
    { src: `/notes/${slug}/slide-3-${lang}.png`, caption: block.slideCaptions?.[2] || (lang === 'zh' ? '可执行清单' : 'Action Checklist') },
  ];

  const lines = [
    '---',
    `title: ${JSON.stringify(block.title)}`,
    `summary: ${JSON.stringify(block.summary)}`,
    `date: ${dateStr}`,
    `lang: ${lang}`,
    `translationKey: ${slug}`,
    `category: ${category}`,
    `sourceType: digest`,
    `sourceUrl: ${JSON.stringify(sourceUrl)}`,
    `sourceLabel: ${JSON.stringify(sourceLabel)}`,
    'tags:',
    ...(block.tags || []).slice(0, 4).map((t) => `  - ${JSON.stringify(String(t))}`),
    `cover: ${JSON.stringify(`/notes/${slug}/cover-${lang}.png`)}`,
    `coverRatio: ${JSON.stringify(coverRatio === '4/3' ? '4/3' : '3/4')}`,
    `productCta: ${productCta}`,
    'takeaways:',
    ...(block.takeaways || []).slice(0, 3).map((t) => `  - ${JSON.stringify(String(t))}`),
    'slides:',
    ...slides.flatMap((s) => [`  - src: ${JSON.stringify(s.src)}`, `    caption: ${JSON.stringify(s.caption)}`]),
    '---',
    '',
    String(block.markdown || '').trim(),
    '',
  ];
  return lines.join('\n');
}

async function main() {
  loadLocalEnv();
  const opts = parseArgs(process.argv.slice(2));
  const dedup = loadDedupState();

  const tasks = [];
  if (opts.sources.includes('hn')) tasks.push(fetchHackerNews(dedup.urls));
  if (opts.sources.includes('reddit')) tasks.push(fetchReddit(dedup.urls));
  if (opts.sources.includes('github')) tasks.push(fetchGitHubTrending(dedup.urls));

  const buckets = await Promise.all(tasks);
  const picked = selectBalancedCandidates(buckets, opts.count);

  if (picked.length === 0) {
    console.log('No new community topics found after deduplication.');
    return;
  }

  console.log(`Selected ${picked.length} candidate(s):`);
  picked.forEach((item, idx) => {
    console.log(
      `${idx + 1}. [${item.sourceLabel}] ${item.title}\n   Score=${Math.round(item.score)} | Points=${item.points} | Comments=${item.commentsCount} | Extracted=${item.comments.length}\n   URL: ${item.sourceUrl}`,
    );
  });

  if (opts.dryRun) {
    console.log('\nDry-run complete. Re-run without --dry-run (with GEMINI_API_KEY) to generate notes.');
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    console.error('Missing GEMINI_API_KEY. Set it in .env.local or environment variables.');
    process.exit(1);
  }

  const today = new Date().toISOString().slice(0, 10);
  let generatedCount = 0;

  for (const item of picked) {
    console.log(`\nSynthesizing: ${item.title}`);
    try {
      const result = await synthesizeWithGemini(item);
      assertSafeContent(result);

      const slug = sanitizeSlug(result.slug, dedup.slugs);
      dedup.slugs.add(slug);
      dedup.urls.add(item.sourceUrl);

      const noteDir = path.join(NOTES_DIR, slug);
      fs.mkdirSync(noteDir, { recursive: true });

      fs.writeFileSync(
        path.join(noteDir, 'zh.md'),
        formatNoteMarkdown({
          lang: 'zh',
          slug,
          dateStr: today,
          category: result.category,
          coverRatio: result.coverRatio,
          productCta: result.productCta,
          sourceUrl: item.sourceUrl,
          sourceLabel: item.sourceLabel,
          block: result.zh,
        }),
        'utf8',
      );

      fs.writeFileSync(
        path.join(noteDir, 'en.md'),
        formatNoteMarkdown({
          lang: 'en',
          slug,
          dateStr: today,
          category: result.category,
          coverRatio: result.coverRatio,
          productCta: result.productCta,
          sourceUrl: item.sourceUrl,
          sourceLabel: item.sourceLabelEn,
          block: result.en,
        }),
        'utf8',
      );

      dedup.history.processedUrls.push(item.sourceUrl);
      dedup.history.processedSlugs.push(slug);
      generatedCount += 1;
      console.log(`✓ Wrote src/content/notes/${slug}/{zh,en}.md`);
    } catch (err) {
      console.error(`✗ Skipped "${item.title}": ${err.message}`);
    }
  }

  if (generatedCount > 0) {
    fs.writeFileSync(HISTORY_PATH, `${JSON.stringify(dedup.history, null, 2)}\n`, 'utf8');
    console.log('\nGenerating cover & slide PNGs...');
    execFileSync('python3', ['scripts/gen-covers.py'], { cwd: ROOT, stdio: 'inherit' });
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
