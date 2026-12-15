/**
 * Shared sources & fetch helpers for solaris-notes digest and live AI radar.
 * Uses Node.js 22 built-in fetch with zero external dependencies.
 */

import fs from 'node:fs';
import path from 'node:path';

export const USER_AGENT = 'solaris-notes-digest/2.0 (https://notes.solaris-sub.xyz)';
export const PROHIBITED_PATTERN =
  /vendorakit|云创|\bICP\b|yunti|crack(?:ed)?|keygen|pirat(?:e|ed|cy)|nulled|fake[\s-]?edu|temp[\s-]?edu|carding|binning/i;
export const AI_TOPIC_PATTERN =
  /\b(ai|llm|gpt|claude|gemini|openai|anthropic|deepseek|qwen|mistral|llama|ollama|agent|agents|mcp|cursor|codex|copilot|rag|diffusion|inference|model|reasoning|cloudflare|vercel|supabase|github|cloud|vps|docker|self-host(?:ed|ing)?|open[\s-]?source)\b/i;
export const DEAL_FREE_PATTERN =
  /\b(free|free[\s-]?tier|free[\s-]?api|quota|limit|student|education|edu|discount|credit|credits|promo|grant|trial|always[\s-]?free|zero[\s-]?cost|cost|cheaper|pricing|price|open[\s-]?source|alternative|self[\s-]?host(?:ed|ing)?|local|release|launch|open[\s-]?weights|open[\s-]?course|freebie|giveaway|perk|perks)\b/i;

export const DEFAULT_REDDIT_SUBS = ['LocalLLaMA', 'ClaudeAI', 'OpenAI', 'selfhosted'];
export const DEFAULT_TG_CHANNELS = [
  'huggingface_news',
  'ai_machinelearning_big_data',
  'githubtrending',
  'deepseek_ai',
];

export const AI_RSS_FEEDS = [
  {
    name: 'OpenAI',
    url: 'https://openai.com/news/rss.xml',
    tag: 'model',
  },
  {
    name: 'Google AI',
    url: 'https://blog.google/technology/ai/rss/',
    tag: 'model',
  },
  {
    name: 'Cloudflare',
    url: 'https://blog.cloudflare.com/rss/',
    tag: 'cloud',
  },
  {
    name: 'HuggingFace',
    url: 'https://huggingface.co/blog/feed.xml',
    tag: 'oss',
  },
  {
    name: 'SimonW',
    url: 'https://simonwillison.net/atom/everything/',
    tag: 'agent',
  },
];

