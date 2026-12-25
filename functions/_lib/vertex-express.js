/**
 * Vertex AI Express Mode (Gemini Platform API Key, AQ.-prefixed keys) helpers.
 * Translates between OpenAI chat.completions format (non-streaming and SSE streaming)
 * and native Vertex AI publishers/google/models:generateContent / :streamGenerateContent?alt=sse.
 * Zero external dependencies.
 */

export const DEFAULT_VERTEX_EXPRESS_BASE_URL = 'https://aiplatform.googleapis.com';

function sanitizeBaseUrl(baseUrl) {
  const raw = String(baseUrl || DEFAULT_VERTEX_EXPRESS_BASE_URL).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Vertex Express Base URL is not a valid URL.');
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Vertex Express Base URL must use https:// (or http://localhost for local debugging).');
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

/**
 * Extract and validate a Vertex AI Express Mode API key (accepts raw AQ.... string
 * or an internal `{ type: 'vertex_api_key', apiKey }` JSON envelope).
 */
export function parseVertexApiKey(raw) {
  const str = String(raw || '').trim();
  if (!str) {
    throw new Error('Invalid Vertex API Key. Paste the AQ.... key from Vertex AI Console.');
  }

  let candidate = str;
  if (str.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(str);
    } catch {
      throw new Error('Invalid Vertex API Key. Paste the AQ.... key from Vertex AI Console.');
    }
    if (parsed?.type === 'vertex_api_key' && typeof parsed.apiKey === 'string') {
      candidate = parsed.apiKey.trim();
    } else {
      throw new Error('Invalid Vertex API Key. Paste the AQ.... key from Vertex AI Console.');
    }
  }

  if (
    candidate.length < 16 ||
    /\s/.test(candidate) ||
    candidate.startsWith('{') ||
    candidate.includes('BEGIN PRIVATE KEY')
  ) {
    throw new Error('Invalid Vertex API Key. Paste the AQ.... key from Vertex AI Console.');
  }

  return candidate;
}

/**
 * Return true if the decrypted secret represents a Vertex AI Express API key rather than SA JSON.
 */
