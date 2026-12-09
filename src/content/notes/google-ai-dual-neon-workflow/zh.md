---
title: "一条订阅跑两条 Neon 工作线：Antigravity 与 Gemini App 双池额度实战"
summary: "拆解 Google AI Pro/Ultra 订阅下 Antigravity 与 Gemini App 独立配额机制，澄清“只有网页端一半额度”的体感误区，并给出双线协同与省额度实战清单。"
date: 2026-12-09
lang: zh
translationKey: google-ai-dual-neon-workflow
category: ai-workflow
sourceType: original
tags:
  - "Gemini 4 Neon"
  - "Antigravity"
  - "工作流优化"
cover: "/notes/google-ai-dual-neon-workflow/cover-zh.png"
coverRatio: "3/4"
productCta: solaris-hub
takeaways:
  - "同一份 Google AI Pro/Ultra 订阅下，Gemini App（网页/移动端）与 Antigravity（桌面端/CLI）是两条独立的配额池，互不挤占。"
  - "Antigravity 体感像“只有网页一半”，是因为它按算力消耗计量（5 小时滚动窗口 + 周上限），多步读文件、跑命令和深度思考会成倍耗额。"
  - "用 Gemini App 承接调研、审图和方案拆解，把 Antigravity 留给改代码与验证，并搭配 Neon + Hydrogen 分级调度可轻松拉长可用额度。"
slides:
  - src: "/notes/google-ai-dual-neon-workflow/cover-zh.png"
    caption: "一条订阅两条 Neon 工作线总览"
  - src: "/notes/google-ai-dual-neon-workflow/slide-2-zh.png"
    caption: "配额机制对照：独立双池与算力计费真相"
  - src: "/notes/google-ai-dual-neon-workflow/slide-3-zh.png"
    caption: "双线协同交接模板与避坑清单"
---

很多开发者在订阅 **Google AI Pro（$19.99/月）** 或 **Google AI Ultra** 后都有同一个直观疑惑：**为什么同样用 Gemini 4 Neon，Antigravity 客户端感觉用一会儿就见底，额度像是只有网页版的一半甚至更少？**

把平台规则拆开后你会发现，这并不是“对半砍”，而是 Google 把消费端 **Gemini App** 与开发端 **Antigravity** 划成了**两套完全独立的配额池**——只要工作流拆对，一条订阅完全可以同时跑两条高强度 Neon 工作线，合法把实际有效产出拉高到多倍。

## 一、配额真相：为什么感觉 Antigravity 只有网页的一半？

Google 官方**并没有公布“Antigravity 额度 = 网页版 1/2”的固定比例**。产生这种体感的真实原因有三条：

| 维度 | 线 1：Gemini App（网页 / 手机 / Chrome） | 线 2：Antigravity（桌面 / IDE / `agy` CLI） | 独立开发者 API（Google AI Studio） |
|---|---|---|---|
| **配额池归属** | 独立消费端配额池 | 独立开发者 Agent 配额池 | 完全独立（按量付费 / Free Tier，不吃 Pro 订阅） |
| **计量逻辑** | 按对话轮次与 Deep Research / Canvas / 多模态负载动态限流 | 按**实际算力（Compute）**计量：**5 小时滚动刷新 + 每周总上限** | 按输入/输出 Token 与 Context Caching 单独计费 |
| **体感耗额速度** | 慢（单轮问答/文档拆解开销低，上下文可控） | 快（一次任务背后往往触发读文件、检索、终端重试、子代理编排） | 透明可控，支持在 Antigravity v2.38.0+ 中 BYOK 挂载 |
| **适用阶段** | 需求分析、架构选型、报错复盘、长文阅读、Deep Research | 跨文件重构、本地构建、自动化测试、浏览器/UI 实机验证 | 高频批处理、夜间无人值守自动化脚本 |

核心结论：**当你在 Antigravity 里把 5 小时滚动额度跑满时，网页端 `gemini.google.com` 的配额池其实依然是满的。** 相反，如果你把看文档、讨论方案、查资料这些“纯脑力”工作全塞进 Antigravity，就会用最贵的多步 Agent 算力窗口去干最轻的聊天活，自然觉得额度掉得飞快。

---

## 二、一条订阅跑两条 Neon 工作线的标准架构

