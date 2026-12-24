---
title: "Gemini Team 开通与 Antigravity 接入全指南：自有域名零停机、风控避坑与防扣费"
summary: "面向团队与独立开发者的 Gemini Team Standard / Premium 完整实操手册：免 GCP 与免迁移企业邮箱的 TXT 域名验证、手机号风控与工单避坑、Google Admin 与 Gemini Admin 双后台配置、Antigravity 客户端接入及到期防扣费清单。"
date: 2026-12-24
lang: zh
translationKey: gemini-team-antigravity-setup-guide
category: free-ai
sourceType: original
tags:
  - "Gemini Team"
  - "Antigravity"
  - "Google Workspace"
productCta: solaris-hub
takeaways:
  - "Gemini Team（Standard / Premium）无需预先购买 Google Workspace 或创建 GCP 项目，1–200 席位可自助开通，且默认不将 Antigravity 处理的数据用于模型训练。"
  - "用自有域名现有企业邮箱注册时，务必跳过“激活 Gmail / 修改 MX 记录”，仅新增一条 DNS TXT 验证记录，确保原有企业收发信零中断。"
  - "域名未验证且未激活订阅前，账号仍按免费个人账号归类，Workspace 客服无法人工解锁短信风控；需用正式 Chrome 或官方移动 App + 实体手机号一次通过。"
cover: "/notes/gemini-team-antigravity-setup-guide/cover.jpg"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: yes
benefitHighlight: "1-200 席位自助开通 · 零改 MX + 双后台全流程"
---

> 先说结论：**Gemini Team** 是 Google 专门面向中小团队（1–200 席位）推出的自助式 Antigravity 与 Gemini 商业方案。它**不需要预先购买 Google Workspace，也不需要搭建 Google Cloud 项目**，并且可以通过「保留现有企业邮箱 + 仅加一条 DNS TXT 验证记录」实现零停机接入。
>
> 本文基于 Google Antigravity 最新官方文档整理于 2026 年 12 月，套餐细则与控制台路径以官方实时页面为准。

---

## 一、先搞懂定位：Gemini Team vs 个人 AI Pro vs Workspace PAYG

很多开发者一上来就被个人版、Workspace、Gemini Team、Gemini Enterprise 绕晕了。其实只要看这张对照表，就能快速决定该走哪条路：

| 对比维度 | 个人 Google AI Pro | Gemini Team（Standard / Premium） | Workspace Pay-as-you-go |
| :--- | :--- | :--- | :--- |
| **适用对象** | 个人 `@gmail.com` 账号 | 1–200 席位的团队或工作室（Standard 与 Premium 合并计上限） | 已有直购绑卡 Google Workspace 商业版的组织（无席位上限） |
| **官方参考价（USD）** | **$19.99/月** | **Standard**：年付 **$20/席位/月**（月付 **$25/席位/月**）<br>**Premium**：年付 **$100/席位/月**（月付 **$125/席位/月**） | **$0 席位费**，按量消耗组织预付额度 |
| **是否需要已有 Workspace** | 不需要 | **不需要**（有或没有均可直接开通） | 需要（仅限合规地区在线刷卡订阅的非教育/非免费试用版） |
| **是否需要 GCP 项目** | 不需要 | **不需要** | 不需要 |
| **配额与计费模型** | 个人 5 小时滚动 + 每周上限，可选个人超额点数 | **每席位独立 5 小时 + 每周 Gemini 配额**（在 Antigravity 与 Gemini agent 间共享；**Team Premium 为 5 倍用量**；**不**在成员间共享大池，这一点不同于 Gemini Enterprise） | 无基础席位费，按量消耗组织共享的**预付额度（Prepaid credits）** |
| **包含的 Gemini 模型** | Gemini 4 Neon / Carbon / Hydrogen 等（按订阅档位） | 基础配额覆盖 **Gemini Neon、Carbon、Helium、Hydrogen** 及 **Orchestrator** | 通过预付额度按 Token 计费调用 |
| **第三方模型（Claude 等）** | 付费 Pro/Ultra 按官方当期规则包含 | 基础配额不含；需管理员在付费期开启 **Pay-as-you-go 预付额度**后使用 **Claude Sonnet 5.5 (thinking)** 与 **Claude Opus 5.5 (thinking)**（**免费试用期不可用**） | 管理员开启并充值预付额度后按 API 单价扣费 |
| **数据隐私承诺** | 遵循消费端条款 | 默认**不将 Antigravity 处理的数据用于训练 AI 模型** | 默认不用于训练 AI 模型 |
| **个人 Gemini API Key (BYOK)** | 支持（仅个人账号） | **不支持** | **不支持** |