export function isVertexApiKeySecret(raw) {
  const str = String(raw || '').trim();
  if (!str) return false;
  if (str.startsWith('AQ.')) return true;
  if (str.startsWith('{')) {
    try {
      const parsed = JSON.parse(str);
      return parsed?.type === 'vertex_api_key' && typeof parsed.apiKey === 'string' && parsed.apiKey.trim().length >= 16;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Wrap a validated Vertex Express API key in a tagged JSON envelope for encrypted storage.
 */
export function encodeVertexApiKeyEnvelope(apiKey) {
  return JSON.stringify({
    type: 'vertex_api_key',
    apiKey: parseVertexApiKey(apiKey),
  });
}

/**
 * Decode a stored bridge secret into either `{ mode: 'vertex_api_key', apiKey }`
 * or `{ mode: 'vertex_sa', saJson }`.
 */
export function decodeBridgeCredential(decryptedSecret, parseSaFn) {
  if (isVertexApiKeySecret(decryptedSecret)) {
    return {
      mode: 'vertex_api_key',
      apiKey: parseVertexApiKey(decryptedSecret),
    };
  }
  return {
    mode: 'vertex_sa',
    saJson: parseSaFn(decryptedSecret),
  };
}

/**
 * Build the native Vertex Express Mode endpoint URL for a model.
 */
export function resolveVertexExpressEndpoint({
  baseUrl = DEFAULT_VERTEX_EXPRESS_BASE_URL,
  model,
  stream = false,
} = {}) {
  const cleanBase = sanitizeBaseUrl(baseUrl);
  const bareModel = String(model || '').trim().replace(/^google\//i, '');
  if (!bareModel) {
    throw new Error('Model id is required for Vertex Express endpoint.');
  }
  const encodedModel = encodeURIComponent(bareModel);
  if (stream) {
    return `${cleanBase}/v1beta1/publishers/google/models/${encodedModel}:streamGenerateContent?alt=sse`;
  }
  return `${cleanBase}/v1beta1/publishers/google/models/${encodedModel}:generateContent`;
}

function convertContentToParts(content) {
  if (typeof content === 'string') {
    return content ? [{ text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const item of content) {
    if (!item) continue;
    if (typeof item === 'string') {
      if (item) parts.push({ text: item });
      continue;
    }
    if (item.type === 'text' && typeof item.text === 'string') {
      parts.push({ text: item.text });
      continue;
    }
    if (item.type === 'image_url') {
      const url = typeof item.image_url === 'string' ? item.image_url : item.image_url?.url;
      if (typeof url === 'string') {
        const match = url.match(/^data:([^;,]+);base64,(.+)$/s);
        if (match) {
          parts.push({
            inlineData: {
              mimeType: match[1].trim(),
              data: match[2].trim(),
            },
          });
        } else {
          parts.push({ text: url });
        }
      }
    }
  }
  return parts;
}

/**
 * Translate OpenAI chat.completions parameters into a native Vertex generateContent body.
 */
export function openaiToVertexGenerateBody({
  messages = [],
  temperature,
  maxTokens,
  maxCompletionTokens,
  topP,
  stop,
  responseFormat,
} = {}) {
  const systemTexts = [];
  const contents = [];

  for (const msg of Array.isArray(messages) ? messages : []) {
    if (!msg) continue;
    const role = String(msg.role || '').trim().toLowerCase();
    if (role === 'system' || role === 'developer') {
      const text = typeof msg.content === 'string'
        ? msg.content
        : Array.isArray(msg.content)
          ? msg.content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n')
          : '';
      if (text.trim()) systemTexts.push(text.trim());
      continue;
    }
    const vertexRole = role === 'assistant' || role === 'model' ? 'model' : 'user';
    const parts = convertContentToParts(msg.content);
    if (parts.length > 0) {
      contents.push({ role: vertexRole, parts });
    }
  }

  const body = { contents };
  if (systemTexts.length > 0) {
    body.systemInstruction = {
      parts: [{ text: systemTexts.join('\n\n') }],
    };
  }

  const generationConfig = {};
  if (typeof temperature === 'number') generationConfig.temperature = temperature;
  if (typeof topP === 'number') generationConfig.topP = topP;
  const maxOut = typeof maxTokens === 'number'
    ? maxTokens
    : typeof maxCompletionTokens === 'number'
      ? maxCompletionTokens
      : undefined;
  if (typeof maxOut === 'number') generationConfig.maxOutputTokens = maxOut;
  if (typeof stop === 'string' && stop) {
    generationConfig.stopSequences = [stop];
  } else if (Array.isArray(stop) && stop.length > 0) {
    generationConfig.stopSequences = stop.map((s) => String(s)).filter(Boolean);
  }
  if (responseFormat?.type === 'json_object') {
    generationConfig.responseMimeType = 'application/json';
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }

  return body;
}

function mapFinishReason(reason) {
  switch (String(reason || '').toUpperCase()) {
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'PROHIBITED_CONTENT':
    case 'BLOCKLIST':
      return 'content_filter';
    case 'STOP':
    default:
      return 'stop';
  }
}

function extractNonThoughtText(candidate) {
  const parts = candidate?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => typeof p?.text === 'string' && p.thought !== true)
    .map((p) => p.text)
    .join('');
}

/**
 * Convert a non-streaming native Vertex generateContent JSON response into OpenAI chat.completion.
 */
export function vertexResponseToOpenAiChat(vertexJson, model = 'gemini-3.8-flash') {
  const candidate = vertexJson?.candidates?.[0] || {};
  const content = extractNonThoughtText(candidate);
  const meta = vertexJson?.usageMetadata || {};
  const promptTokens = Number(meta.promptTokenCount || 0);
  const completionTokens = Number(meta.candidatesTokenCount || 0);
  const totalTokens = Number(meta.totalTokenCount || promptTokens + completionTokens);
  const bareModel = String(model || 'gemini-3.8-flash').replace(/^google\//i, '');

  return {
    id: `chatcmpl-vx-${Date.now().toString(36)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: bareModel,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content,
        },
        finish_reason: mapFinishReason(candidate.finishReason),
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
    },
  };
}

/**
 * Transform a native Vertex streamGenerateContent?alt=sse ReadableStream into
 * OpenAI chat.completion.chunk SSE frames ending with usage and `data: [DONE]`.
 */
export function transformVertexSseToOpenAiSse(vertexStream, model = 'gemini-3.8-flash') {
  if (!vertexStream) return vertexStream;

  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();
  const bareModel = String(model || 'gemini-3.8-flash').replace(/^google\//i, '');
  const id = `chatcmpl-vx-${Date.now().toString(36)}`;
  const created = Math.floor(Date.now() / 1000);

  let tail = '';
  let sentRole = false;
  let lastFinishReason = 'stop';
  let lastUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

  const emitChunk = (controller, payload) => {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
  };

  const processLine = (line, controller) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(dataStr);
    } catch {
      return;
    }

    const meta = parsed?.usageMetadata;
    if (meta && typeof meta === 'object') {
      const p = Number(meta.promptTokenCount ?? lastUsage.prompt_tokens);
      const c = Number(meta.candidatesTokenCount ?? lastUsage.completion_tokens);
      lastUsage = {
        prompt_tokens: p,
        completion_tokens: c,
        total_tokens: Number(meta.totalTokenCount ?? p + c),
      };
    }

    const candidate = parsed?.candidates?.[0];
    if (!candidate) return;
    if (candidate.finishReason) {
      lastFinishReason = mapFinishReason(candidate.finishReason);
    }
    const text = extractNonThoughtText(candidate);
    if (text) {
      const delta = sentRole ? { content: text } : { role: 'assistant', content: text };
      sentRole = true;
      emitChunk(controller, {
        id,
        object: 'chat.completion.chunk',
        created,
        model: bareModel,
        choices: [{ index: 0, delta, finish_reason: null }],
      });
    }
  };

  const transform = new TransformStream({
    transform(chunk, controller) {
      tail += decoder.decode(chunk, { stream: true });
      const lines = tail.split(/\r?\n/);
      tail = lines.pop() || '';
      for (const line of lines) {
        processLine(line, controller);
      }
    },
    flush(controller) {
      const remaining = tail + decoder.decode();
      if (remaining.trim()) {
        for (const line of remaining.split(/\r?\n/)) {
          processLine(line, controller);
        }
      }
      emitChunk(controller, {
        id,
        object: 'chat.completion.chunk',
        created,
        model: bareModel,
        choices: [{ index: 0, delta: {}, finish_reason: lastFinishReason }],
        usage: lastUsage,
      });
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
    },
  });

  return vertexStream.pipeThrough(transform);
}

/**
 * Smoke-test a Vertex AI Express Mode API key with a minimal generateContent call.
 */
export async function verifyVertexApiKey({
  apiKey,
  model = 'gemini-3.8-flash',
  baseUrl = DEFAULT_VERTEX_EXPRESS_BASE_URL,
  fetchImpl = fetch,
  timeoutMs = 15000,
} = {}) {
  const cleanKey = parseVertexApiKey(apiKey);
  const endpoint = resolveVertexExpressEndpoint({ baseUrl, model, stream: false });
  const body = openaiToVertexGenerateBody({
    messages: [{ role: 'user', content: 'Reply with OK.' }],
    temperature: 0,
    maxTokens: 8,
  });

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'x-goog-api-key': cleanKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const rawErr = await res.text().catch(() => '');
    const safe = rawErr
      .replace(/\s+/g, ' ')
      .split(cleanKey)
      .join('[REDACTED]')
      .replace(/AQ\.[A-Za-z0-9._-]+/g, 'AQ.[REDACTED]')
      .slice(0, 260);
    throw new Error(`HTTP ${res.status}: ${safe || 'Vertex API key rejected.'}`);
  }

  return { ok: true, status: res.status };
}
