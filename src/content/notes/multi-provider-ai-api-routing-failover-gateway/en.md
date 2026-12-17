---
title: "Multi-Provider AI API Cost Routing & Failover Gateway on Cloudflare Workers"
summary: "Relying on a single AI provider leads to 429 rate-limit outages, upstream 503 spikes, and bloated flagship-model bills. Build a zero-server, OpenAI-compatible routing and circuit-breaker gateway across Gemini, DeepSeek, and OpenAI on Cloudflare Workers."
date: 2026-12-17
lang: en
translationKey: multi-provider-ai-api-routing-failover-gateway
category: free-ai
sourceType: original
tags:
  - "AI API"
  - "Cloudflare Workers"
  - "Cost Optimization"
  - "Architecture"
productCta: solaris-hub
takeaways:
  - "Splitting traffic into fast, balanced, and reasoning tiers—and sending 70%+ lightweight tasks to free or low-cost flash models—cuts monthly AI API bills by 60%–85% without degrading complex tasks."
  - "A ~150-line Cloudflare Worker exposing an OpenAI-compatible endpoint can fail over across Gemini, DeepSeek, and OpenAI in milliseconds when any provider returns 429 or 5xx."
  - "Avoid the five biggest production traps: aborting SSE streams mid-generation, forwarding incompatible response_format flags, triggering 429 retry storms, exhausting KV write quotas, and leaving your gateway endpoint unauthenticated."
cover: "/notes/multi-provider-ai-api-routing-failover-gateway/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "Cut 60–85% Spend · Runnable Workers Gateway"
---

Once an indie SaaS app, developer tool, or automation pipeline starts serving real traffic, hardcoding calls to a single LLM provider quickly runs into three recurring failures:

1. **Fragile uptime**: Hitting a free-tier or Tier-1 `429 Too Many Requests` ceiling—or a regional `502/503` blip—immediately breaks user-facing features.
2. **Inverted unit economics**: Routing simple classification, tagging, or short translation prompts to the same flagship model used for deep coding or reasoning wastes 70%+ of your token budget.
3. **Tight SDK coupling**: Vendor SDKs and API keys scattered across services mean every model switch or emergency fallback requires a code change and redeploy.

The cleanest fix is a thin **cost-routing and circuit-breaker gateway** between your application and upstream providers. Running it on **Cloudflare Workers** (100,000 free requests/day) gives you zero server maintenance, zero aggregator markup, and instant failover across **Gemini, DeepSeek, and OpenAI** in under 200 lines of dependency-free JavaScript.

---

## 1. Architecture Comparison: Workers Gateway vs. Alternatives

| Dimension | Self-Hosted Cloudflare Workers Gateway | Aggregators (e.g., OpenRouter) | Self-Hosted LiteLLM Proxy (Docker) | Direct Vendor SDKs |
| :--- | :--- | :--- | :--- | :--- |
| **Infra & Markup Cost** | **$0/mo** (within 100k req/day) | Provider cost + ~5% fee | $5–$20/mo VPS + ops | $0 |
| **Use Own Free Tiers** | **Yes** (put AI Studio free tier first) | Only platform-listed free models | Yes | Yes, but coupled |
| **Added Latency** | Edge hop, typically **+10–30ms** | +80–200ms depending on routing | Depends on VPS region | Lowest |
| **Custom Circuit Breakers** | Full control (memory + optional KV) | Black-box routing | Configurable, heavier stack | Rebuilt in every repo |
| **Best Fit** | Indie SaaS, dev tools, multi-app key hub | Fast prototypes, single billing | Mid/large teams needing RBAC | Single throwaway script |

If you already hold API keys for Google AI Studio (free tier), DeepSeek (low-cost workhorse), and OpenAI (fallback or specialized tasks), a thin Workers gateway avoids both aggregator fees and Docker maintenance.

---

## 2. Tiered Cost Routing & Monthly Spend Model

Effective cost control is not a flat fallback list—it is **intent-based tiering plus intra-tier failover**:

- **`fast` tier** (summaries, tagging, language detection, short translations; ~70% of requests): Gemini Flash free/low-cost tier -> DeepSeek Chat -> GPT-4o-mini.
- **`balanced` tier** (general Q&A, editing, structured JSON extraction; ~25% of requests): DeepSeek Chat / Gemini Pro -> OpenAI standard model.
- **`reasoning` tier** (complex code refactors, multi-step debugging; ~5% of requests): Flagship reasoning model directly, failing over only on 5xx or timeout.

### Blended Monthly Cost Estimate (100,000 Requests/Month)

Assuming an average of **1,200 input tokens + 400 output tokens** per request (120M input + 40M output tokens/month):

