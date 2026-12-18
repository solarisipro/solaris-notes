---
title: "2026 主流 AI API Key 申请与验收完全指南：从免绑卡免费额度到 GCP $300 Vertex AI 零摩擦接入"
summary: "一文打通 6 大主流 AI API 渠道（Google AI Studio、GCP $300 Vertex AI、DeepSeek、OpenRouter、OpenAI 与兼容网关）的申请流程、Base URL、模型路由与 curl 验收命令，并附开源 Vertex OpenAI 网关 60 秒一键部署与 Service Account 免部署直连方案。"
date: 2026-12-18
lang: zh
translationKey: ai-api-keys-complete-guide
category: free-ai
tags:
  - AI API
  - Vertex AI
  - Google AI Studio
  - DeepSeek
  - OpenRouter
  - OpenAI
  - 开源网关
cover: "/notes/ai-api-keys-complete-guide/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
benefitHighlight: "覆盖 6 大渠道：免绑卡免费起步 + GCP $300 赠金 60 秒自建兼容网关"
cardRequired: no
productCta: solaris-hub
takeaways:
  - "零门槛起步优先选 Google AI Studio（免绑卡、原生兼容 OpenAI 协议），需要高并发与长文本额度时再接入 GCP $300 Vertex AI 赠金。"
  - "Vertex AI 原生只认 1 小时 OAuth2 Token，给客户端用推荐 60 秒自建开源 vertex-openai-gateway，给自有后端用推荐最小权限 Service Account JSON 原生签发 RS256 JWT 免部署直连。"
  - "拿到任何新 Key 后先跑 3 条通用 curl（/models、/chat/completions、余额查询），并组合多主用 Key 分流与 5 条安全红线防泄露、防超额。"
sourceType: original
---

对独立开发者和 AI 工具重度用户来说，最常卡住的往往不是写代码，而是「去哪申请稳定便宜的 AI API Key」「为什么 GCP 送了 $300 赠金却找不到 `sk-` 密钥」「换一家厂商是不是又要重写整套 SDK」。

好消息是，如今主流大模型厂商几乎全部支持 **OpenAI Chat Completions 兼容协议**。只要理清各家渠道的注册门槛、Base URL 与默认模型，你完全可以用一套代码无缝切换不同上游。本文将完整拆解 6 大主流渠道的申请步骤、GCP \$300 Vertex AI 的两种零摩擦接入玩法、3 条通用 `curl` 验收命令，以及多 Key 防拥挤与安全红线。

---

## 一、6 大主流 AI API 渠道全景对比

| 渠道 | 官方注册入口 | 绑卡门槛 | 免费 / 充值机制 | OpenAI 兼容 Base URL | 推荐默认模型 | 官方余额直查 |
| --- | --- | --- | --- | --- | --- | --- |
| **Google AI Studio** | `aistudio.google.com` | **免绑卡** | 免费档有每日/每分钟限流，可随时升级按量付费 | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash` | 不支持 |
| **GCP $300 Vertex AI** | `console.cloud.google.com` | 需国际信用卡/借记卡验证 | 新账号赠送 **$300 试用金（90 天）**，可按量扣抵 Vertex AI | 自建网关或 `https://<region>-aiplatform.googleapis.com` | `gemini-2.5-flash` / `gemini-2.5-pro` | 不支持（看 GCP Billing） |
| **DeepSeek API** | `platform.deepseek.com` | 支付宝 / 微信 / 国际卡均可 | 极低单价按量充值，支持错峰优惠 | `https://api.deepseek.com` | `deepseek-chat` | **支持**（`/user/balance`） |
| **OpenRouter** | `openrouter.ai` | **免绑卡可用免费模型** | 提供多款 `:free` 免费模型；充值后可统一调用全网模型 | `https://openrouter.ai/api/v1` | `google/gemini-2.5-flash` | **支持**（`/api/v1/auth/key`） |
| **OpenAI Platform** | `platform.openai.com` | 需国际信用卡预充值（最低 $5） | 预充值按量扣费，Tier 等级随历史消费提升 | `https://api.openai.com/v1` | `gpt-4o-mini` | 不支持（看 Dashboard） |
| **OpenAI 兼容网关** | 自建（如 Cloudflare / Cloud Run / LiteLLM） | 取决于底层上游 | 统一聚合多上游 Key 与主/备自动降级 | `https://your-gateway.example.com/v1` | 由网关默认模型接管 | 取决于网关实现 |

