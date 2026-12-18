#!/usr/bin/env node
/**
 * Fetch high-signal free AI tiers, student perks, free cloud infra, and open-source
 * cost-saving deals (HN, AI/Cloud RSS, Reddit, GitHub) or a single URL (--url),
 * filter strictly via an AI value gate, synthesize practical bilingual guides via Gemini,
 * and generate a shared 16:9 Gemini illustration cover.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PROHIBITED_PATTERN,
  fetchAiRssFeeds,
  fetchGitHubTrending,
  fetchHackerNews,
  fetchRedditArcticShift,
  fetchSingleUrlCandidate,
  fetchTelegramChannels,
  fetchVertexSearchDeals,
  loadLocalEnv,
} from './lib/sources.mjs';
import { generateCoverWithGemini } from './gen-cover-gemini.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const NOTES_DIR = path.join(ROOT, 'src', 'content', 'notes');
const HISTORY_PATH = path.join(ROOT, 'scripts', 'digest-history.json');

const DEFAULT_SOURCES = ['search', 'reddit', 'rss', 'github', 'hn'];

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || status >= 500;
}

function stripJsonCodeFence(text) {
  const raw = String(text || '').trim();
  const match = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = match ? match[1].trim() : raw;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

function writeStepSummary(rows) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath || !Array.isArray(rows) || rows.length === 0) return;
  const lines = [
    '## Solaris Notes Digest Summary',
    '',
    ...rows.map((r) => `- ${r}`),
    '',
  ];
  try {
    fs.appendFileSync(summaryPath, lines.join('\n'), 'utf8');
  } catch (err) {
    console.warn(`[warn] Failed to write GITHUB_STEP_SUMMARY: ${err.message}`);
  }
}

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
  required: [
    'worthPublishing',
    'relevanceScore',
    'feasibilityVerdict',
    'commentCheckSummary',
    'rejectReason',
    'slug',
    'category',
    'dealStatus',
    'cardRequired',
    'deadline',
    'productCta',
    'coverVisualPrompt',
    'zh',
    'en',
  ],
  properties: {
    worthPublishing: { type: 'BOOLEAN' },
    relevanceScore: { type: 'INTEGER' },
    feasibilityVerdict: {
      type: 'STRING',
      enum: ['verified_working', 'conditional', 'expired_or_broken', 'unverified'],
    },
    commentCheckSummary: { type: 'STRING' },
    rejectReason: { type: 'STRING' },
    slug: { type: 'STRING' },
    category: { type: 'STRING', enum: ['free-ai', 'student-perks', 'free-cloud', 'oss-deals'] },
    dealStatus: { type: 'STRING', enum: ['evergreen', 'limited', 'alert'] },
    cardRequired: { type: 'STRING', enum: ['no', 'yes', 'student'] },
    deadline: { type: 'STRING' },
    productCta: { type: 'STRING', enum: ['solaris-hub', 'cultucore', 'redditlead', 'mv3-kit'] },
    coverVisualPrompt: { type: 'STRING' },
    zh: {
      type: 'OBJECT',
      required: ['title', 'summary', 'benefitHighlight', 'tags', 'takeaways', 'markdown'],
      properties: {
        title: { type: 'STRING' },
        summary: { type: 'STRING' },
        benefitHighlight: { type: 'STRING' },
        tags: { type: 'ARRAY', items: { type: 'STRING' } },
        takeaways: { type: 'ARRAY', items: { type: 'STRING' } },
        markdown: { type: 'STRING' },
      },
    },
    en: {
      type: 'OBJECT',
      required: ['title', 'summary', 'benefitHighlight', 'tags', 'takeaways', 'markdown'],
      properties: {
        title: { type: 'STRING' },
        summary: { type: 'STRING' },
        benefitHighlight: { type: 'STRING' },
        tags: { type: 'ARRAY', items: { type: 'STRING' } },
        takeaways: { type: 'ARRAY', items: { type: 'STRING' } },
        markdown: { type: 'STRING' },
      },
    },
  },
};

async function callSolarisAiProxySynthesis(prompt) {
  const proxyUrl = (process.env.SOLARIS_AI_PROXY_URL || '').trim();
  const internalToken = (process.env.SOLARIS_INTERNAL_AI_TOKEN || '').trim();
  if (!proxyUrl || !internalToken) {
    throw new Error('SOLARIS_AI_PROXY_URL or SOLARIS_INTERNAL_AI_TOKEN is not configured');
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(proxyUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${internalToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          temperature: 0.35,
          max_tokens: 8192,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are the chief editor of Solaris Notes. Return ONLY one valid raw JSON object matching the requested schema, with no markdown prose outside JSON.',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(90000),
      });

      if (!res.ok) {
        const errText = await res.text();
        const err = new Error(`Solaris AI Proxy HTTP ${res.status}: ${errText.slice(0, 300)}`);
        if (attempt < 2 && isRetryableStatus(res.status)) {
          console.warn(`[warn] ${err.message}; retrying in 2s...`);
          await sleepMs(2000);
          lastErr = err;
          continue;
        }
        throw err;
      }

      const data = await res.json();
      const rawContent = data?.choices?.[0]?.message?.content;
      if (!rawContent) {
        throw new Error('Solaris AI Proxy returned empty message content');
      }
      return JSON.parse(stripJsonCodeFence(rawContent));
    } catch (err) {
      lastErr = err;
      const retryableNetwork = /timeout|abort|fetch failed|ECONN|ETIMEDOUT/i.test(err?.message || '');
      if (attempt < 2 && retryableNetwork) {
        console.warn(`[warn] Solaris AI Proxy transient error (${err.message}); retrying in 2s...`);
        await sleepMs(2000);
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error('Solaris AI Proxy synthesis failed');
}

async function callVertexGatewaySynthesis(prompt) {
  const gatewayUrl = (process.env.VERTEX_GATEWAY_URL || '').trim();
  const gatewayApiKey = (process.env.VERTEX_GATEWAY_API_KEY || '').trim();
  if (!gatewayUrl || !gatewayApiKey) {
    throw new Error('VERTEX_GATEWAY_URL or VERTEX_GATEWAY_API_KEY is not configured');
  }

  const base = gatewayUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
  const model = process.env.VERTEX_CHAT_MODEL || 'gemini-3.8-flash';
  const endpoint = `${base}/v1/chat/completions`;

  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gatewayApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          temperature: 0.35,
          max_tokens: 8192,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are the chief editor of Solaris Notes. Return ONLY one valid raw JSON object matching the requested schema, with no markdown prose outside JSON.',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(90000),
      });

      if (!res.ok) {
        const errText = await res.text();
        const err = new Error(`Vertex Gateway HTTP ${res.status}: ${errText.slice(0, 300)}`);
        if (attempt < 2 && isRetryableStatus(res.status)) {
          console.warn(`[warn] ${err.message}; retrying in 2s...`);
          await sleepMs(2000);
          lastErr = err;
          continue;
        }
        throw err;
      }

      const data = await res.json();
      const rawContent = data?.choices?.[0]?.message?.content;
      if (!rawContent) {
        throw new Error('Vertex Gateway returned empty message content');
      }
      return JSON.parse(stripJsonCodeFence(rawContent));
    } catch (err) {
      lastErr = err;
      const retryableNetwork = /timeout|abort|fetch failed|ECONN|ETIMEDOUT/i.test(err?.message || '');
      if (attempt < 2 && retryableNetwork) {
        console.warn(`[warn] Vertex Gateway transient error (${err.message}); retrying in 2s...`);
        await sleepMs(2000);
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error('Vertex Gateway synthesis failed');
}

async function callAiStudioSynthesis(prompt) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
  const baseUrl = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(
    /\/+$/,
    '',
  );
  const endpoint = `${baseUrl}/v1beta/models/${model}:generateContent`;

  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.35,
            responseMimeType: 'application/json',
            responseSchema: GEMINI_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(60000),
      });

      if (!res.ok) {
        const errText = await res.text();
        const err = new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 300)}`);
        if (attempt < 2 && isRetryableStatus(res.status)) {
          console.warn(`[warn] ${err.message}; retrying in 2s...`);
          await sleepMs(2000);
          lastErr = err;
          continue;
        }
        throw err;
      }

      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new Error('Gemini returned empty response text');
      }
      return JSON.parse(stripJsonCodeFence(rawText));
    } catch (err) {
      lastErr = err;
      const retryableNetwork = /timeout|abort|fetch failed|ECONN|ETIMEDOUT/i.test(err?.message || '');
      if (attempt < 2 && retryableNetwork) {
        console.warn(`[warn] AI Studio transient error (${err.message}); retrying in 2s...`);
        await sleepMs(2000);
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error('AI Studio synthesis failed');
}

async function synthesizeWithGemini(item) {
  const prompt = [
    'You are the chief editor of Solaris Notes (solaris-sub.xyz), a high-signal site dedicated to FREE AI tiers, API quotas, student/education perks, always-free cloud infrastructure, and practical open-source cost-saving alternatives.',
    '',
    'STEP 1 — STRICT VALUE & FEASIBILITY GATE:',
    'Score this candidate from 0 to 10 (`relevanceScore`) for users hunting free AI tools, free API credits, student discounts, free cloud/hosting tiers, or major open-source cost drops.',
    'Perform a COMMENT-BASED FEASIBILITY AUDIT on `Top Comments` (Chinese or English user replies/feedback):',
    '- If bottom comments or community feedback indicate the offer is EXPIRED, OUT OF STOCK, PATCHED, FAKE, or BROKEN (e.g., 已黄 / 已失效 / 无法领取 / 假羊毛 / expired / patched / broken / scam), you MUST set `feasibilityVerdict: "expired_or_broken"` and `worthPublishing: false`.',
    '- If comments show it works ONLY under specific conditions (card verification, specific region/IP, student ID, tight rate limits), set `feasibilityVerdict: "conditional"` and explicitly document those comment-verified caveats in `commentCheckSummary` and the article.',
    '- Set `feasibilityVerdict: "verified_working"` when comments/evidence confirm it is actively working, or `"unverified"` if no comment evidence exists yet.',
    '- Set `worthPublishing: false` and score <= 5 if the source is off-topic (politics, healthcare, general business drama, fiction/books, vague AI hype/opinion without an actionable free tool, quota, discount, or open-source cost-saving workflow).',
    '- Set `worthPublishing: false` if it involves piracy, cracked software, leaked keys, fake .edu emails, or anything violating Google AdSense policies.',
    '- Only set `worthPublishing: true` with `relevanceScore >= 7` when a reader actually gets a concrete free tier, credit, student perk, free self-hostable alternative, or step-by-step cost-saving method AND it is NOT `expired_or_broken`.',
    '',
    'STEP 2 — BILINGUAL GUIDE GENERATION (only matters when worthPublishing is true):',
    '- Source posts may be in Chinese (e.g. X Chinese threads, Linux.do, V2EX) OR English (X, Reddit, HN, official blogs). Always produce equally sharp, natural `zh` and `en` editions.',
    '- slug: lowercase kebab-case ASCII slug (3-6 words, max 48 chars).',
    '- category: free-ai | student-perks | free-cloud | oss-deals.',
    '- dealStatus: evergreen | limited | alert.',
    '- cardRequired: no | yes | student.',
    '- deadline: YYYY-MM-DD if time-limited, or "" if evergreen/unspecified.',
    '- productCta: solaris-hub | cultucore | redditlead | mv3-kit.',
    '- coverVisualPrompt: concise English art direction (1-2 sentences) describing a minimalist modern editorial tech illustration metaphor for this deal. STRICTLY NO text, letters, numbers, or logos in the image.',
    '- zh tone: plainspoken, engineering-focused developer tone — cut corporate fluff, tell readers right away whether it is worth adopting, how much it saves, and whether a card is required.',
    '- en tone: crisp, native "Free AI Tiers & Dev Perks" guide for international developers searching Google.',
    '- Both zh and en must have:',
    '  * title: punchy, direct benefit-first title (zh <= 34 chars, en <= 72 chars).',
    '  * summary: 1-2 sentence honest hook with exact quota/perk if available.',
    '  * benefitHighlight: 1 short scannable line (<= 26 chars zh / <= 55 chars en, e.g. "免绑卡 · 每日免费 1500 次调用").',
    '  * tags: 3 concise tags.',
    '  * takeaways: exactly 3 crisp one-line takeaways.',
    '  * markdown: 700-1300 chars in zh (equivalent depth in en) with 3 "## " sections:',
    '    1. 一句话结论与福利速查表 / Quick Verdict & Perks Table (`| 项 / Item | 详情 / Details | 说明 / Notes |` covering 免费额度/省钱幅度, 绑卡与门槛, 适用人群, 截止时间, 评论区可行性结论).',
    '    2. 配置与实操步骤 / Step-by-Step Setup & Usage Guide (concrete commands, URLs, flags, or exact steps from the source; never invent fake URLs or benchmarks).',
    '    3. 评论区实测与避坑清单 / Community Verification & Pitfalls (summarize real user feedback/caveats from comments, auto-renewal warnings, rate limits, regional restrictions, and strict compliance — never advise piracy/cracks/fake IDs).',
    '- NEVER mention vendorakit, 云创, ICP, or yunti.',
    '',
    'OUTPUT JSON SCHEMA (return ONLY a single valid JSON object with these exact keys):',
    '{"worthPublishing":boolean,"relevanceScore":integer,"feasibilityVerdict":"verified_working|conditional|expired_or_broken|unverified","commentCheckSummary":string,"rejectReason":string,"slug":string,"category":"free-ai|student-perks|free-cloud|oss-deals","dealStatus":"evergreen|limited|alert","cardRequired":"no|yes|student","deadline":string,"productCta":"solaris-hub|cultucore|redditlead|mv3-kit","coverVisualPrompt":string,"zh":{"title":string,"summary":string,"benefitHighlight":string,"tags":[string],"takeaways":[string],"markdown":string},"en":{"title":string,"summary":string,"benefitHighlight":string,"tags":[string],"takeaways":[string],"markdown":string}}',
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

  const hasProxy = Boolean(
    (process.env.SOLARIS_AI_PROXY_URL || '').trim() && (process.env.SOLARIS_INTERNAL_AI_TOKEN || '').trim(),
  );
  const hasVertex = Boolean(
    (process.env.VERTEX_GATEWAY_URL || '').trim() && (process.env.VERTEX_GATEWAY_API_KEY || '').trim(),
  );
  const hasAiStudio = Boolean((process.env.GEMINI_API_KEY || '').trim());

  let parsed = null;
  let primaryErr = null;

  if (hasProxy) {
    try {
      parsed = await callSolarisAiProxySynthesis(prompt);
    } catch (err) {
      primaryErr = err;
      console.warn(`[warn] Solaris AI Proxy synthesis failed, trying fallback if configured: ${err.message}`);
    }
  }

  if (!parsed && hasVertex) {
    try {
      parsed = await callVertexGatewaySynthesis(prompt);
    } catch (err) {
      primaryErr = primaryErr || err;
      console.warn(`[warn] Vertex Gateway synthesis failed, trying fallback if configured: ${err.message}`);
    }
  }

  if (!parsed && hasAiStudio) {
    parsed = await callAiStudioSynthesis(prompt);
  }

  if (!parsed) {
    throw primaryErr || new Error('No AI synthesis backend available');
  }

  if (typeof parsed.worthPublishing !== 'boolean') {
    parsed.worthPublishing = Boolean(parsed.worthPublishing);
  }
  return parsed;
}

function sanitizeSlug(rawSlug, usedSlugs) {
  let base = String(rawSlug || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (!base) base = `free-ai-deal-${Date.now()}`;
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

function formatNoteMarkdown({
  lang,
  slug,
  dateStr,
  category,
  dealStatus,
  cardRequired,
  deadline,
  cover,
  productCta,
  sourceUrl,
  sourceLabel,
  block,
}) {
  const lines = [
    '---',
    `title: ${JSON.stringify(block.title)}`,
    `summary: ${JSON.stringify(block.summary)}`,
    `date: ${dateStr}`,
    `lang: ${lang}`,
    `translationKey: ${slug}`,
    `category: ${category}`,
    `dealStatus: ${dealStatus || 'evergreen'}`,
    `cardRequired: ${cardRequired || 'no'}`,
    ...(deadline ? [`deadline: ${JSON.stringify(deadline)}`] : []),
    `benefitHighlight: ${JSON.stringify(block.benefitHighlight || block.summary)}`,
    `sourceType: digest`,
    `sourceUrl: ${JSON.stringify(sourceUrl)}`,
    `sourceLabel: ${JSON.stringify(sourceLabel)}`,
    'tags:',
    ...(block.tags || []).slice(0, 4).map((t) => `  - ${JSON.stringify(String(t))}`),
    ...(cover ? [`cover: ${JSON.stringify(cover)}`] : []),
    `coverRatio: "16/9"`,
    `productCta: ${productCta}`,
    'takeaways:',
    ...(block.takeaways || []).slice(0, 3).map((t) => `  - ${JSON.stringify(String(t))}`),
    '---',
    '',
    String(block.markdown || '').trim(),
    '',
  ];
  return lines.join('\n');
}

/**
 * Format a Date into YYYY-MM-DD in Asia/Shanghai (UTC+8).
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
  const summaryRows = [];
  if (opts.url) {
    try {
      const candidate = await fetchSingleUrlCandidate(opts.url, opts.note);
      if (!opts.force && dedup.urls.has(candidate.sourceUrl)) {
        const msg = `URL already processed (pass --force to regenerate): ${candidate.sourceUrl}`;
        console.log(msg);
        summaryRows.push(`ℹ️ Skipped (already published): \`${candidate.sourceUrl}\``);
        writeStepSummary(summaryRows);
        return;
      }
      picked = [candidate];
    } catch (err) {
      const errMsg = `Failed to fetch URL ${opts.url}: ${err.message}`;
      console.error(`✗ ${errMsg}`);
      summaryRows.push(`❌ **Error**: ${errMsg}`);
      writeStepSummary(summaryRows);
      process.exit(1);
    }
  } else {
    const tasks = [];
    if (opts.sources.includes('search')) tasks.push(fetchVertexSearchDeals(dedup.urls, { langs: ['zh', 'en'] }));
    if (opts.sources.includes('reddit')) tasks.push(fetchRedditArcticShift(dedup.urls, { maxAgeHours: 72 }));
    if (opts.sources.includes('rss')) tasks.push(fetchAiRssFeeds(dedup.urls, { maxAgeHours: 72 }));
    if (opts.sources.includes('github')) tasks.push(fetchGitHubTrending(dedup.urls, { days: 4 }));
    if (opts.sources.includes('hn')) tasks.push(fetchHackerNews(dedup.urls, { aiOnly: true, fetchComments: true }));
    if (opts.sources.includes('tg')) tasks.push(fetchTelegramChannels(dedup.urls, { maxAgeHours: 72 }));

    const buckets = await Promise.all(tasks);
    picked = selectBalancedCandidates(buckets, opts.count);
  }

  if (picked.length === 0) {
    console.log('No new deal or free-tier candidates found after filtering.');
    summaryRows.push('ℹ️ No new deal or free-tier candidates found after filtering.');
    writeStepSummary(summaryRows);
    return;
  }

  console.log(`Selected ${picked.length} candidate(s):`);
  picked.forEach((item, idx) => {
    console.log(
      `${idx + 1}. [${item.sourceLabel}] ${item.title}\n   Score=${Math.round(item.score)} | Points=${item.points} | Comments=${item.commentsCount}\n   URL: ${item.sourceUrl}`,
    );
  });

  if (opts.dryRun) {
    console.log('\nDry-run complete. Re-run without --dry-run (with Vertex Gateway or GEMINI_API_KEY) to synthesize and publish.');
    return;
  }

  const hasProxy = Boolean(
    (process.env.SOLARIS_AI_PROXY_URL || '').trim() && (process.env.SOLARIS_INTERNAL_AI_TOKEN || '').trim(),
  );
  const hasVertex = Boolean(
    (process.env.VERTEX_GATEWAY_URL || '').trim() && (process.env.VERTEX_GATEWAY_API_KEY || '').trim(),
  );
  const hasAiStudio = Boolean((process.env.GEMINI_API_KEY || '').trim());
  if (!hasProxy && !hasVertex && !hasAiStudio) {
    console.error('Missing Solaris AI Proxy, Vertex Gateway credentials, and GEMINI_API_KEY.');
    process.exit(1);
  }

  const today = formatShanghaiDate();
  let historyUpdated = false;
  let hadManualError = false;

  for (const item of picked) {
    console.log(`\nEvaluating & synthesizing: ${item.title}`);
    try {
      const result = await synthesizeWithGemini(item);
      const bypassGate = Boolean(opts.url && opts.force);

      if (
        !bypassGate &&
        (result.feasibilityVerdict === 'expired_or_broken' ||
          !result.worthPublishing ||
          Number(result.relevanceScore || 0) < 7)
      ) {
        const reason = result.rejectReason || result.commentCheckSummary || 'low feasibility or relevance';
        console.log(
          `↷ Rejected by gate (worth=${result.worthPublishing}, score=${result.relevanceScore}, feasibility=${result.feasibilityVerdict}): ${reason}`,
        );
        summaryRows.push(
          `↷ **Rejected by gate** (${result.feasibilityVerdict}, score=${result.relevanceScore}): ${item.title} — ${reason}`,
        );
        if (!dedup.history.processedUrls.includes(item.sourceUrl)) {
          dedup.history.processedUrls.push(item.sourceUrl);
          historyUpdated = true;
        }
        continue;
      }

      assertSafeContent(result);

      const slug = sanitizeSlug(result.slug, dedup.slugs);
      dedup.slugs.add(slug);
      dedup.urls.add(item.sourceUrl);

      const coverPath = await generateCoverWithGemini({
        slug,
        visualPrompt: result.coverVisualPrompt,
        title: result.en?.title || result.zh?.title || slug,
      });

      const noteDir = path.join(NOTES_DIR, slug);
      fs.mkdirSync(noteDir, { recursive: true });

      fs.writeFileSync(
        path.join(noteDir, 'zh.md'),
        formatNoteMarkdown({
          lang: 'zh',
          slug,
          dateStr: today,
          category: result.category,
          dealStatus: result.dealStatus,
          cardRequired: result.cardRequired,
          deadline: result.deadline,
          cover: coverPath,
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
          dealStatus: result.dealStatus,
          cardRequired: result.cardRequired,
          deadline: result.deadline,
          cover: coverPath,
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
      historyUpdated = true;
      console.log(`✓ Wrote src/content/notes/${slug}/{zh,en}.md (score=${result.relevanceScore})`);
      summaryRows.push(
        `✅ **Published** [${result.zh?.title || slug}](https://solaris-sub.xyz/notes/zh/${slug}/) (score=${result.relevanceScore}, feasibility=${result.feasibilityVerdict})`,
      );
    } catch (err) {
      console.error(`✗ Skipped "${item.title}": ${err.message}`);
      summaryRows.push(`❌ **Error** on \`${item.sourceUrl}\`: ${err.message}`);
      if (opts.url) hadManualError = true;
    }
  }

  if (historyUpdated) {
    fs.writeFileSync(HISTORY_PATH, `${JSON.stringify(dedup.history, null, 2)}\n`, 'utf8');
  }
  writeStepSummary(summaryRows);
  if (hadManualError) {
    process.exit(1);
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