| Setup | Estimated Monthly Spend (USD) | Savings vs. Flagship | Notes |
| :--- | :--- | :--- | :--- |
| **100% Flagship Model** (~$2.50 / $10.00 per 1M tokens) | **~$700 / mo** | 0% (baseline) | Overpays heavily for routine tasks |
| **100% Budget Commercial Model** (~$0.25 / $1.00 per 1M tokens) | **~$70 / mo** | ~90% | Weaker complex reasoning, no failover |
| **Tiered Routing (70% fast / 25% balanced / 5% reasoning)** | **~$48–$65 / mo** | **~91%–93%** | Preserves flagship quality on hard tasks while adding cross-provider resilience |

*Note: These are modeled engineering estimates; real bills vary with prompt caching hit rates and current vendor pricing.*

---

## 3. Complete Runnable Cloudflare Workers Gateway

Google Gemini (`generativelanguage.googleapis.com/v1beta/openai/chat/completions`), DeepSeek (`api.deepseek.com/v1/chat/completions`), and OpenAI (`api.openai.com/v1/chat/completions`) all expose **OpenAI-compatible Chat Completions endpoints**. Your gateway only needs to swap the `model` name, attach the target `Authorization` header, and manage timeouts and circuit cooldowns.

### 1. `wrangler.toml`

```toml
name = "ai-routing-gateway"
main = "src/index.js"
compatibility_date = "2026-12-01"

# Optional: share circuit-breaker cooldowns across PoPs (falls back to in-memory Map if omitted)
[[kv_namespaces]]
binding = "CIRCUIT_KV"
id = "your-kv-namespace-id"
```

Store all keys as Worker Secrets—never commit them to git:

```bash
npx wrangler secret put GATEWAY_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put OPENAI_API_KEY
```

### 2. Routing & Circuit-Breaker Worker (`src/index.js`)

```javascript
const TIER_CHAINS = {
  fast: [
    {
      id: 'gemini-flash',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      keyEnv: 'GEMINI_API_KEY',
      model: 'gemini-2.5-flash',
      timeoutMs: 12000,
    },
    {
      id: 'deepseek-chat',
      url: 'https://api.deepseek.com/v1/chat/completions',
      keyEnv: 'DEEPSEEK_API_KEY',
      model: 'deepseek-chat',
      timeoutMs: 18000,
    },
    {
      id: 'openai-mini',
      url: 'https://api.openai.com/v1/chat/completions',
      keyEnv: 'OPENAI_API_KEY',
      model: 'gpt-4o-mini',
      timeoutMs: 18000,
    },
  ],
  balanced: [
    {
      id: 'deepseek-chat',
      url: 'https://api.deepseek.com/v1/chat/completions',
      keyEnv: 'DEEPSEEK_API_KEY',
      model: 'deepseek-chat',
      timeoutMs: 25000,
    },
    {
      id: 'gemini-pro',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      keyEnv: 'GEMINI_API_KEY',
      model: 'gemini-2.5-pro',
      timeoutMs: 25000,
    },
    {
      id: 'openai-std',
      url: 'https://api.openai.com/v1/chat/completions',
      keyEnv: 'OPENAI_API_KEY',
      model: 'gpt-4o',
      timeoutMs: 25000,
    },
  ],
};

// Fail over only on transient upstream faults; surface 400/401/403 immediately
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const localCooldownUntil = new Map();

function jsonRes(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

async function isCircuitOpen(providerId, env) {
  const localTs = localCooldownUntil.get(providerId) || 0;
  if (Date.now() < localTs) return true;
  if (env.CIRCUIT_KV) {
    const val = await env.CIRCUIT_KV.get(`cb:${providerId}`);
    if (val && Date.now() < Number(val)) return true;
  }
  return false;
}

async function tripCircuit(providerId, cooldownSec, env, ctx) {
  const until = Date.now() + cooldownSec * 1000;
  localCooldownUntil.set(providerId, until);
  if (env.CIRCUIT_KV) {
    ctx.waitUntil(
      env.CIRCUIT_KV.put(`cb:${providerId}`, String(until), {
        expirationTtl: Math.max(60, cooldownSec),
      }),
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/v1/chat/completions') {
      return jsonRes({ error: 'Not Found' }, 404);
    }

    // 1. Authenticate callers so a leaked Worker URL cannot drain upstream credits
    const authHeader = request.headers.get('Authorization') || '';
    if (!env.GATEWAY_API_KEY || authHeader !== `Bearer ${env.GATEWAY_API_KEY}`) {
      return jsonRes({ error: 'Unauthorized' }, 401);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonRes({ error: 'Invalid JSON body' }, 400);
    }

    const requestedModel = String(payload.model || 'tier:fast');
    const tier = requestedModel.startsWith('tier:') ? requestedModel.slice(5) : 'fast';
    const chain = TIER_CHAINS[tier] || TIER_CHAINS.fast;

    const errors = [];
    for (const target of chain) {
      const apiKey = env[target.keyEnv];
      if (!apiKey) continue;
      if (await isCircuitOpen(target.id, env)) {
        errors.push({ provider: target.id, skipped: 'circuit_open' });
        continue;
      }

      const upstreamBody = { ...payload, model: target.model };
      // Time out only waiting for response headers so long SSE streams are never killed mid-flight
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), target.timeoutMs);

      try {
        const res = await fetch(target.url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(upstreamBody),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.ok) {
          const outHeaders = new Headers(res.headers);
          outHeaders.set('X-Gateway-Provider', target.id);
          outHeaders.set('X-Gateway-Model', target.model);
          return new Response(res.body, { status: res.status, headers: outHeaders });
        }

        const errSnippet = (await res.text()).slice(0, 240);
        errors.push({ provider: target.id, status: res.status, detail: errSnippet });

        if (!RETRYABLE_STATUS.has(res.status)) {
          return jsonRes(
            { error: 'Upstream client error', provider: target.id, detail: errSnippet },
            res.status,
          );
        }

        // Cool down 60s on 429 rate limits, 30s on 5xx errors
        await tripCircuit(target.id, res.status === 429 ? 60 : 30, env, ctx);
      } catch (err) {
        clearTimeout(timer);
        errors.push({ provider: target.id, error: err?.message || 'network_or_timeout' });
        await tripCircuit(target.id, 30, env, ctx);
      }
    }

    return jsonRes(
      { error: 'All upstream providers exhausted', tier, attempts: errors },
      503,
    );
  },
};
```