export function loadLocalEnv(rootDir) {
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.join(rootDir, filename);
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

export function decodeXmlEntities(input) {
  return String(input || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&#x2F;/gi, '/')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number.parseInt(code, 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    });
}

export function stripHtml(input) {
  return decodeXmlEntities(String(input || ''))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncate(text, maxLen = 320) {
  const s = String(text || '').trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export async function fetchText(url, headers = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...headers },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.text();
}

export async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

function extractTagValue(block, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const match = block.match(re);
    if (match && match[1]) {
      return decodeXmlEntities(match[1]).trim();
    }
  }
  return '';
}

function extractEntryLink(block) {
  const atomAlt =
    block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
    block.match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i);
  if (atomAlt?.[1]) return decodeXmlEntities(atomAlt[1]).trim();

  const atomHref = block.match(/<link(?![^>]*rel=["'](?:self|enclosure|replies)["'])[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (atomHref?.[1]) return decodeXmlEntities(atomHref[1]).trim();

  const rssLink = extractTagValue(block, ['link', 'guid']);
  if (/^https?:\/\//i.test(rssLink)) return rssLink;
  return '';
}

/**
 * Lightweight RSS 2.0 / Atom parser requiring no XML dependencies.
 */
export function parseFeedXml(xml) {
  const raw = String(xml || '');
  const blocks = [
    ...Array.from(raw.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)).map((m) => m[1]),
    ...Array.from(raw.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)).map((m) => m[1]),
  ];

  const entries = [];
  for (const block of blocks) {
    const title = stripHtml(extractTagValue(block, ['title']));
    const link = extractEntryLink(block);
    const rawDate = extractTagValue(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const parsedTime = rawDate ? Date.parse(rawDate) : Number.NaN;
    const publishedAt = Number.isFinite(parsedTime) ? new Date(parsedTime).toISOString() : '';
    const summaryRaw = extractTagValue(block, ['description', 'summary', 'content:encoded', 'content']);
    const summary = truncate(stripHtml(summaryRaw), 600);

    if (!title || !link) continue;
    entries.push({
      title,
      link,
      publishedAt,
      publishedMs: Number.isFinite(parsedTime) ? parsedTime : 0,
      summary,
    });
  }
  return entries;
}

function recencyScore(publishedMs, baseScore = 40) {
  if (!publishedMs) return baseScore;
  const ageHours = Math.max(0, (Date.now() - publishedMs) / (1000 * 60 * 60));
  return Math.max(10, baseScore + Math.max(0, 72 - ageHours) * 1.6);
}

export async function fetchAiRssFeeds(seenUrls = new Set(), { maxAgeHours = 72 } = {}) {
  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const results = [];

  await Promise.all(
    AI_RSS_FEEDS.map(async (feed) => {
      try {
        const xml = await fetchText(feed.url, {
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
        });
        const entries = parseFeedXml(xml)
          .filter((entry) => {
            if (seenUrls.has(entry.link)) return false;
            if (entry.publishedMs && entry.publishedMs < cutoffMs) return false;
            return true;
          })
          .slice(0, 4);

        for (const entry of entries) {
          results.push({
            source: 'rss',
            sourceShort: feed.name,
            defaultTag: feed.tag,
            sourceLabel: `AI 前沿 · ${feed.name}`,
            sourceLabelEn: `AI Feed · ${feed.name}`,
            title: entry.title,
            articleUrl: entry.link,
            sourceUrl: entry.link,
            publishedAt: entry.publishedAt,
            points: 0,
            commentsCount: 0,
            score: recencyScore(entry.publishedMs, 65),
            summaryText: entry.summary,
            comments: [],
          });
        }
      } catch (err) {
        console.warn(`[warn] AI RSS ${feed.name} fetch failed: ${err.message}`);
      }
    }),
  );

  return results.sort((a, b) => b.score - a.score);
}

export async function fetchHackerNews(seenUrls = new Set(), { aiOnly = true, fetchComments = true } = {}) {
  try {
    const requests = [
      fetchJson('https://hn.algolia.com/api/v1/search_by_date?tags=story&numericFilters=points%3E25&hitsPerPage=40'),
    ];
    if (!aiOnly) {
      requests.unshift(fetchJson('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=24'));
    }

    const settled = await Promise.allSettled(requests);
    const byUrl = new Map();

    for (let idx = 0; idx < settled.length; idx += 1) {
      const outcome = settled[idx];
      if (outcome.status !== 'fulfilled') continue;
      const isDateStream = aiOnly || idx === settled.length - 1;
      for (const h of outcome.value?.hits || []) {
        if (!h.title || !h.objectID) continue;
        const sourceUrl = `https://news.ycombinator.com/item?id=${h.objectID}`;
        if (seenUrls.has(sourceUrl) || byUrl.has(sourceUrl)) continue;
        const haystack = `${h.title} ${h.url || ''}`;
        if (PROHIBITED_PATTERN.test(haystack)) continue;

        const isAiTopic = AI_TOPIC_PATTERN.test(haystack);
        const isDealTopic = DEAL_FREE_PATTERN.test(haystack);
        if (!isAiTopic || !isDealTopic) continue;
        if (!isDateStream && (h.num_comments || 0) < 15) continue;

        const createdMs = h.created_at ? Date.parse(h.created_at) : 0;
        const ageHours = createdMs ? Math.max(0, (Date.now() - createdMs) / (1000 * 60 * 60)) : 24;
        const freshnessBoost = Math.max(0, 48 - ageHours) * 2;
        const score = (h.num_comments || 0) * 1.3 + (h.points || 0) * 0.45 + freshnessBoost + 30;

        byUrl.set(sourceUrl, {
          source: 'hn',
          sourceShort: 'HN',
          defaultTag: isAiTopic ? 'agent' : 'industry',
          sourceLabel: '社区热议 · HN',
          sourceLabelEn: 'Community · HN',
          id: h.objectID,
          title: h.title,
          articleUrl: h.url || '',
          sourceUrl,
          publishedAt: h.created_at || '',
          points: h.points || 0,
          commentsCount: h.num_comments || 0,
          score,
          summaryText: '',
          comments: [],
        });
      }
    }

    const candidates = Array.from(byUrl.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    if (fetchComments) {
      for (const item of candidates.slice(0, 6)) {
        try {
          const detail = await fetchJson(`https://hn.algolia.com/api/v1/items/${item.id}`);
          item.comments = (detail.children || [])
            .filter((c) => c.text && !c.deleted)
            .slice(0, 12)
            .map((c) => `${c.author || 'anon'}: ${truncate(stripHtml(c.text), 300)}`);
          item.summaryText = stripHtml(detail.text || '');
        } catch {
          item.comments = [];
          item.summaryText = '';
        }
      }
    }
    return candidates;
  } catch (err) {
    console.warn(`[warn] Hacker News fetch failed: ${err.message}`);
    return [];
  }
}

export async function fetchGitHubTrending(seenUrls = new Set(), { days = 4 } = {}) {
  try {
    const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const headers = process.env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {};
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
      `created:>${sinceDate} stars:>30`,
    )}&sort=stars&order=desc&per_page=12`;
    const data = await fetchJson(url, headers);
    return (data.items || [])
      .filter((r) => {
        if (!r.description || seenUrls.has(r.html_url)) return false;
        const haystack = `${r.full_name} ${r.description} ${(r.topics || []).join(' ')}`;
        if (PROHIBITED_PATTERN.test(haystack)) return false;
        return AI_TOPIC_PATTERN.test(haystack);
      })
      .map((r) => ({
        source: 'github',
        sourceShort: 'GitHub',
        defaultTag: 'oss',
        sourceLabel: '开源热榜 · GitHub',
        sourceLabelEn: 'Trending · GitHub',
        title: `${r.full_name} — ${truncate(r.description, 100)}`,
        articleUrl: r.homepage || '',
        sourceUrl: r.html_url,
        publishedAt: r.created_at || '',
        points: r.stargazers_count || 0,
        commentsCount: r.open_issues_count || 0,
        score: (r.stargazers_count || 0) * 0.35 + (AI_TOPIC_PATTERN.test(`${r.description} ${(r.topics || []).join(' ')}`) ? 35 : 0),
        summaryText: `${r.description} | Language: ${r.language || 'Mixed'} | Topics: ${(r.topics || []).join(', ')}`,
        comments: [
          `Stars: ${r.stargazers_count}, Forks: ${r.forks_count}, Language: ${r.language || 'N/A'}`,
        ],
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  } catch (err) {
    console.warn(`[warn] GitHub Trending fetch failed: ${err.message}`);
    return [];
  }
}

export async function fetchRedditArcticShift(
  seenUrls = new Set(),
  { maxAgeHours = 48, subreddits = DEFAULT_REDDIT_SUBS } = {},
) {
  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const results = [];

  await Promise.all(
    subreddits.map(async (sub) => {
      try {
        const url = `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(sub)}&limit=35&sort=desc`;
        const data = await fetchJson(url);
        const posts = (data?.data || []).filter(Boolean);
        const subPicked = [];

        for (const p of posts) {
          if (p.over_18 || !p.title || !p.permalink) continue;
          const selftext = String(p.selftext || '').trim();
          if (selftext === '[removed]' || selftext === '[deleted]') continue;

          const createdMs = Number(p.created_utc || 0) * 1000;
          if (createdMs && createdMs < cutoffMs) continue;

          const sourceUrl = `https://www.reddit.com${p.permalink}`;
          if (seenUrls.has(sourceUrl)) continue;
          const haystack = `${p.title} ${selftext}`;
          if (PROHIBITED_PATTERN.test(haystack)) continue;
          const hasDealSignal = DEAL_FREE_PATTERN.test(haystack);
          const hasAiSignal = AI_TOPIC_PATTERN.test(haystack);
          if (!hasDealSignal && sub !== 'GeminiAI' && sub !== 'LocalLLaMA') continue;
          if (!hasAiSignal && !hasDealSignal) continue;

          const isSelf = !p.url || p.url.includes('reddit.com/r/');
          if (isSelf && selftext.length < 40 && (p.num_comments || 0) < 2 && (p.score || 0) < 3) {
            continue;
          }

          const ageHours = createdMs ? Math.max(0, (Date.now() - createdMs) / 3600000) : 12;
          const freshnessBoost = Math.max(0, 48 - ageHours) * 1.4;
          const score =
            (p.num_comments || 0) * 2.2 +
            (p.score || 0) * 0.8 +
            freshnessBoost +
            (hasDealSignal ? 25 : 0);

          subPicked.push({
            source: 'reddit',
            sourceShort: 'Reddit',
            defaultTag: sub === 'SideProject' ? 'tool' : 'model',
            sourceLabel: `Reddit · r/${sub}`,
            sourceLabelEn: `Reddit · r/${sub}`,
            id: p.id,
            title: truncate(stripHtml(p.title), 140),
            articleUrl: !isSelf ? p.url : '',
            sourceUrl,
            publishedAt: createdMs ? new Date(createdMs).toISOString() : new Date().toISOString(),
            points: p.score || 0,
            commentsCount: p.num_comments || 0,
            score,
            summaryText: truncate(stripHtml(selftext || p.title), 500),
            comments: [],
          });
        }

        subPicked.sort((a, b) => b.score - a.score);
        results.push(...subPicked.slice(0, 3));
      } catch (err) {
        console.warn(`[warn] Reddit Arctic Shift r/${sub} failed: ${err.message}`);
      }
    }),
  );

  const top = results.sort((a, b) => b.score - a.score).slice(0, 8);
  await Promise.all(
    top.slice(0, 6).map(async (item) => {
      if (!item.id) return;
      for (const lid of [`t3_${item.id}`, item.id]) {
        try {
          const cData = await fetchJson(
            `https://arctic-shift.photon-reddit.com/api/comments/search?link_id=${encodeURIComponent(lid)}&limit=12&sort=desc`,
          );
          const rows = Array.isArray(cData?.data) ? cData.data : [];
          const cleaned = rows
            .filter((c) => c?.body && c.body !== '[deleted]' && c.body !== '[removed]')
            .slice(0, 10)
            .map((c) => `${c.author || 'redditor'}: ${truncate(stripHtml(c.body), 280)}`);
          if (cleaned.length > 0) {
            item.comments = cleaned;
            break;
          }
        } catch {
          // Best-effort comment hydration
        }
      }
    }),
  );

  return top;
}