把一条 Google AI Pro / Ultra 订阅拆成 **“前置规划线（Gemini App）+ 本地执行线（Antigravity）”**，两条线各吃各的配额池：

### 工作线 1：Gemini App 承接全部“重思考、轻操作”任务
在 `gemini.google.com`、移动端 App 或 Chrome 侧边栏使用 **Gemini 4 Neon**（以及 Deep Research / Canvas）：
1. **技术调研与方案拍板**：新库对比、API 文档梳理、数据库 Schema 评审，先在网页端敲定方案。
2. **报错诊断与日志分析**：把完整的 Traceback、CI 失败日志或慢查询直接丢给 Gemini App 定位根因。
3. **压缩成可执行清单**：让 Gemini App 把讨论结果收敛成一份结构化的修改规格（包含精确文件路径、函数名、边界条件与验收命令），再交给工作线 2 执行。

### 工作线 2：Antigravity 只做“非本地不可”的执行闭环
把 **Antigravity（桌面端 / IDE 插件 / `agy` CLI）** 的 5 小时滚动池专款专用，全部投入到必须触达本地文件与终端的环节：
1. **带确定规格进场**：不在 Antigravity 里从零漫游聊需求，避免 Agent 反复全仓搜索把前期额度烧光。
2. **Neon + Hydrogen 混合编排**：在 Antigravity 2.37.0+ 的三叉戟体系（Neon / Carbon / Hydrogen）与 Orchestrator 编排下：
   - **Gemini 4 Neon**：负责复杂排障、核心架构修改与关键代码审查（Planning / High Thinking）。
   - **Gemini 4 Hydrogen**：负责样板代码生成、批量小改、测试补全与常规文件编辑。
   合理分工后，单个 5 小时滚动窗口通常能多承接 2～3 倍的真实改动量。
3. **可选第三轨（BYOK 解耦）**：遇到临时大批量重构或刷全仓扫描时，可在 Antigravity 设置中填入 Google AI Studio 的独立 `GEMINI_API_KEY`（BYOK），将突发高耗流分流到按量付费，保住主订阅的周上限不被打穿。

---

## 三、可直接复制的双线交接 Prompt 模板

在 **Gemini App** 讨论完方案后，在对话最后发送这段指令生成交接清单，再直接粘贴给 **Antigravity**：

```text
请将我们刚才确认的方案收敛为一份给本地编程 Agent（Antigravity）直接执行的精简指令，要求：
1. 只列需要修改或新建的精确文件路径、核心函数/符号名和关键改动点；
2. 明确约束边界与不要改动的范围，避免 Agent 全仓无意义扫描；
3. 给出 1-2 条可直接在终端跑通的验证命令与预期通过标准；
4. 总字数控制在 400 字以内，使用纯 Markdown 列表输出。
```

---

## 四、2026 年最新规则与合规避坑清单

1. **禁止用第三方 OAuth 反代脚本把 Antigravity 额度转成外部 API**
   - 社区流传的 OAuth 提取反代玩法属于明确违约高风控区，会触发 Antigravity 访问封禁；虽然 Google 已更新条款将 Antigravity 封禁与 Gmail / Drive 主账号权益隔离，但仍会直接废掉你的开发工具额度。需要 API 并发请老实走 **Google AI Studio**。
2. **认清 2026-06-18 后的客户端迁移边界**
   - 原先依赖个人 Google OAuth 登录的独立 `Gemini CLI` 个人通道已于 **2026 年 6 月 18 日** 停止个人版直连支持；当前个人 Google AI Pro / Ultra 用户应统一使用 **Antigravity 桌面端或 `agy` CLI**，老 Gemini CLI 若需继续使用应绑定独立的 AI Studio / Vertex API Key。
3. **别指望 Google One 家庭组“一人订阅多人满额”**
   - 家庭组共享的是**同一个动态总额度池**（先到先得），并不是每个成员各拿一份独立满配；此外若使用教育优惠（SheerID），切记主号不能加入任何 Google 家庭组。
4. **随时用命令看余量，并管好超额开关**
   - 在 Antigravity CLI 中执行 `agy usage`（或交互会话里输入 `/usage`），可实时查看各模型分组的 5 小时/周余量与重置倒计时。
   - 在设置中检查 **AI Credit Overages（超额点数消费）** 选项：如果不想在额度见底时自动扣取额外付费点数，请将其设置为关闭/手动确认。
