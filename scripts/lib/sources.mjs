/**
 * Shared sources & fetch helpers for solaris-notes digest and live AI radar.
 * Uses Node.js 22 built-in fetch with zero external dependencies.
 */

import fs from 'node:fs';
import path from 'node:path';

export const USER_AGENT = 'solaris-notes-digest/1.1 (https://notes.solaris-sub.xyz)';
export const PROHIBITED_PATTERN = /vendorakit|云创|\bICP\b|yunti/i;
export const AI_TOPIC_PATTERN =
  /\b(ai|llm|gpt|claude|gemini|openai|anthropic|deepseek|qwen|mistral|llama|ollama|agent|agents|mcp|cursor|codex|copilot|rag|diffusion|inference|model|reasoning)\b/i;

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
    name: 'HuggingFace',
    url: 'https://huggingface.co/blog/feed.xml',
    tag: 'oss',
  },
  {
    name: 'Lobste.rs',
    url: 'https://lobste.rs/t/ai.rss',
    tag: 'tool',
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

export async function fetchHackerNews(seenUrls = new Set(), { aiOnly = false, fetchComments = true } = {}) {
  try {
    const requests = [
      fetchJson('https://hn.algolia.com/api/v1/search_by_date?tags=story&numericFilters=points%3E30&hitsPerPage=30'),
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
        const isAiTopic = AI_TOPIC_PATTERN.test(`${h.title} ${h.url || ''}`);
        if ((aiOnly || isDateStream) && !isAiTopic) continue;
        if (!isDateStream && (h.num_comments || 0) < 20) continue;

        const createdMs = h.created_at ? Date.parse(h.created_at) : 0;
        const ageHours = createdMs ? Math.max(0, (Date.now() - createdMs) / (1000 * 60 * 60)) : 24;
        const freshnessBoost = Math.max(0, 48 - ageHours) * 2;
        const score = (h.num_comments || 0) * 1.4 + (h.points || 0) * 0.45 + freshnessBoost + (isAiTopic ? 20 : 0);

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
      .filter((r) => r.description && !seenUrls.has(r.html_url))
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

  // 1. Hacker News thread URL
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
