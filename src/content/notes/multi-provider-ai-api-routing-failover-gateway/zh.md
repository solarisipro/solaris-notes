---
title: "多厂商 AI API 成本路由与熔断降级网关实战：Cloudflare Workers 零运维实现"
summary: "单一大模型接口常遇 429 限流、上游 503 与旗舰模型账单失控。本文基于 Cloudflare Workers 实现一套 OpenAI 兼容的多厂商路由与熔断网关，串联 Gemini、DeepSeek 与 OpenAI，附完整可运行代码、成本测算与 5 个生产排坑方案。"
date: 2026-12-17
lang: zh
translationKey: multi-provider-ai-api-routing-failover-gateway
category: free-ai
sourceType: original
tags:
  - "AI API"
  - "Cloudflare Workers"
  - "成本优化"
  - "架构实战"
productCta: solaris-hub
takeaways:
  - "将任务按复杂度拆分为 fast / balanced / reasoning 三档路由，把 70%+ 轻量请求分流给免费层或低价 Flash 模型，可在不降低核心体验的前提下将月度 API 账单压低 60%–85%。"
  - "在 Cloudflare Workers 中封装统一 OpenAI 兼容入口，利用 AbortController 首字节超时、状态码白名单重试与按模型维度的冷却熔断，可在单个上游触发 429/503 时毫秒级无感切到备用厂商。"
  - "生产环境最易踩的坑集中在：流式 SSE 超时误杀长输出、各厂商 response_format JSON 约束差异、重试风暴放大 429 限流，以及忘记对自有网关做 Bearer 鉴权导致额度被盗刷。"
cover: "/notes/multi-provider-ai-api-routing-failover-gateway/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "省 60–85% 账单 · 完整 Workers 路由/熔断代码"
---

当你的独立产品、自动化脚本或工具站接入 AI 能力后，只要日活稍微涨起来，很快就会同时撞上三堵墙：

1. **可用性脆**：把所有请求都硬编码到某一家 API，一旦遇到上游 429（免费层或 Tier 1 RPM/RPD 耗尽）或 502/503 抖动，前台功能直接报错；
2. **成本倒挂**：分类、提取标签、翻译短句这类简单任务，如果和复杂代码/推理任务共用同一个旗舰模型，70% 以上的 Token 账单其实花在了毫无必要的算力上；
3. **密钥与 SDK 耦合**：前端或不同微脚本里散落着各家厂商的 SDK 与 Key，想临时把某个功能从 OpenAI 切到 Gemini 或 DeepSeek，得改业务代码并重新发版。

解决这三个问题最干净的工程手段，是在业务层和模型厂商之间加一层极薄的 **AI 成本路由与熔断网关**。借助 **Cloudflare Workers** 免费层（每日 10 万次请求），你可以用不到 200 行无外部依赖的纯 JS 代码，搭出一套零服务器、零抽成、支持 **Gemini / DeepSeek / OpenAI** 自动降级的生产级网关。

---

## 一、架构选型对比：自建 Workers 网关 vs 第三方聚合

在动手写代码前，先看清不同方案在成本、延迟与可控性上的边界：

| 维度 | 自建 Cloudflare Workers 网关 | OpenRouter 等聚合商 | 自建 LiteLLM Proxy (Docker) | 业务直连各家 SDK |
| :--- | :--- | :--- | :--- | :--- |
| **基础设施成本** | **$0/月**（10 万请求/天内） | 按官方价 + 约 5% 平台/充值费 | VPS $5–$20/月 + 运维 | $0 |
| **接入免费层能力** | **极强**（可直接把 AI Studio 免费层设为首选） | 仅限平台提供的免费模型 | 强 | 强，但切换需改代码 |
| **附加网络延迟** | 边缘节点转发，通常 **+10–30ms** | +80–200ms（视节点与排队） | 视 VPS 机房位置 | 最低 |
| **自定义熔断/配额** | 完全可控（可结合 KV / D1） | 黑盒路由 | 可配，但配置较重 | 需在每个项目重复造轮子 |
| **适用场景** | 独立开发者、轻量 SaaS、多项目统一 Key 管理 | 快速原型验证、不想注册多家账号 | 中大型团队内部统一审计 | 单一脚本、无高可用要求 |

