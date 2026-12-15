#!/usr/bin/env node
/**
 * Generate a single 16:9 editorial tech illustration cover via Gemini image models
 * (shared across zh & en versions, zero embedded text).
 *
 * Supports `--backfill` to generate covers for any note missing a local cover file.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadLocalEnv } from './lib/sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const NOTES_DIR = path.join(ROOT, 'src', 'content', 'notes');
const PUBLIC_NOTES_DIR = path.join(ROOT, 'public', 'notes');

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const FLAGSHIP_VISUAL_PROMPTS = {
  'gemini-pro-free-access-guide':
    'Minimalist isometric illustration of glowing blue prism keys unlocking multiple cloud compute nodes and terminal windows on a warm ivory desk, sleek editorial tech magazine style',
  'gemini-student-verification-guide':
    'Clean geometric editorial illustration of a university graduation cap transforming into a glowing verification badge floating above a passport and globe grid',
  'google-ai-dual-neon-workflow':
    'Modern editorial tech art showing two parallel neon energy streams flowing smoothly from one crystalline prism core into dual developer workstations',
  'stanford-ai-agents-open-courses':
    'Warm minimalist architectural illustration of an open classic library book projecting glowing neural network constellations and modular agent blocks',
  'zero-cost-overseas-site':
    'Crisp editorial flat-3D illustration of a sleek static web blueprint floating effortlessly on global edge CDN rings over a warm paper horizon',
  'google-oauth-login-step-by-step-guide':
    'Minimalist tech illustration of a luminous shield key connecting cloud edge nodes and a sleek database vault in deep ink-blue and warm amber tones',
  'deepseek-v4-1-flash-api-breakdown':
    'Sleek modern editorial illustration of high-speed luminous data streams passing through an open-source turbine prism into developer code editors',
  'gpt-63-astra-cost-efficiency-breakdown':
    'Minimalist editorial illustration of a precision balance scale comparing a compact glowing microchip outperforming a massive server monolith',
};

function buildArtPrompt(visualPrompt, fallbackTitle = '') {
  const subject = String(visualPrompt || '').trim() ||
    `Abstract modern technology editorial metaphor for: ${fallbackTitle || 'developer cloud and AI tools'}`;

  return [
    'Create a crisp, modern editorial technology illustration in 16:9 widescreen aspect ratio.',
    `Visual concept: ${subject}.`,
    'Color palette: warm ivory paper background (#F8F6F1), deep ink blue (#1C3A5E), slate navy, and subtle warm amber (#C27422) highlights.',
    'Style: refined flat-3D / geometric editorial magazine cover art, clean lighting, balanced negative space, sharp vector-like edges.',
    'STRICT RULE: DO NOT include ANY text, letters, words, numbers, logos, labels, UI captions, or watermarks anywhere in the image.',
  ].join(' ');
}

async function callGeminiImageEndpoint({ apiKey, baseUrl, model, prompt, useAspectRatio }) {
  const endpoint = `${baseUrl}/v1beta/models/${model}:generateContent`;
  const generationConfig = useAspectRatio
    ? {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9' },
      }
    : {
        responseModalities: ['TEXT', 'IMAGE'],
      };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig,
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 240)}`);
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  for (const part of parts) {
    const inline = part?.inlineData || part?.inline_data;
    if (inline?.data) {
      const mimeType = inline.mimeType || inline.mime_type || 'image/png';
      return {
        buffer: Buffer.from(inline.data, 'base64'),
        ext: MIME_TO_EXT[mimeType] || 'png',
      };
    }
  }
  throw new Error('Response contained no inline image data');
}

async function callVertexGatewayImage({ gatewayUrl, gatewayApiKey, prompt }) {
  const base = gatewayUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
  const res = await fetch(`${base}/v1/images/generate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${gatewayApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt,
      aspectRatio: '16:9',
      sampleCount: 1,
    }),
    signal: AbortSignal.timeout(90000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Vertex Gateway HTTP ${res.status}: ${errText.slice(0, 240)}`);
  }

  const data = await res.json();
  const img = data?.images?.[0];
  if (!img?.base64) {
    throw new Error('Vertex Gateway returned no image data');
  }
  const mimeType = img.mimeType || 'image/png';
  return {
    model: data.model || 'imagen-3.0',
    buffer: Buffer.from(img.base64, 'base64'),
    ext: MIME_TO_EXT[mimeType] || 'png',
  };
}

function saveCoverBuffer(slug, buffer, ext) {
  const outDir = path.join(PUBLIC_NOTES_DIR, slug);
  fs.mkdirSync(outDir, { recursive: true });
  for (const oldFile of fs.readdirSync(outDir)) {
    if (oldFile.startsWith('cover.')) {
      fs.unlinkSync(path.join(outDir, oldFile));
    }
  }
  const filename = `cover.${ext}`;
  fs.writeFileSync(path.join(outDir, filename), buffer);
  return `/notes/${slug}/${filename}`;
}

/**
 * Generate a 16:9 cover image for a note slug using Vertex Gateway (Imagen)
 * first, then direct Gemini image models, falling back to '' cleanly.
 */
