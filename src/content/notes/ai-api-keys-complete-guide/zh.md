---
title: "2026 主流 AI API Key 申请与验收完全指南：从免绑卡免费额度到 GCP $300 Vertex AI 零摩擦接入"
summary: "一文打通 6 大主流 AI API 渠道（Google AI Studio、GCP $300 Vertex AI、DeepSeek、OpenRouter、OpenAI 与兼容网关）的申请流程、Base URL、模型路由与 curl 验收命令，重点详解零代码 5 步鼠标通过 Vertex Bridge 领取 sk-sn-... 短 Key 的首选方案，并附开源 Cloud Run 网关与后端直连玩法。"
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
benefitHighlight: "覆盖 6 大渠道：零代码 5 步领 GCP $300 短 Key + 60 秒自建兼容网关"
cardRequired: no
productCta: solaris-hub
takeaways:
  - "零门槛起步优先选 Google AI Studio（免绑卡、原生兼容 OpenAI 协议），需要高并发与长文本额度时再接入 GCP $300 Vertex AI 赠金。"
  - "新手小白解锁 GCP $300 首推免部署方案 Vertex Bridge（5 步纯鼠标导出最小权限 Vertex AI User JSON 即可秒领 sk-sn-...）；有自建或高并发需求可选 60 秒 Cloud Run 开源网关或后端直连 RS256 JWT。"
  - "拿到任何新 Key 后先跑 3 条通用 curl（/models、/chat/completions、余额查询），并组合多主用 Key 分流与 5 条安全红线防泄露、防超额。"
sourceType: original
---

对独立开发者和 AI 工具重度用户来说，最常卡住的往往不是写代码，而是「去哪申请稳定便宜的 AI API Key」「为什么 GCP 送了 $300 赠金却找不到 `sk-` 密钥」「换一家厂商是不是又要重写整套 SDK」。

好消息是，如今主流大模型厂商几乎全部支持 **OpenAI Chat Completions 兼容协议**。只要理清各家渠道的注册门槛、Base URL 与默认模型，你完全可以用一套代码无缝切换不同上游。本文将完整拆解 6 大主流渠道的申请步骤、GCP \$300 Vertex AI 的三种零摩擦接入玩法（含最推荐的 5 步零代码小白方案）、3 条通用 `curl` 验收命令，以及多 Key 防拥挤与安全红线。

---

## 一、6 大主流 AI API 渠道全景对比