**结论很明确**：如果你本身就持有 Gemini AI Studio（免费层）、DeepSeek（低价主力）和 OpenAI（兜底/特定能力）的 Key，用 Cloudflare Workers 做一层轻量 OpenAI 兼容网关，既免去了聚合商加价，又不用维护 Docker 容器。

---

## 二、路由策略与成本测算模型

不要把“所有请求按固定顺序兜底”当成路由。真正省钱的设计是 **按意图分层（Tiered Routing）+ 档内熔断降级（Intra-Tier Failover）**：

- **`fast` 档**（摘要、标签提取、语言检测、短文本翻译，占总请求约 70%）：优先走 Gemini Flash 免费层 → 触发 429 切 DeepSeek Chat → 兜底 GPT-4o-mini；
- **`balanced` 档**（常规问答、文章润色、结构化 JSON 抽取，占 25%）：优先走 DeepSeek Chat / Gemini Pro → 兜底 OpenAI 标准模型；
- **`reasoning` 档**（复杂代码重构、多步排错、架构评审，占 5%）：直接路由到推理/旗舰模型，仅在 5xx/超时时切换备用旗舰。

### 月度 10 万次请求的成本对比测算

假设单次请求平均消耗 **1,200 input tokens + 400 output tokens**（月总计 1.2 亿 input + 4,000 万 output）：

| 方案配置 | 月度估算费用（USD） | 相对旗舰直连节省 | 说明 |
| :--- | :--- | :--- | :--- |
| **全量直连旗舰模型**（按 $2.50 / $10.00 per 1M tokens 估算） | **~$700 / 月** | 0%（基线） | 所有简单任务都在烧旗舰单价 |
| **全量直连轻量商业模型**（按 $0.25 / $1.00 per 1M tokens 估算） | **~$70 / 月** | ~90% | 复杂推理质量不足，缺少高可用兜底 |
| **三档路由（70% fast + 25% balanced + 5% reasoning）** | **~$48–$65 / 月** | **~91%–93%** | 70% 走低价/免费层，复杂任务保留旗舰质量，且具备跨厂商自动降级 |

> 注：以上为公开量级下的工程估算模型，实际费用取决于缓存命中率（Prompt Caching）与具体厂商当期定价。

---

## 三、完整可运行的 Cloudflare Workers 网关实现

目前 Google Gemini（`https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`）、DeepSeek（`https://api.deepseek.com/v1/chat/completions`）与 OpenAI（`https://api.openai.com/v1/chat/completions`）均原生支持 **OpenAI Chat Completions 协议**。这意味着网关无需做复杂的消息体转换，只需重写 `model` 字段、注入对应厂商的 `Authorization` 头，并处理熔断与重试即可。

### 1. `wrangler.toml` 配置

```toml
name = "ai-routing-gateway"
main = "src/index.js"
compatibility_date = "2026-12-01"

# 可选：绑定 KV 用于跨边缘节点共享熔断冷却状态（不绑也可退化为单实例内存熔断）
[[kv_namespaces]]
binding = "CIRCUIT_KV"
id = "your-kv-namespace-id"
```

通过命令行注入密钥（严禁写进代码仓库）：

```bash
npx wrangler secret put GATEWAY_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put OPENAI_API_KEY
```

### 2. 核心路由与熔断代码（`src/index.js`）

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

// 仅对可恢复的上游故障触发切换；400/401/403 属于请求或配置错误，直接透传暴露问题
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

    // 1. 网关自身鉴权，防止公网 URL 泄露后被刷爆上游账单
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

    // 业务方通过 model: "tier:fast" 或 "tier:balanced" 声明成本档位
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
      // 流式输出只对“拿到首个响应头”设超时，避免长文本生成中途被 AbortController 切断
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

        // 429 冷却 60s（尊重免费层 RPM 窗口），5xx 冷却 30s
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