### 开通前必须知道的 3 条硬边界

1. **不支持的结算类型**：Gemini Team 目前**不支持**代理商托管（resold）的 Google Workspace 账号，也**不支持**账期发票（net-terms / invoiced）结算，仅支持在合规地区直接在线绑卡开通。有上述需求的组织需要改走 **Gemini Enterprise** 或 **Google Cloud Project + Gemini API**。
2. **客户端支持边界**：
   - **支持**：**Antigravity App（桌面端）**、**Antigravity CLI（`agy`）** 以及 **IDE 插件**（VS Code、Visual Studio、Eclipse、JetBrains IDEs、Android Studio、Zed、Xcode）。
   - **不支持**：**独立版 Antigravity IDE** 仅限个人 Google 账号登录，不支持 Workspace 或 Gemini Team 账号。
3. **严格区分个人与团队计费入口**：**切勿**对 Gemini Team 或 Workspace 账号使用个人版的 `one.google.com/ai/credits` 页面或 CLI 内的 `/credits` 个人充值指令。团队的用量、超额开关和预付额度统一在 **Gemini Admin Console**（`https://gemini.admin.google.com`）管理。

---

## 二、开通前准备（零踩坑清单）

正式点开通链接之前，把以下 4 样东西准备好，可以省掉 90% 的来回折腾：

1. **自有域名 + 现有企业邮箱**：例如 `ai@yourcompany.com`（使用通用商业后缀更稳妥，确保该邮箱能正常接收来自外部的验证邮件）。
   - **关键提醒**：提前把「企业邮箱收信密码」和待会要设的「Google 管理员账号密码」分别记清楚——**这两套密码完全独立**，千万别混用。
2. **可控的 DNS 解析权限**：能够登录域名所在 DNS 服务商后台，新增一条 `TXT` 记录。
3. **国际双币实体信用卡**：支持国际在线扣款的实体 Visa 或 Mastercard，用于绑卡及预授权验证。
4. **干净的登录环境与实体手机号**：本机**正式版 Chrome（无痕窗口）**或手机端官方 **Google / Gmail App**，以及一张近期未高频用于验证 Google 账号的实体运营商手机号。

---

## 三、分步开通与自有域名零停机接入（保留现有 MX）

整个流程的核心原则是：**只向 Google 证明“这个域名归我管”，绝不把原有的企业邮箱邮件流迁走。**

### Step 1：从官方直达入口发起开通

根据团队规模与用量预期选择入口：