---

## 二、逐渠道手把手申请教程

### 1. Google AI Studio：最快 30 秒拿到免绑卡 `AIza...` Key

如果你只想零成本验证想法或跑轻量工具，Google AI Studio 是目前体验最顺滑的起点：

1. 用普通 Google 账号登录 [Google AI Studio](https://aistudio.google.com/)；
2. 点击左侧菜单 **Get API key** -> **Create API key**，选择一个默认或新建的 Google Cloud Project；
3. 复制生成的 `AIza...` 开头的密钥，即可直接填入支持 OpenAI 协议的客户端或后端，将 Base URL 指向：
   `https://generativelanguage.googleapis.com/v1beta/openai`

> **注意**：免费档存在 RPM（每分钟请求数）与 RPD（每日请求数）上限，且免费层级数据政策与付费层级不同；用于生产流量或隐私敏感业务时建议绑定结算账号或切到 Vertex AI。

---

### 2. GCP $300 Vertex AI：为什么没有静态 `sk-` Key？两种零摩擦接入玩法

很多开发者领到 Google Cloud 新手 **\$300 赠金** 后，第一反应是在控制台到处找类似 `sk-xxxx` 的永久静态 API Key，结果翻遍菜单都找不到。

原因在于 **Vertex AI 采用企业级 IAM 鉴权体系**：它原生不发放永久静态 `sk-` 密钥，而是要求调用方使用 **Service Account 私钥签发短期 RS256 JWT**，向 Google OAuth2 服务器换取有效期仅 **1 小时** 的 `Bearer ya29....` Access Token，再携带该 Token 请求 `aiplatform.googleapis.com`。

为了彻底抹平这个门槛，根据你的使用场景（给桌面客户端/第三方工具用，还是给自有服务端用），有两种最实用的零摩擦玩法：

#### 玩法 1：给客户端 / Cursor / 第三方工具用 —— 60 秒自建开源网关

如果你想在任意 OpenAI 客户端、脚本或 CLI 中直接像普通 API 一样使用固定 `Bearer <自定义 Token>`，可以直接部署我们开源的零维护中转网关 **[solarisipro/vertex-openai-gateway](https://github.com/solarisipro/vertex-openai-gateway)**。它运行在 Google Cloud Run 免费额度内，自动利用 Cloud Run 托管身份换取 Vertex Token，对外暴露标准 `/v1/chat/completions` 与 `/v1/models`。

- **方式 A：点击一键部署按钮（Run on Google Cloud）**
  直接打开：[https://deploy.cloud.run/?git_repo=https://github.com/solarisipro/vertex-openai-gateway](https://deploy.cloud.run/?git_repo=https://github.com/solarisipro/vertex-openai-gateway)，选择已激活 \$300 赠金的项目即可自动构建上线。
- **方式 B：在 GCP Cloud Shell 中执行 3 行部署命令**
  登录 GCP 控制台，点击右上角 `>_` 打开 Cloud Shell，直接粘贴运行：

```bash
git clone https://github.com/solarisipro/vertex-openai-gateway.git && \
cd vertex-openai-gateway && \
bash deploy.sh
```

脚本会自动启用 Vertex AI / Cloud Run API、生成随机访问密钥并输出最终可用的网关 URL。

> **GCP \$300 必做避坑项**：
> 1. **立即设置 3 档预算告警**：前往 **Billing -> Budgets & alerts**，按 **\$50 / \$150 / \$250** 设置邮件提醒，防止脚本死循环一夜烧光赠金；
> 2. **警惕试用期区域 `403 PERMISSION_DENIED`**：部分新注册的试用账号在特定区域（如个别欧洲/亚太节点）调用预览版模型时会偶发 `403 PERMISSION_DENIED`，优先将区域固定在 `us-central1` 或 `global` 并确认已开启 `Vertex AI API`（`aiplatform.googleapis.com`）。

#### 玩法 2：给自有后端服务用 —— 最小权限 Service Account JSON 免部署直连

如果你本身就有 Node.js、Cloudflare Workers 或 Python 后端，不想额外维护一个 Cloud Run 实例，完全可以在服务端直接接入 Vertex AI 的 OpenAI 兼容端点：

1. 在 GCP 控制台进入 **IAM & Admin -> Service Accounts**，点击 **Create Service Account**（例如命名为 `vertex-api-caller`）；
2. 在权限（Grant this service account access to project）步骤中，**只授予最小权限 `Vertex AI User`（`roles/aiplatform.user`）**，切勿授予 `Owner` 或 `Editor`；
3. 创建完成后点进该服务账号，切换到 **Keys -> Add Key -> Create new key -> JSON**，下载包含 `project_id`、`client_email`、`private_key` 的 JSON 文件；
4. 在服务端使用 Web Crypto API（`crypto.subtle`）用 PKCS#8 `private_key` 签发 RS256 JWT，向 `https://oauth2.googleapis.com/token` 换取 1 小时 Access Token（内存中缓存 50 分钟），直接请求：
   `https://us-central1-aiplatform.googleapis.com/v1beta1/projects/<PROJECT_ID>/locations/us-central1/endpoints/openapi/chat/completions`（模型名带 `google/` 前缀，如 `google/gemini-2.5-flash`）。

这种做法**零额外部署、零冷启动、换新 \$300 账号只需替换一份 JSON 凭据**，非常适合多账号轮换。

#### 玩法 3：零基础小白免部署方案 —— 在线生成专属短 Key（Vertex Bridge）

如果你既不想碰命令行、也不想自己维护 Cloud Run，可以直接使用我们内置的自助桥接工具 **[Vertex Bridge（GCP \$300 免部署转 OpenAI Key）](/tools/vertex-bridge/)**：

1. 使用 Google 或邮箱登录站点；
2. 按上面「玩法 2」第 1~3 步导出仅带 **`Vertex AI User`** 最小权限的 Service Account JSON 并上传；
3. 系统使用 AES-256-GCM 加密托管凭据并立刻签发一把标准 `sk-sn-...` 短密钥，直接把 Base URL 指向本站 `/api/v1` 即可在 Cursor、Cherry Studio 或 OpenAI SDK 中开箱即用；
4. 所有调用直连你自己的 GCP 项目并扣抵你自己的 \$300 赠金，支持随时一键重置 Key 或物理删除密文（单账号最多托管 2 个桥接，默认每日 300 次防刷配额）。

---

### 3. DeepSeek / OpenRouter / OpenAI Official 申请与限额设置

- **DeepSeek（高性价比主力/兜底）**：登录 `platform.deepseek.com` -> **API keys -> 创建 API key**。建议先小额充值测试，并在后台开启余额预警；DeepSeek 原生提供 `/user/balance` 接口，方便监控剩余额度。
- **OpenRouter（多模型聚合与免费模型池）**：登录 `openrouter.ai` -> **Keys -> Create Key**。创建时**强烈建议填写 Credit Limit（单 Key 消费上限）**，即使不绑卡也能调用带 `:free` 后缀的免费模型；配合 `/api/v1/auth/key` 可实时查已用与剩余额度。
- **OpenAI Official（标准生态基准）**：登录 `platform.openai.com` -> **Settings -> Billing** 预充值后，进入 **API keys -> Create new secret key**（优先选 **Project Key** 并限定最小权限），同时在 **Limits** 页面设置 **Monthly budget** 硬上限。

---

## 三、拿到新 Key 后的 3 条通用 `curl` 验收命令

无论你申请的是哪家渠道，在写进业务代码前，先在终端用环境变量临时跑通下面 3 条命令（避免把真实密钥留进 shell 历史记录）：

```bash
export AI_BASE_URL="https://api.deepseek.com"
export AI_API_KEY="YOUR_API_KEY_HERE"
export AI_MODEL="deepseek-chat"

# 1. 拉取真实可用模型列表，确认鉴权与端点路径正确
curl -sS "${AI_BASE_URL}/models" \
  -H "Authorization: Bearer ${AI_API_KEY}" | head -c 400

# 2. 发送极简对话请求，验证推理链路与模型名有效
curl -sS "${AI_BASE_URL}/chat/completions" \
  -H "Authorization: Bearer ${AI_API_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"model\":\"${AI_MODEL}\",\"max_tokens\":16,\"messages\":[{\"role\":\"user\",\"content\":\"Reply with OK.\"}]}"

# 3. 查询官方余额（仅支持余额接口的厂商，如 DeepSeek / OpenRouter）
# DeepSeek:
curl -sS "https://api.deepseek.com/user/balance" \
  -H "Authorization: Bearer ${AI_API_KEY}"
# OpenRouter:
# curl -sS "https://openrouter.ai/api/v1/auth/key" \
#   -H "Authorization: Bearer ${AI_API_KEY}"
```

如果第 1 条返回 `404` 但第 2 条返回 `200`，通常是部分中转服务未实现 `/models`；如果返回 `401/403`，优先核对 Key 是否复制完整、对应项目是否已启用目标模型权限。

---

## 四、多 Key 组合防拥挤与 5 条安全红线

单一 Key 在高并发或自动化任务（如定时抓取、批量翻译）下很容易撞上 `429 Too Many Requests` 或突发配额耗尽。推荐采用**分层多活策略**：

- **主用多活池（Primary Pool）**：同时放入 2~3 条免费或赠金通道（如 Google AI Studio + GCP \$300 Vertex AI），按当日请求数均衡分流；遇 `429/5xx` 自动进入 60 秒短时冷却，绕开拥挤节点；
- **备用兜底池（Fallback Pool）**：放置 1 条稳定按量付费通道（如 DeepSeek 或 OpenRouter 限额 Key），仅在主用池全部不可用时接管流量，既不断服又不误烧付费余额。

落地时务必守住以下 **5 条安全红线**：

1. **严禁明文入库与硬编码**：绝不把真实 API Key 或 Service Account JSON 写进代码仓库、Markdown 文档或 Git 提交历史；服务端落库必须使用 AES-256-GCM 加密。
2. **严禁在前端浏览器直接暴露上游 Key**：所有 AI 请求必须经由自有服务端或受控代理转发，前端只认用户会话或受限网关 Token。
3. **坚持最小权限与单 Key 限额**：GCP 服务账号仅授 `Vertex AI User`，OpenRouter / OpenAI 务必配置单 Key 消费上限与月度预算硬顶。
4. **日志与告警强制脱敏**：在记录上游报错或发送故障通知时，必须自动抹除 `Bearer ...` Token 与 `BEGIN PRIVATE KEY` 私钥片段，前端只展示掩码（如 `sk-x...9f2a` 或 `sa:<project_id>`）。
5. **定期轮换与设置到期提醒**：对 90 天赠金账号或临时测试 Key 记录到期日，提前 7 天准备接班通道，避免到期当天全线雪崩。

如果你想进一步了解如何在服务端搭建一套支持多通道自动路由、失败冷却、主备降级与流式透传的统一网关架构，可以继续阅读这篇实战拆解：[多通道 AI API 路由与自动降级网关实战](/notes/zh/multi-provider-ai-api-routing-failover-gateway/)。