业务方接入时完全兼容标准 OpenAI SDK，只需把 `baseURL` 指向你的 Worker 域名，把 `model` 填为 `tier:fast` 或 `tier:balanced`：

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

## 四、生产环境 5 大高频踩坑与排查方案

### 1. 流式 SSE 输出被 `AbortSignal.timeout()` 半路掐断
- **现象**：短回复一切正常，长代码生成到第 12 秒突然中断，前端收到 `Unexpected end of stream`。
- **根因**：直接把 `AbortSignal.timeout(12000)` 传给 `fetch()`，在收到响应头之后计时器仍在继续，到了 12 秒直接 abort 整个可读流。
- **修复**：像上面示例代码一样，改用手动 `AbortController` + `setTimeout`，在 `await fetch(...)` 返回响应头后立刻执行 `clearTimeout(timer)`，仅约束首字节连接超时（TTFB），不误杀长流式输出。

### 2. `response_format` 与 `json_schema` 跨厂商不兼容
- **现象**：首选模型切到备用厂商时，上游返回 `400 Bad Request: unsupported response_format`。
- **根因**：OpenAI 的严格 `json_schema` 参数（如 `strict: true`、特定关键字）在部分兼容端点上会报 400。
- **修复**：网关层在转发到不同厂商前做一次轻度参数清洗（例如把非必需的 `strict` 字段剥离，或统一使用各家都稳定支持的 `{"type": "json_object"}` + Prompt 显式 JSON 模板），并在业务端保留 JSON 解析兜底。

### 3. 没加冷却熔断导致“重试风暴”放大 429
- **现象**：Gemini 免费层触发 429 后，高并发下每个新请求都先打一次 Gemini、失败再打 DeepSeek，不仅平白增加延迟，还会把 Gemini 的限流惩罚窗口越拉越长。
- **修复**：收到 429 时立即触发按模型粒度的冷却熔断（例如 60 秒内直接跳过该节点），有条件时读取上游返回的 `Retry-After` 响应头动态设置冷却秒数。

### 4. Workers KV 最终一致性与免费写入配额上限
- **现象**：上游持续故障期间，每次失败都写 KV，很快打爆免费层 KV 每日 1,000 次写入上限。
- **修复**：先查并更新单实例内存 `localCooldownUntil` Map，过滤掉 95% 的重复写入；把 `CIRCUIT_KV` 视为跨节点弱一致提示，而非强一致分布式锁。

### 5. 暴露公网 Worker 域名却漏做限流与鉴权
- **现象**：测试阶段为了方便注释掉了 `Authorization` 检查，结果被自动化扫描器发现并刷爆上游付费余额。
- **修复**：始终校验强随机 `GATEWAY_API_KEY`；在 Cloudflare Dashboard 的 **WAF Rate Limiting** 中按路径 `/v1/chat/completions` 加上单 IP 每分钟上限，并在各模型厂商后台强制设置 **Monthly Hard Budget Limit（月度硬上限）**。

---

## 五、上线验证与演练建议

不要等线上故障发生才验证降级逻辑，上线前建议做一次 5 分钟的故障注入演练：
1. 临时把 `fast` 链第一顺位的 `GEMINI_API_KEY` 改为无效值或将超时调成 `1ms`，发一次真实请求；
2. 检查响应头 `X-Gateway-Provider` 是否自动变为 `deepseek-chat`，业务端是否无感拿到 200 响应；
3. 连续发第 2 次请求，确认日志中第一顺位因 `circuit_open` 被毫秒级跳过，不再产生多余的超时等待。

把路由策略、熔断冷却与成本上限收口到这层薄网关后，你的业务代码就彻底和单一模型厂商解耦了——未来任何新模型降价或新免费层开放，只需改动网关里 5 行配置即可全站生效。
