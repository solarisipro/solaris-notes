#!/usr/bin/env node
/**
 * Build a lightweight live AI Radar JSON feed from official AI RSS feeds,
 * HN AI stories, and recent GitHub rising repos.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROHIBITED_PATTERN,
  fetchAiRssFeeds,
  fetchGitHubTrending,
  fetchHackerNews,
  fetchRedditArcticShift,
  fetchTelegramChannels,
  loadLocalEnv,
  truncate,
} from './lib/sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    out: path.join(ROOT, 'public', 'radar.json'),
    limit: 10,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) {
      opts.out = path.resolve(ROOT, argv[i + 1]);
      i += 1;
    } else if (arg === '--limit' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (!Number.isNaN(n)) opts.limit = Math.min(Math.max(n, 1), 12);
      i += 1;
    }
  }
  return opts;
}

function pickBalancedRadarItems(buckets, limit) {
  const seen = new Set();
  const queues = buckets.map((b) => [...b]);
  const picked = [];

  while (picked.length < limit) {
    let added = false;
    for (const q of queues) {
      while (q.length > 0 && seen.has(q[0].sourceUrl)) {
        q.shift();
      }
      if (q.length > 0 && picked.length < limit) {
        const next = q.shift();
        seen.add(next.sourceUrl);
        if (!PROHIBITED_PATTERN.test(`${next.title} ${next.summaryText} ${next.sourceUrl}`)) {
          picked.push(next);
          added = true;
        }
      }
    }
    if (!added) break;
  }
  return picked;
}

const RADAR_SCHEMA = {
  type: 'OBJECT',
  required: ['items'],
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['index', 'tag', 'zhTitle', 'zhSummary', 'enTitle', 'enSummary'],
        properties: {
          index: { type: 'INTEGER' },
          tag: { type: 'STRING', enum: ['model', 'tool', 'oss', 'agent', 'industry'] },
          zhTitle: { type: 'STRING' },
          zhSummary: { type: 'STRING' },
          enTitle: { type: 'STRING' },
          enSummary: { type: 'STRING' },
        },
      },
    },
  },
};

async function enrichWithGemini(items) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || items.length === 0) return null;

  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const baseUrl = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(
    /\/+$/,
    '',
  );

  const numberedList = items
    .map(
      (item, idx) =>
        `[${idx}] Source=${item.sourceShort} | Title=${item.title} | Context=${truncate(item.summaryText || item.title, 220)}`,
    )
    .join('\n');

  const prompt = [
    'You are the live news desk editor for Solaris Notes (notes.solaris-sub.xyz).',
    'Rewrite each numbered AI/dev item below into crisp bilingual headlines and 1-sentence factual takeaways.',
    '',
    'Rules:',
    '- Preserve the exact `index` integer.',
    '- `tag`: choose one of model, tool, oss, agent, industry.',
    '- `zhTitle`: <= 36 Chinese chars, factual and concrete (no clickbait).',
    '- `zhSummary`: 1 concise Chinese sentence <= 65 chars explaining why developers care.',
    '- `enTitle`: <= 82 chars, crisp.',
    '- `enSummary`: 1 concise English sentence <= 115 chars.',
    '- Strictly factual to the input; never invent benchmarks or prohibited domestic domains.',
    '',
    'ITEMS:',
    numberedList,
  ].join('\n');

  const res = await fetch(`${baseUrl}/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.25,
        responseMimeType: 'application/json',
        responseSchema: RADAR_SCHEMA,
      },
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }

  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw new Error('Empty Gemini radar response');
  const parsed = JSON.parse(raw);
  const byIndex = new Map();
  for (const row of parsed.items || []) {
    byIndex.set(row.index, row);
  }
  return byIndex;
}

async function main() {
  loadLocalEnv(ROOT);
  const opts = parseArgs(process.argv.slice(2));

  const [rssItems, hnItems, ghItems, redditItems, tgItems] = await Promise.all([
    fetchAiRssFeeds(new Set(), { maxAgeHours: 72 }),
    fetchHackerNews(new Set(), { aiOnly: true, fetchComments: false }),
    fetchGitHubTrending(new Set(), { days: 2 }),
    fetchRedditArcticShift(new Set(), { maxAgeHours: 48 }),
    fetchTelegramChannels(new Set(), { maxAgeHours: 48 }),
  ]);

  const rssBySource = new Map();
  for (const item of rssItems) {
    if (!rssBySource.has(item.sourceShort)) rssBySource.set(item.sourceShort, []);
    rssBySource.get(item.sourceShort).push(item);
  }

  const picked = pickBalancedRadarItems(
    [redditItems, ghItems, tgItems, hnItems, ...rssBySource.values()],
    opts.limit,
  );

  let translatedMap = null;
  try {
    translatedMap = await enrichWithGemini(picked);
  } catch (err) {
    console.warn(`[warn] Gemini radar translation skipped, using raw titles: ${err.message}`);
  }

  const outputItems = [];
  for (let i = 0; i < picked.length; i += 1) {
    const raw = picked[i];
    const ai = translatedMap?.get(i);
    const zhTitle = ai?.zhTitle && !PROHIBITED_PATTERN.test(ai.zhTitle) ? ai.zhTitle : raw.title;
    const zhSummary =
      ai?.zhSummary && !PROHIBITED_PATTERN.test(ai.zhSummary)
        ? ai.zhSummary
        : truncate(raw.summaryText || raw.title, 70);
    const enTitle = ai?.enTitle && !PROHIBITED_PATTERN.test(ai.enTitle) ? ai.enTitle : raw.title;
    const enSummary =
      ai?.enSummary && !PROHIBITED_PATTERN.test(ai.enSummary)
        ? ai.enSummary
        : truncate(raw.summaryText || raw.title, 115);

    const record = {
      id: `${raw.source}-${Buffer.from(raw.sourceUrl).toString('base64url').slice(0, 12)}`,
      source: raw.sourceShort,
      tag: ai?.tag || raw.defaultTag || 'industry',
      url: raw.sourceUrl,
      publishedAt: raw.publishedAt || new Date().toISOString(),
      zh: { title: truncate(zhTitle, 64), summary: truncate(zhSummary, 90) },
      en: { title: truncate(enTitle, 96), summary: truncate(enSummary, 140) },
    };

    if (!PROHIBITED_PATTERN.test(JSON.stringify(record))) {
      outputItems.push(record);
    }
  }

  const payload = {
    updatedAt: new Date().toISOString(),
    sourcesCount: new Set(outputItems.map((i) => i.source)).size,
    items: outputItems,
  };

  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${outputItems.length} radar items -> ${opts.out}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