export async function generateCoverWithGemini({ slug, visualPrompt = '', title = '' }) {
  loadLocalEnv(ROOT);
  const prompt = buildArtPrompt(visualPrompt, title);

  const gatewayUrl = (process.env.VERTEX_GATEWAY_URL || '').trim();
  const gatewayApiKey = (process.env.VERTEX_GATEWAY_API_KEY || '').trim();
  if (gatewayUrl && gatewayApiKey) {
    try {
      const { model, buffer, ext } = await callVertexGatewayImage({
        gatewayUrl,
        gatewayApiKey,
        prompt,
      });
      const publicPath = saveCoverBuffer(slug, buffer, ext);
      console.log(`✓ Generated 16:9 Vertex cover (${model}): ${publicPath} (${Math.round(buffer.length / 1024)} KB)`);
      return publicPath;
    } catch (err) {
      console.warn(`[warn] Vertex Gateway cover failed for ${slug}: ${err.message}`);
    }
  }

  const apiKey = process.env.GEMINI_IMAGE_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn(`[warn] Skipping direct Gemini cover for ${slug}: missing GEMINI_IMAGE_API_KEY / GEMINI_API_KEY`);
    return '';
  }

  const baseUrl = (
    process.env.GEMINI_IMAGE_BASE_URL ||
    process.env.GEMINI_BASE_URL ||
    'https://generativelanguage.googleapis.com'
  ).replace(/\/+$/, '');
  const primaryModel = process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
  const modelsToTry = Array.from(new Set([primaryModel, 'gemini-2.5-flash-image']));

  for (const model of modelsToTry) {
    for (const useAspectRatio of [true, false]) {
      try {
        const { buffer, ext } = await callGeminiImageEndpoint({
          apiKey,
          baseUrl,
          model,
          prompt,
          useAspectRatio,
        });
        const publicPath = saveCoverBuffer(slug, buffer, ext);
        console.log(`✓ Generated 16:9 Gemini cover (${model}): ${publicPath} (${Math.round(buffer.length / 1024)} KB)`);
        return publicPath;
      } catch (err) {
        console.warn(`[warn] Gemini cover attempt (${model}, aspect=${useAspectRatio}) failed for ${slug}: ${err.message}`);
      }
    }
  }

  console.warn(`[warn] All cover generation attempts failed for ${slug}; falling back to typographic card.`);
  return '';
}

function updateNoteCoverFrontmatter(mdPath, coverPublicPath) {
  if (!fs.existsSync(mdPath)) return;
  const raw = fs.readFileSync(mdPath, 'utf8');
  const parts = raw.split('---');
  if (parts.length < 3) return;
  const fmLines = parts[1].replace(/^\n+|\n+$/g, '').split('\n');
  const filtered = fmLines.filter((line) => !/^cover:\s*/.test(line));
  const titleIdx = filtered.findIndex((line) => /^coverRatio:\s*/.test(line));
  const coverLine = `cover: ${JSON.stringify(coverPublicPath)}`;
  if (titleIdx >= 0) {
    filtered.splice(titleIdx, 0, coverLine);
  } else {
    filtered.push(coverLine);
  }
  const updated = `---\n${filtered.join('\n')}\n---${parts.slice(2).join('---')}`;
  fs.writeFileSync(mdPath, updated, 'utf8');
}

async function runBackfill() {
  loadLocalEnv(ROOT);
  if (!fs.existsSync(NOTES_DIR)) return;

  const slugs = fs
    .readdirSync(NOTES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const slug of slugs) {
    const zhPath = path.join(NOTES_DIR, slug, 'zh.md');
    const enPath = path.join(NOTES_DIR, slug, 'en.md');
    const zhText = fs.existsSync(zhPath) ? fs.readFileSync(zhPath, 'utf8') : '';
    const coverMatch = zhText.match(/^cover:\s*["']?([^"'\n]+)["']?/m);
    const existingRel = coverMatch?.[1]?.trim() || '';
    const existingFile = existingRel ? path.join(ROOT, 'public', existingRel.replace(/^\/+/, '')) : '';

    if (existingFile && fs.existsSync(existingFile)) {
      console.log(`- Skip ${slug} (cover exists: ${existingRel})`);
      continue;
    }

    const titleMatch = zhText.match(/^title:\s*["']?([^"'\n]+)["']?/m);
    const title = titleMatch?.[1] || slug;
    const visualPrompt = FLAGSHIP_VISUAL_PROMPTS[slug] || '';
    const publicPath = await generateCoverWithGemini({ slug, visualPrompt, title });
    if (publicPath) {
      updateNoteCoverFrontmatter(zhPath, publicPath);
      updateNoteCoverFrontmatter(enPath, publicPath);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--backfill')) {
    runBackfill()
      .then(() => process.exit(0))
      .catch((err) => {
        console.error(err);
        process.exit(1);
      });
  } else {
    console.log('Usage: node scripts/gen-cover-gemini.mjs --backfill');
  }
}