- **Team Standard**（常规起步）：[官方直达链接](https://workspace.google.com/solutions/routing?uj=agy&uj=entrypoint-xpaxs-agymarketinggtstandard)
- **Team Premium**（高强度工程团队，**5 倍**单席位用量）：[官方直达链接](https://workspace.google.com/solutions/routing?uj=agy&uj=entrypoint-xpaxs-agymarketinggtpremium)

### Step 2：用现有工作邮箱注册并设密

- 使用 `@yourcompany.com` 工作邮箱走保留现有邮箱的注册流程。
- 去**原企业邮箱的收件箱**读取 Google 发来的邮箱验证码，完成邮箱所有权验证，并设置独立的 Google 管理员登录密码。

### Step 3：确认席位与完成绑卡

- 初期验证阶段建议从 **1 个席位**起步，后续随时可在管理后台按需增减（Standard 与 Premium 合计最高 200 席位）。
- 使用支持国际扣款的实体 Visa / Mastercard 完成在线绑卡验证。

> **下单前防扣费提醒（2026 年 12 月实测）**：Google 会随时调整促销政策（例如取消 `$0` 免费试用、改为前 3 个月折扣且**首日直接扣款**）。点击最终付款确认前，务必核对结算页上的 **“今日应付金额”** 与 **计费周期（按年绑定 vs 按月灵活付费）**。如果本意只是 0 元体验却看到立即收费，直接关闭页面即可，不要填卡提交；单人使用场景建议先与个人版 **Google AI Pro（$19.99/月）** 对比性价比后再决定。

### Step 4：DNS 域名验证（零停机红线）

进入域名所有权验证环节后，严格遵守两条操作纪律：

1. 登录你的域名 DNS 控制台，**仅新增** Google 提供的那一条 **`TXT`** 所有权验证记录。
2. 向导中如果出现「**激活 Gmail**」「**迁移邮件服务**」或「**更改 MX 记录**」的选项，**一律跳过或选择稍后处理**——绝不修改或删除域名原有的 `MX`、`SPF`、`DKIM` 以及网站 `A / CNAME` 记录。

这样操作完成后，你原有的企业邮箱收发信全程 **零中断**，同时域名在 Google 侧获得完整的组织级验证身份。

---

## 四、注册阶段高频卡点与排错（实战避坑）

### 卡点 1：收不到邮箱验证码 / 误入 Gmail 死循环

**典型现象**：登录 Google 时提示“验证码已发往 `ai@yourcompany.com`”，于是顺手去打开 Gmail 登录收信，结果 Gmail 又让你收验证码，陷入死循环。

**排查与解法**：
- 走“保留现有企业邮箱”路线时，邮箱实体仍在你原来的企业邮箱服务商那边，**不在 Gmail 里**。必须打开**原企业邮箱的网页版/客户端**收信。
- 仔细核对企业邮箱右上角当前登录的子账号名：浏览器很容易自动记住主管理员或客服子账号，导致登错收件箱以为没收到信。
- Google 发送的验证邮件有时会被企业邮箱判定为低优先级，记得同步检查**「垃圾邮件」**与**「隔离区」**，或通过企业邮箱管理员后台的收信日志确认是否被拦截。

### 卡点 2：`challenge/iap` 手机号验证报“此电话号码用于验证的次数过多”

**典型现象**：在 Google 安全校验页反复更换多个手机号，均提示“此电话号码用于验证的次数过多”或无法用于验证。

**真实原因**：往往不是手机号本身超限，而是**非标准嵌入式浏览器特征 + 高风险共享出口 IP + 历史验号频率**叠加触发了 Google 的环境风控。

**实测推荐解法**：
1. **优先切到手机端官方 App 过验证**：打开手机上的 **Gmail App** 或 **Google App** → 添加账号 → 登录你的 `@yourcompany.com` 管理员账号，移动端风控通常明显低于桌面网页端。只要手机端通过一次短信验证，桌面端即可恢复正常登录。
2. **如必须在电脑端操作**：改用本机**正式版 Chrome 无痕窗口**，在登录页左下角先将语言切为 **`English (United States)`**。
3. **严守号码纪律**：只使用本人或团队成员的实体运营商手机号，切忌使用接码平台或虚拟号；一旦连续报错，**立刻停手换环境或等待冷却**，连续狂试只会延长风控锁定。

### 卡点 3：为什么半成品账号提交 Workspace 人工恢复工单会被拒？

这是最容易踩坑的地方：如果在**完成 DNS TXT 验证**和**激活有效订阅**之前就卡死在手机验证页，此时在 Google 后端系统眼里，这个账号依然被归类为**“未验证域名的个人免费 Google 账号”**。

因此，即便你提交了 Google Workspace 支持工单，官方客服也会明确回复：不符合 Workspace 人工支持资格，**无法代为提交表单，也无法人工介入解锁手机号验证**。

**止损方案**：
- 由于域名此时尚未在 Google 侧完成最终验证，**域名本身并没有被占坑锁死**。
- 如果某个半成品邮箱账号已经彻底卡死，不要再花时间纠缠工单，直接在你的企业邮箱后台**新开一个备用邮箱账号**（例如 `team@yourcompany.com`），回到干净的正式 Chrome / 官方移动 App 环境下重新走开通流程，通常比抢救旧账号快得多。

---

## 五、双后台激活配置与 Antigravity 客户端验收

开通并完成 DNS TXT 验证后，需要先后检查两个官方管理后台，才能确保成员正常使用全部能力：

### 后台 1：Google Admin Console（`https://admin.google.com`）

1. 依次进入：`Apps > Additional Google services > Google Cloud Platform > AI developer tools settings`。
2. 确认 **AI developer tools** 处于允许/开启状态（默认开启，若组织曾关闭过需手动打开）。

### 后台 2：Gemini Admin Console（`https://gemini.admin.google.com`）

1. **分配席位**：为自己及团队成员分配 **Team Standard** 或 **Team Premium** 席位。
2. **模型策略（Allowed models）**：
   - 默认为 `All Gemini models`（覆盖 Gemini Carbon、Neon、Helium、Hydrogen 及 Orchestrator）。
   - 如需启用 **Claude Sonnet 5.5 (thinking)** / **Claude Opus 5.5 (thinking)**，需在正式付费期（**非试用期**）开启 Pay-as-you-go 预付额度后，将策略切换为 `All models, including third-party models`。
   - 也可选 `Only selected models` 精细限制允许的模型和思考等级。
3. **权限与远程能力**：
   - 按团队安全规范设置权限预设上限（`Request Review` / `Auto` / `Turbo`）。
   - 按需决定是否开启 **Remote Control** 与 **Hosted remote agents**（默认**关闭**，如需开启还需确认 Google Admin Console 中已启用 Google Cloud Platform 与 Additional Google services）。

### 客户端登录与额度核验

1. 打开 **Antigravity App** 或 **Antigravity CLI（`agy`）**（或受支持的 IDE 插件）。
2. 先退出原有个人账号（CLI 中执行 `/logout`），点击 **Continue with Google**，使用 `@yourcompany.com` 登录并在方案选择页选中 Team 方案。
3. **核验配额显示**：
   - **Antigravity App**：打开 **Settings > Usage**（旧版本可能显示为 `Models & Usage`），或在模型选择器中点击 **View Usage**。
   - **Antigravity CLI**：在交互会话中执行 `/usage`（或终端执行 `agy usage`）。
   - **管理员全局视角**：在 Gemini Admin Console 的 **Usage & spend** 查看成员的 5 小时/每周配额使用百分比、超额溢出状态和重置时间。

---

## 六、试用防扣费与日常运维清单

如果本次开通带有试用期，或者开启了按量预付额度，建议在**开通当天**就完成以下 4 项防扣费动作：

1. **立即记录账单关键字段**：打开 `https://admin.google.com` → **Billing（结算） > Subscriptions（订阅）**，进入 Gemini Team 订阅详情页，保存：
   - 开通日期
   - **试用结束日 / 首次自动扣费日期**
   - **订阅详情 / 取消订阅直达 URL**
   - 支付方式备注（仅记卡片别名或尾号，严禁明文记录卡号与安全码）
2. **设置三级到期提醒**：在团队日历或运维看板中设置 **`T-7` / `T-3` / `T-1`** 三级提醒。决定不续费时，务必在扣费日前通过订阅详情页完成取消，并保存确认邮件或页面回执。
3. **管好 Pay-as-you-go 预付额度红线**：
   - 在 Gemini Admin Console 的 **Usage & spend** 设置**月度自动充值上限（Monthly spend limit）**，防止失控消耗。
   - 牢记官方规则：预付额度自购买起 **1 年有效**、除补充条款允许外**不可退款**；且扣费存在异步延迟，可能出现短暂负余额（需清零后才可继续使用）。
   - 不开启超额溢出（Pay-as-you-go overages）时，触达 5 小时或每周配额上限后请求只会暂停等待重置，**不会产生任何计划外账单**。
4. **注意：官方预付额度仅限团队内部范围**：Workspace 预付额度**不能**抵扣 Google AI Studio 的调用费用（AI Studio 需要独立的 Google Cloud Billing 结算账号）。

---

## 延伸阅读

- 如果你暂时只想用个人账号跑双端额度池，先看这篇：[一条订阅跑两条 Neon 工作线：Antigravity 与 Gemini App 双池额度实战](/notes/zh/google-ai-dual-neon-workflow/)
- 如果你想对比个人版免费层、学生优惠与开发者侧门，参考：[Gemini Pro 免费与低成本使用指南：官方渠道与开发者配额汇总](/notes/zh/gemini-pro-free-access-guide/)