async function queryGatewayDealSearch({ lang = 'zh', topicHint = '', maxItems = 4 } = {}) {
  const gatewayUrl = (process.env.VERTEX_GATEWAY_URL || '').trim();
  const gatewayApiKey = (process.env.VERTEX_GATEWAY_API_KEY || '').trim();
  if (!gatewayUrl || !gatewayApiKey) return [];

  const base = gatewayUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
  const res = await fetch(`${base}/v1/search/deals`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${gatewayApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ lang, topicHint, maxItems }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gateway /v1/search/deals HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  return Array.isArray(data?.items) ? data.items : [];
}

/**
 * Search recent Chinese & English free AI / dev perks on X and web communities
 * via Vertex Google Search Grounding, including bottom-comment feasibility hints.
 */
export async function fetchVertexSearchDeals(
  seenUrls = new Set(),
  { langs = ['zh', 'en'], maxPerLang = 3 } = {},
) {
  const gatewayUrl = (process.env.VERTEX_GATEWAY_URL || '').trim();
  const gatewayApiKey = (process.env.VERTEX_GATEWAY_API_KEY || '').trim();
  if (!gatewayUrl || !gatewayApiKey) return [];

  const perLangLists = await Promise.all(
    langs.map(async (lang) => {
      try {
        const rawItems = await queryGatewayDealSearch({ lang, maxItems: maxPerLang + 1 });
        const mapped = [];
        for (const it of rawItems) {
          const cleanUrl = String(it?.url || '').trim();
          if (!/^https?:\/\//i.test(cleanUrl) || seenUrls.has(cleanUrl)) continue;
          const haystack = `${it.title || ''} ${it.summary || ''} ${(it.communityComments || []).join(' ')}`;
          if (PROHIBITED_PATTERN.test(haystack)) continue;
          if (it.feasibilityHint === 'expired_or_broken') continue;

          const itemLang = it.lang === 'en' ? 'en' : lang;
          const comments = [
            ...(Array.isArray(it.communityComments) ? it.communityComments.map((c) => truncate(stripHtml(c), 280)) : []),
            it.feasibilityReason ? `Feasibility check (${it.feasibilityHint || 'unverified'}): ${it.feasibilityReason}` : '',
          ].filter(Boolean);

          mapped.push({
            source: 'search',
            sourceShort: itemLang === 'zh' ? 'X/中文社区' : 'X/Web',
            defaultTag: 'deal',
            sourceLabel: itemLang === 'zh' ? 'X / 中文社区搜索' : 'X / Web Search',
            sourceLabelEn: itemLang === 'zh' ? 'X / CN Community Search' : 'X / Web Search',
            title: truncate(stripHtml(it.title || cleanUrl), 140),
            articleUrl: cleanUrl,
            sourceUrl: cleanUrl,
            publishedAt: new Date().toISOString(),
            points: 0,
            commentsCount: comments.length,
            score: it.feasibilityHint === 'verified_working' ? 140 : 110,
            summaryText: truncate(stripHtml(it.summary || it.title || ''), 500),
            comments,
          });
        }
        return mapped.slice(0, maxPerLang);
      } catch (err) {
        console.warn(`[warn] Vertex grounded search (${lang}) failed: ${err.message}`);
        return [];
      }
    }),
  );

  // Interleave zh and en items evenly
  const interleaved = [];
  const seen = new Set();
  const maxLen = Math.max(0, ...perLangLists.map((l) => l.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of perLangLists) {
      const item = list[i];
      if (item && !seen.has(item.sourceUrl)) {
        seen.add(item.sourceUrl);
        interleaved.push(item);
      }
    }
  }
  return interleaved;
}

export async function fetchTelegramChannels(
  seenUrls = new Set(),
  { maxAgeHours = 48 } = {},
) {
  const envChannels = String(process.env.TELEGRAM_CHANNELS || '')
    .split(',')
    .map((s) => s.trim().replace(/^@/, ''))
    .filter(Boolean);
  const channels = envChannels.length > 0 ? envChannels : DEFAULT_TG_CHANNELS;
  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const results = [];

  await Promise.all(
    channels.map(async (channel) => {
      try {
        const html = await fetchText(`https://t.me/s/${encodeURIComponent(channel)}`, {
          Accept: 'text/html,application/xhtml+xml',
        });
        const chunks = html.split('<div class="tgme_widget_message_wrap').slice(1);
        const picked = [];

        for (const chunk of chunks) {
          const postMatch = chunk.match(/data-post=["']([^"']+)["']/);
          const timeMatch = chunk.match(/<time[^>]*datetime=["']([^"']+)["']/i);
          const textMatch = chunk.match(/<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/i);
          if (!postMatch?.[1] || !textMatch?.[1]) continue;

          const publishedMs = timeMatch?.[1] ? Date.parse(timeMatch[1]) : 0;
          if (publishedMs && publishedMs < cutoffMs) continue;

          const sourceUrl = `https://t.me/${postMatch[1]}`;
          if (seenUrls.has(sourceUrl)) continue;

          const normalized = decodeXmlEntities(
            textMatch[1].replace(/<br\s*\/?>/gi, '\n'),
          )
            .replace(/<[^>]+>/g, ' ')
            .replace(/[ \t]+/g, ' ')
            .trim();

          if (normalized.length < 35 || PROHIBITED_PATTERN.test(normalized)) continue;

          const firstLine = normalized
            .split(/\n+/)
            .map((l) => l.trim())
            .find((l) => l.length >= 12) || normalized;
          const title = truncate(firstLine.replace(/https?:\/\/\S+/g, '').trim() || firstLine, 95);
          if (title.length < 10) continue;

          const linkMatches = Array.from(textMatch[1].matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)).map(
            (m) => m[1],
          );
          const externalUrl = linkMatches.find((u) => !u.includes('t.me/')) || '';

          const ageHours = publishedMs ? Math.max(0, (Date.now() - publishedMs) / 3600000) : 24;
          const score = Math.max(20, 90 - ageHours * 1.5);

          picked.push({
            source: 'telegram',
            sourceShort: 'TG',
            defaultTag: 'industry',
            sourceLabel: `TG · @${channel}`,
            sourceLabelEn: `TG · @${channel}`,
            title,
            articleUrl: externalUrl,
            sourceUrl,
            publishedAt: publishedMs ? new Date(publishedMs).toISOString() : new Date().toISOString(),
            points: 0,
            commentsCount: 0,
            score,
            summaryText: truncate(normalized.replace(/\s+/g, ' '), 400),
            comments: [],
          });
        }

        picked.sort((a, b) => b.score - a.score);
        results.push(...picked.slice(0, 2));
      } catch (err) {
        console.warn(`[warn] Telegram @${channel} fetch failed: ${err.message}`);
      }
    }),
  );

  return results.sort((a, b) => b.score - a.score);
}

function assertSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error(`Refusing non-public host: ${host}`);
  }
  return parsed;
}