| 渠道 | 官方注册入口 | 绑卡门槛 | 免费 / 充值机制 | OpenAI 兼容 Base URL | 推荐默认模型 | 官方余额直查 |
| --- | --- | --- | --- | --- | --- | --- |
| **Google AI Studio** | `aistudio.google.com` | **免绑卡** | 免费档有每日/每分钟限流，可随时升级按量付费 | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash` | 不支持 |
| **GCP $300 Vertex AI** | `console.cloud.google.com` | 需国际信用卡/借记卡验证 | 新账号赠送 **$300 试用金（90 天）**，可按量扣抵 Vertex AI | [Vertex Bridge](/tools/vertex-bridge/) `/api/v1` 或自建网关 | `gemini-4-hydrogen` / `gemini-4-neon` | 不支持（看 GCP Billing） |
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

### 2. GCP $300 Vertex AI：为什么没有静态 `sk-` Key？三种零摩擦接入玩法

很多用户领到 Google Cloud 新手 **\$300 赠金** 后，第一反应是在控制台到处找类似 `sk-xxxx` 的永久静态 API Key，结果翻遍菜单都找不到。

原因在于 **Vertex AI 采用企业级 IAM 鉴权体系**：它原生不发放永久静态 `sk-` 密钥，而是要求调用方拿着一种叫 **Service Account JSON** 的凭据文件（你可以把它想象成一张**「专用电子门禁卡」**），先去向 Google OAuth2 服务器换取有效期仅 **1 小时** 的临时通行证，才能调用模型。

如果你不想折腾命令行或服务器部署，直接用下面排在第一的 **「玩法 1（最推荐）」**，全程只在浏览器里点 5 分钟鼠标就能换取标准 `sk-sn-...` 短密钥。

#### 玩法 1（最推荐 / 零代码小白首选）：Vertex Bridge 在线生成 `sk-sn-...` 短 Key（全程鼠标 5 步搞定）

**不需要写一行代码、不需要装任何软件、也不用打开黑框命令行**。通过我们内置的自助桥接工具 **[Vertex Bridge（GCP \$300 免部署转 OpenAI Key）](/tools/vertex-bridge/)**，你在浏览器导出一个最小权限 JSON 文件上传，即可立刻领取标准 OpenAI 风格的 `sk-sn-...` 短密钥：

> **前提**：你已经在 Google Cloud 激活了新手 \$300 试用赠金。以下同时标出 **中文界面 / 英文界面** 按钮名，照着点即可：

1. **选对项目**：浏览器打开 [console.cloud.google.com](https://console.cloud.google.com/)，看页面**左上角**（Google Cloud 图标右边）的项目下拉框，确认选中的是你已领 \$300 赠金的项目（通常是 `My First Project`）。
2. **开启 Vertex AI 总开关**：点击顶部大搜索框输入 `Vertex AI API`，点进结果页后点击蓝色的 **「启用 / ENABLE」**，等 5~10 秒即可（若按钮已显示「管理 / MANAGE」，说明早就开启过，跳过本步）。
3. **新建 AI 专用服务账号**：再次搜索 `服务账号`（英文 `Service Accounts`）进入 **IAM 和管理 -> 服务账号（IAM & Admin -> Service Accounts）**，点击 **「+ 创建服务账号 / + CREATE SERVICE ACCOUNT」**，名称随便填（例如 `my-ai-key`），点击 **「创建并继续 / CREATE AND CONTINUE」**。
4. **只勾选最小权限 `Vertex AI User`（最关键一步）**：点击 **「选择角色 / Select a role」** 下拉框，在筛选框输入并**只点选** **`Vertex AI User`**（中文界面显示 **Vertex AI 用户**，旁边小字是 `roles/aiplatform.user`）。**切勿**选择「所有者 / Owner」或「编辑者 / Editor」！之后点「继续 / CONTINUE」->「完成 / DONE」。
5. **把「电子门禁卡（JSON）」下载到电脑**：回到列表点击刚才建好的服务账号邮箱 -> 切换到顶部 **「密钥 / KEYS」** -> **「添加密钥 / ADD KEY」** -> **「创建新密钥 / Create new key」** -> 保持默认 **JSON** 点 **「创建 / CREATE」**，浏览器会自动把一个 `.json` 文件保存到电脑「下载」文件夹。
6. **10 秒领走你的 `sk-sn-...` 短密钥**：登录 **[Vertex Bridge 工具页](/tools/vertex-bridge/)**，在「新建托管桥接」直接点击 **「从本地 JSON 文件读取」** 选中刚才下载的文件（无需打开复制乱码），保持默认区域 `global` 与默认模型 `gemini-4-hydrogen`，点击 **「验证并生成 `sk-sn-...` 密钥」**，几秒后复制生成的 Base URL（`/api/v1`）和 `sk-sn-...` 填入 Cherry Studio、Cursor 或任意 OpenAI SDK 即可开聊。

> **安全边界与小白必看 3 个问题**：
> - **加密与账单隔离**：上传的 SA JSON 经服务端 AES-256-GCM 加密落库，所有请求直连你自己的 GCP 项目并扣抵你自己的 \$300 赠金（单账号最多托管 2 个桥接，默认每日 300 次防刷配额）；
> - **会不会偷偷扣信用卡里的钱？** 不会。GCP \$300 新手试用期默认有硬上限，赠金用完或 90 天到期会自动停机，只要你不手动点击“升级完整付费账号”就不会扣费；且 `Vertex AI User` 权限只能调用 AI，动不了账单或云主机；
> - **以后不想用了怎么彻底收回权限？** 双重保险：① 在 Vertex Bridge 页面点「彻底删除」物理销毁密文；② 回到第 5 步的 Google Cloud「密钥 / KEYS」页面点右侧垃圾桶删除密钥，1 秒内立即彻底失效。

#### 玩法 2（进阶自建 / 不限每日配额）：60 秒自建开源网关（Cloud Run）

如果你想突破托管桥接每日 300 次请求上限，或者需要在团队内高并发使用，可以直接部署我们开源的零维护中转网关 **[solarisipro/vertex-openai-gateway](https://github.com/solarisipro/vertex-openai-gateway)**。它运行在 Google Cloud Run 免费额度内，自动利用 Cloud Run 托管身份换取 Vertex Token，对外暴露标准 `/v1/chat/completions` 与 `/v1/models`。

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
> 2. **警惕试用期区域 `404` / `403 PERMISSION_DENIED`**：当前 Gemini 4 / 3.x 模型统一通过 **`global`** 端点开放（`us-central1` 等单区域会报 `404`），请优先将区域固定在 **`global`** 并确认已开启 `Vertex AI API`（`aiplatform.googleapis.com`）；同时部分旗舰模型（如 `gemini-4-carbon`）或高频试用请求仍可能触发 `403 PERMISSION_DENIED`，推荐优先使用 `gemini-4-hydrogen` 或 `gemini-4-neon`。

#### 玩法 3（开发者直连 / 自有后端服务）：最小权限 Service Account JSON 免部署直连

如果你本身就有 Node.js、Cloudflare Workers 或 Python 后端，不想经过任何第三方中转或额外维护 Cloud Run 实例，也可以直接在自有服务端读取上面「玩法 1」第 1~5 步导出的最小权限 Service Account JSON（包含 `project_id`、`client_email`、`private_key`）：

1. 在服务端使用 Web Crypto API（`crypto.subtle`）用 PKCS#8 `private_key` 签发 RS256 JWT；
2. 向 `https://oauth2.googleapis.com/token` 换取 1 小时 Access Token（内存中缓存 50 分钟）；
3. 直接请求 Vertex AI 原生 OpenAI 兼容端点：
   `https://aiplatform.googleapis.com/v1beta1/projects/<PROJECT_ID>/locations/global/endpoints/openapi/chat/completions`（模型名带 `google/` 前缀，如 `google/gemini-4-hydrogen`）。

这种做法**零额外部署、零冷启动、换新 \$300 账号只需替换一份 JSON 凭据**，非常适合多账号轮换。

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
