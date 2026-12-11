---
title: "斯坦福 Agent 公开课 CS329Z + CS329A 导学：课表拆解与官网直达"
summary: "梳理斯坦福已公开的两门核心 AI Agent 课程——CS329Z（工程落地）与 CS329A（自进化前沿），附真实课表要点、2 周速通路径与官网外链。"
date: 2026-12-08
lang: zh
translationKey: stanford-ai-agents-open-courses
category: ai-workflow
sourceType: original
tags:
  - "AI Agents"
  - "Stanford"
  - "公开课"
cover: "/notes/stanford-ai-agents-open-courses/cover-zh.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "工程落地直接学 CS329Z（RAG、MCP、DSPy、MemGPT、Coding Agents）；做推理验证与 RL 研究再看 CS329A。"
  - "两门课官方大纲、Slides 讲义、论文阅读清单及部分录像均已公开在 stanford.edu，零门槛免费访问。"
  - "独立开发者不要从头逐集硬啃，优先对照 CS329Z 前 5 周讲义改造自己手头的 Agent 脚手架。"
slides:
  - src: "/notes/stanford-ai-agents-open-courses/cover-zh.png"
    caption: "斯坦福 CS329Z + CS329A 公开课总览"
  - src: "/notes/stanford-ai-agents-open-courses/slide-2-zh.png"
    caption: "两门课选课对比：工程实战 vs 自进化研究"
  - src: "/notes/stanford-ai-agents-open-courses/slide-3-zh.png"
    caption: "独立开发者 2 周高效啃课行动清单"
---

斯坦福在 2025 至 2026 年连续放出了两门含金量极高的 **AI Agent 公开课**：一门偏 **工程实战与系统架构（CS329Z）**，一门偏 **自进化、验证器与推理扩展（CS329A）**。两门课的官网、每周大纲、讲义链接与论文清单全部免费公开，非常适合独立开发者与 AI 工程师当成系统查漏补缺的案头索引。

## 两门课快速对比与官网直达

| 课程编号与名称 | 学期与授课团队 | 核心侧重点 | 适合谁看 | 官方公开入口 |
|---|---|---|---|---|
| **CS329Z: Engineering AI Agents** | Fall 2026 · Diyi Yang, Michael Ryan, John Yang | 复合式 AI 系统、Context Engineering、RAG、Tool Use / MCP、DSPy / LangGraph、记忆架构、多智能体与评测 | 做产品、写 Coding Agent / 工作流的**工程师与独立开发者** | [cs329z.stanford.edu](https://cs329z.stanford.edu/) |
| **CS329A: Self-Improving AI Agents** | Autumn 2025 · Aakanksha Chowdhery, Azalia Mirhoseini | Test-time Compute、强验证器（Verifiers）、代码反馈强化学习（RLEF）、树搜索规划、AlphaEvolve 与 SWE 评测 | 关注前沿算法、微调训练与自主推理演进的**研究者与进阶玩家** | [cs329a.stanford.edu](https://cs329a.stanford.edu/) |

> **视频补充入口**：[CS329Z 官方课程首页](https://cs329z.stanford.edu/) 内每一讲下方已直接嵌入对应的 `Slides` 与 `Video`（首讲公开录像见 [Stanford CS329Z Lecture 1](https://youtu.be/DGI4vucR71w)），按周点开即可。

## CS329Z：写工程必看的 5 个核心模块

按照 `cs329z.stanford.edu` 公开课表，前半程几乎就是一份「现代 Agent 生产避坑说明书」：

1. **复合式 AI 系统与上下文工程（Week 1–2）**
   - 把问题拆成检索器、模型、工具与优化器的协作，而不是把所有压力全塞进单次 Prompt；
   - 重点精读结构化 I/O、受限解码（Constrained Decoding）以及 Anthropic 总结的 *Effective Context Engineering* 思路。
2. **现代 RAG 与 Agentic Search（Week 2）**
   - 从基础切分、BM25 / DPR 混合检索、ColBERT 重排一路讲到 Self-RAG 与 Search-R1，把「检索失败到底卡在哪一步」拆得非常细。
3. **工具调用与标准协议 MCP（Week 3）**
   - 梳理 REST → Function Calling → **Model Context Protocol (MCP)** 的演进，并用 BFCL、ToolBench 与 τ-bench 量化工具调用准确率。
4. **编排框架、Scaffolds 与沙箱（Week 3–4）**
   - 同台对比 **DSPy**（编译式声明优化）与 **LangGraph**（状态图编排），并直接拆解开源 Coding Agent 骨架（`mini-SWE-agent`、`OpenHands`、`Pi`）里的上下文压缩与隔离策略。
5. **四类记忆架构、多智能体与主动式 Agent（Week 4–10）**
   - 明确区分工作记忆、情景记忆、语义记忆、程序记忆，对比 `MemGPT` 分层与遗忘问题，并在期末扩展到 Computer Use 与开源个人 Agent（如 `OpenClaw`）的权限边界。

## CS329A：想深入「自改进与验证」看这 4 条主线

`cs329a.stanford.edu` 公开课表聚焦在模型与 Agent 部署后如何「越用越聪明」：

- **Test-time Compute Scaling（第 2 讲）**：通过 Repeated Sampling（*Large Language Monkeys*）与合理分配推理算力，在部分场景用推理阶段换取比盲目做大参数更好的收益；
- **Robust Verification（第 3 讲）**：用可验证奖励（PRM / 规则 / 执行测试）缩小「生成能力强、验证抓瞎」的差距；
- **执行反馈与树搜索规划（第 4–6 讲）**：涵盖 `RLEF`（代码执行反馈 RL）、`LATS` 树搜索与 `DeepSeekMath` / `DAPO` 规模化强化学习；
- **前沿应用专场（第 7–19 讲）**：包括 `AlphaEvolve` 算法进化、`KernelBench` 写 GPU Kernel、`DeepScholar-Bench` 深度研究基准及机器人多模态 Agent。

## 独立开发者 2 周高效啃课清单

1. **第 1–3 天**：打开 [cs329z.stanford.edu](https://cs329z.stanford.edu/)，按顺序只翻 **Week 1–4** 的讲义（*Foundations → RAG → Tool Use & MCP → Scaffolds*），对照自己手头项目的 Prompt 和工具封装记下 3 处立刻可改的点（例如加观察掩码 `observation masking` 或隔离上下文）。
2. **第 4–7 天**：精读 CS329Z 中 **OpenHands / mini-SWE-agent / ReAct / CodeAct** 案例，在自己的测试仓跑通一个带沙箱验证循环的迷你 Coding Agent。
3. **第 2 周**：再打开 [cs329a.stanford.edu](https://cs329a.stanford.edu/)，重点看第 2 讲（推理时采样扩展）、第 3 讲（Verifier 设计）和第 13 讲（软件工程 Agent 评测），把「自动跑测试当验证器」接进你的 CI 或 Agent 闭环里。