Calling the gateway from any app requires zero custom SDK—just point the standard OpenAI client at your Worker URL and pass `tier:fast` or `tier:balanced`:

```javascript
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.GATEWAY_API_KEY,
  baseURL: 'https://ai-routing-gateway.your-account.workers.dev/v1',
});

const resp = await client.chat.completions.create({
  model: 'tier:fast',
  messages: [{ role: 'user', content: 'Summarize these 3 release notes into JSON.' }],
});
```

---

## 4. Five Real Production Pitfalls & Fixes

### 1. `AbortSignal.timeout()` kills long SSE streams mid-response
- **Symptom**: Short answers work, but streaming code generations abort abruptly at 12 seconds with `Unexpected end of stream`.
- **Cause**: Passing `AbortSignal.timeout(12000)` to `fetch()` keeps the timer running after headers arrive and aborts the response body stream.
- **Fix**: Use an explicit `AbortController` + `setTimeout`, and call `clearTimeout(timer)` as soon as `await fetch(...)` resolves headers so the timeout only guards TTFB.

### 2. Cross-provider `response_format` incompatibilities
- **Symptom**: Failing over from OpenAI to another provider returns `400 Bad Request: unsupported response_format`.
- **Cause**: Strict OpenAI `json_schema` options (`strict: true`, unsupported schema keywords) are rejected by some OpenAI-compatible endpoints.
- **Fix**: Normalize or strip vendor-specific fields per target inside the gateway, standardize on `{"type": "json_object"}` plus explicit schema instructions in the prompt, and keep defensive JSON parsing in your caller.

### 3. Retry storms amplifying 429 rate limits
- **Symptom**: Once a free tier hits 429, every incoming request still probes it first before failing over—adding latency and extending the provider's rate-limit penalty.
- **Fix**: Trip a per-provider cooldown immediately on 429 (60 seconds default, or honor the upstream `Retry-After` header when present) so subsequent requests skip straight to the healthy fallback.

### 4. Hitting Cloudflare KV's 1,000 writes/day free limit
- **Symptom**: Under a sustained upstream outage, writing a circuit-breaker key to KV on every failed request burns through the daily free KV write cap.
- **Fix**: Check and update the in-memory `localCooldownUntil` Map first so each isolate skips redundant KV writes while already in cooldown. Treat KV as a best-effort cross-PoP hint rather than a strict distributed lock.

### 5. Leaving a public Worker URL unprotected
- **Symptom**: A test deployment without Bearer auth gets discovered and drains your paid OpenAI or DeepSeek credits.
- **Fix**: Always require a high-entropy `GATEWAY_API_KEY`, add a Cloudflare WAF Rate Limiting rule on `/v1/chat/completions`, and configure a **Monthly Hard Budget Limit** in every upstream provider's billing console.

---

## 5. Five-Minute Failover Drill Before Launch

Never wait for an actual outage to verify your fallback chain:
1. Temporarily set the first provider's `timeoutMs` to `1` (or point its secret to a dummy key) in a staging Worker.
2. Send a real request with `model: "tier:fast"` and verify the response returns HTTP 200 with `X-Gateway-Provider: deepseek-chat`.
3. Send a second request immediately and confirm the first provider is skipped via `circuit_open` in under 1ms without waiting for another timeout.

Once routing, circuit breaking, and budget isolation live in this thin edge layer, your application code is permanently decoupled from any single AI vendor—adopting a cheaper model or a new free tier becomes a five-line gateway update.