/**
 * Fetch and normalize a single user-supplied URL (HN, GitHub repo, or article HTML).
 */
export async function fetchSingleUrlCandidate(rawUrl, extraNote = '') {
  const parsed = assertSafePublicUrl(rawUrl);
  const cleanUrl = parsed.toString();
  const noteSuffix = extraNote ? `\n\n[Editor Angle]: ${extraNote}` : '';

  // 1. X / Twitter status URL via FxTwitter public API + optional community feasibility check
  const xHost = parsed.hostname.replace(/^www\./, '');
  const xMatch = (xHost === 'x.com' || xHost === 'twitter.com') && parsed.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
  if (xMatch) {
    const [, screenName, tweetId] = xMatch;
    let fxData = null;
    for (const apiEndpoint of [
      `https://api.fxtwitter.com/${encodeURIComponent(screenName)}/status/${encodeURIComponent(tweetId)}`,
      `https://api.fxtwitter.com/status/${encodeURIComponent(tweetId)}`,
    ]) {
      try {
        fxData = await fetchJson(apiEndpoint);
        if (fxData?.tweet?.text) break;
      } catch {
        // Try fallback FxTwitter endpoint
      }
    }
    const tweet = fxData?.tweet;
    if (!tweet) {
      throw new Error(`Unable to fetch X status via FxTwitter: ${cleanUrl}`);
    }
    const handle = tweet.author?.screen_name || screenName;
    const tweetBody = [
      tweet.text || '',
      tweet.quote?.text ? `\n[Quoted @${tweet.quote.author?.screen_name || 'user'}]: ${tweet.quote.text}` : '',
      tweet.article?.title ? `\n[X Article]: ${tweet.article.title}` : '',
    ]
      .filter(Boolean)
      .join('');

    let comments = [];
    try {
      const searchItems = await queryGatewayDealSearch({
        lang: /[\u4e00-\u9fff]/.test(tweetBody) ? 'zh' : 'en',
        topicHint: `${cleanUrl} ${truncate(tweetBody, 220)}`,
        maxItems: 2,
      });
      for (const s of searchItems) {
        if (Array.isArray(s.communityComments)) comments.push(...s.communityComments);
        if (s.feasibilityReason) {
          comments.push(`Feasibility check (${s.feasibilityHint || 'unverified'}): ${s.feasibilityReason}`);
        }
      }
    } catch {
      // Optional community check should not block tweet extraction
    }

    return {
      source: 'x',
      sourceShort: 'X',
      defaultTag: 'deal',
      sourceLabel: `X · @${handle}`,
      sourceLabelEn: `X · @${handle}`,
      title: `@${handle}: ${truncate(tweet.text.replace(/\s+/g, ' '), 110)}`,
      articleUrl: tweet.media?.external?.url || cleanUrl,
      sourceUrl: `https://x.com/${handle}/status/${tweetId}`,
      publishedAt: tweet.created_at || new Date().toISOString(),
      points: (tweet.likes || 0) + (tweet.retweets || 0),
      commentsCount: tweet.replies || comments.length,
      score: 999,
      summaryText: `${tweetBody}${noteSuffix}`.trim(),
      comments: comments.slice(0, 8),
    };
  }

  // 2. Hacker News thread URL
  if (parsed.hostname === 'news.ycombinator.com' && parsed.searchParams.get('id')) {
    const id = parsed.searchParams.get('id');
    const detail = await fetchJson(`https://hn.algolia.com/api/v1/items/${encodeURIComponent(id)}`);
    const comments = (detail.children || [])
      .filter((c) => c.text && !c.deleted)
      .slice(0, 15)
      .map((c) => `${c.author || 'anon'}: ${truncate(stripHtml(c.text), 350)}`);
    return {
      source: 'hn',
      sourceShort: 'HN',
      sourceLabel: '社区热议 · HN',
      sourceLabelEn: 'Community · HN',
      title: detail.title || `Hacker News #${id}`,
      articleUrl: detail.url || '',
      sourceUrl: cleanUrl,
      publishedAt: detail.created_at || new Date().toISOString(),
      points: detail.points || 0,
      commentsCount: comments.length,
      score: 999,
      summaryText: `${stripHtml(detail.text || '')}${noteSuffix}`.trim(),
      comments,
    };
  }

  // 2. GitHub repository root URL
  const ghMatch = parsed.hostname === 'github.com' && parsed.pathname.match(/^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
  if (ghMatch) {
    const [, owner, repo] = ghMatch;
    const ghHeaders = process.env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {};
    const info = await fetchJson(`https://api.github.com/repos/${owner}/${repo}`, ghHeaders);
    let readme = '';
    try {
      readme = await fetchText(`https://api.github.com/repos/${owner}/${repo}/readme`, {
        ...ghHeaders,
        Accept: 'application/vnd.github.raw+json',
      });
    } catch {
      readme = '';
    }
    return {
      source: 'github',
      sourceShort: 'GitHub',
      sourceLabel: '开源热榜 · GitHub',
      sourceLabelEn: 'Trending · GitHub',
      title: `${info.full_name} — ${truncate(info.description || repo, 100)}`,
      articleUrl: info.homepage || '',
      sourceUrl: info.html_url || cleanUrl,
      publishedAt: info.pushed_at || info.created_at || new Date().toISOString(),
      points: info.stargazers_count || 0,
      commentsCount: info.open_issues_count || 0,
      score: 999,
      summaryText: `${info.description || ''} | Language: ${info.language || 'Mixed'}\n\nREADME Excerpt:\n${truncate(readme, 4500)}${noteSuffix}`.trim(),
      comments: [`Stars: ${info.stargazers_count}, Forks: ${info.forks_count}, Language: ${info.language || 'N/A'}`],
    };
  }

  // 3. Generic web article / release blog HTML
  const html = await fetchText(cleanUrl, {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  });
  const ogTitle =
    html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
    html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i)?.[1];
  const htmlTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const metaDesc =
    html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
    html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i)?.[1];

  const mainHtml = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ||
    html;

  const cleanedBody = mainHtml
    .replace(/<(script|style|noscript|svg|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const title = stripHtml(ogTitle || htmlTitle || parsed.hostname);
  const bodyExcerpt = truncate(decodeXmlEntities(cleanedBody), 5500);
  const descText = metaDesc ? `Meta Summary: ${stripHtml(metaDesc)}\n\n` : '';

  return {
    source: 'url',
    sourceShort: parsed.hostname.replace(/^www\./, ''),
    sourceLabel: `速递拆解 · ${parsed.hostname.replace(/^www\./, '')}`,
    sourceLabelEn: `Briefing · ${parsed.hostname.replace(/^www\./, '')}`,
    title,
    articleUrl: cleanUrl,
    sourceUrl: cleanUrl,
    publishedAt: new Date().toISOString(),
    points: 0,
    commentsCount: 0,
    score: 999,
    summaryText: `${descText}Article Text:\n${bodyExcerpt}${noteSuffix}`.trim(),
    comments: [],
  };
}
