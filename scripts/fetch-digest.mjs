#!/usr/bin/env node
/**
 * Fetch high-signal AI & indie-dev discussions (HN, AI RSS, GitHub 4-day rising)
 * or a single breaking URL (--url), synthesize bilingual Solaris Notes playbooks
 * via Gemini, and generate cover/slide PNGs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PROHIBITED_PATTERN,
  fetchAiRssFeeds,
  fetchGitHubTrending,
  fetchHackerNews,
  fetchRedditArcticShift,
  fetchSingleUrlCandidate,
  fetchTelegramChannels,
  loadLocalEnv,
} from './lib/sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const NOTES_DIR = path.join(ROOT, 'src', 'content', 'notes');
const HISTORY_PATH = path.join(ROOT, 'scripts', 'digest-history.json');

const DEFAULT_SOURCES = ['hn', 'rss', 'reddit', 'github'];

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    force: false,
    count: 1,
    url: '',
    note: '',
    sources: DEFAULT_SOURCES,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--count' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (!Number.isNaN(n)) opts.count = Math.min(Math.max(n, 1), 10);
      i += 1;
    } else if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[i + 1].trim();
      i += 1;
    } else if (arg === '--note' && argv[i + 1]) {
      opts.note = argv[i + 1].trim();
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
    'Turn the following REAL community discussion or AI release into a sharp, Xiaohongshu-style bilingual (Chinese + English) breakdown.',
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
    '  * markdown: comprehensive, practical playbook (700-1200 chars in zh, equivalent depth in en) using "## " headings: (1) Quick Diagnostic / Overview Table in Markdown (`| Symptom or Scenario / 场景 | Key Change or Root Cause / 核心变化与原因 | Actionable Approach / 可执行方案 | Trade-offs / 注意事项 |`), (2) Step-by-step verified workflows, specs, or solutions from the source (include concrete paths, commands, parameters, pricing/limits, or copyable templates — never vague advice like "be careful" without telling how), (3) Verification & checklist (how to adopt or verify + edge cases). Keep strictly factual to the provided source; NEVER invent URLs or fake benchmarks; NEVER mention any Chinese domestic ICP/store domains.',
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
  const zhLen = String(payload?.zh?.markdown || '').trim().length;
  const enLen = String(payload?.en?.markdown || '').trim().length;
  if (zhLen < 300 || enLen < 300) {
    throw new Error(`Generated markdown too short (zh=${zhLen}, en=${enLen})`);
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

/**
 * Format a Date into YYYY-MM-DD in Asia/Shanghai (UTC+8) so early-morning
 * Beijing runs do not get stamped with the previous UTC calendar day.
 */
export function formatShanghaiDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

async function main() {
  loadLocalEnv(ROOT);
  const opts = parseArgs(process.argv.slice(2));
  const dedup = loadDedupState();

  let picked = [];
  if (opts.url) {
    const candidate = await fetchSingleUrlCandidate(opts.url, opts.note);
    if (!opts.force && dedup.urls.has(candidate.sourceUrl)) {
      console.log(`URL already processed (pass --force to regenerate): ${candidate.sourceUrl}`);
      return;
    }
    picked = [candidate];
  } else {
    const tasks = [];
    if (opts.sources.includes('hn')) tasks.push(fetchHackerNews(dedup.urls, { aiOnly: false, fetchComments: true }));
    if (opts.sources.includes('rss')) tasks.push(fetchAiRssFeeds(dedup.urls, { maxAgeHours: 72 }));
    if (opts.sources.includes('github')) tasks.push(fetchGitHubTrending(dedup.urls, { days: 4 }));
    if (opts.sources.includes('reddit')) tasks.push(fetchRedditArcticShift(dedup.urls, { maxAgeHours: 72 }));
    if (opts.sources.includes('tg')) tasks.push(fetchTelegramChannels(dedup.urls, { maxAgeHours: 72 }));

    const buckets = await Promise.all(tasks);
    picked = selectBalancedCandidates(buckets, opts.count);
  }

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

  const today = formatShanghaiDate();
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

      if (!dedup.history.processedUrls.includes(item.sourceUrl)) {
        dedup.history.processedUrls.push(item.sourceUrl);
      }
      if (!dedup.history.processedSlugs.includes(slug)) {
        dedup.history.processedSlugs.push(slug);
      }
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
