---
title: "Stanford AI Agents Open Courses (CS329Z + CS329A): Syllabus Breakdown & Links"
summary: "A practical field guide to Stanford's open AI Agent courses—CS329Z (engineering compound systems) and CS329A (self-improving agents)—with direct links and a 2-week study plan."
date: 2026-12-08
lang: en
translationKey: stanford-ai-agents-open-courses
category: ai-workflow
sourceType: original
tags:
  - "AI Agents"
  - "Stanford"
  - "Open Course"
cover: "/notes/stanford-ai-agents-open-courses/cover-en.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "Pick CS329Z for practical agent engineering (RAG, MCP, DSPy, MemGPT, coding scaffolds); pick CS329A for test-time scaling, verifiers, and RL."
  - "Both syllabi, lecture slides, reading lists, and linked videos are publicly accessible at stanford.edu with zero paywall."
  - "Skip passive binge-watching—use Weeks 1–4 of CS329Z as a direct checklist to refactor your own agent loop."
slides:
  - src: "/notes/stanford-ai-agents-open-courses/cover-en.png"
    caption: "Stanford CS329Z + CS329A Open Courses Overview"
  - src: "/notes/stanford-ai-agents-open-courses/slide-2-en.png"
    caption: "Course Comparison: Engineering vs Self-Improvement"
  - src: "/notes/stanford-ai-agents-open-courses/slide-3-en.png"
    caption: "2-Week Builder Action Checklist"
---

Stanford has publicly posted two flagship **AI Agent** course hubs covering both hands-on system engineering (**CS329Z**) and frontier self-improvement research (**CS329A**). Full schedules, paper reading lists, and lecture links are open on `stanford.edu`, making them one of the highest-signal free references for builders and AI engineers.

## Quick Comparison & Official Links

| Course | Term & Instructors | Core Focus | Best For | Official Hub |
|---|---|---|---|---|
| **CS329Z: Engineering AI Agents** | Fall 2026 · Diyi Yang, Michael Ryan, John Yang | Compound AI systems, context engineering, RAG, tool use / MCP, DSPy & LangGraph, memory, multi-agent evals | Builders & engineers shipping **real-world agents and coding harnesses** | [cs329z.stanford.edu](https://cs329z.stanford.edu/) |
| **CS329A: Self-Improving AI Agents** | Autumn 2025 · Aakanksha Chowdhery, Azalia Mirhoseini | Test-time compute scaling, robust verifiers, execution feedback (RLEF), tree search, AlphaEvolve & SWE evals | Researchers & engineers exploring **reasoning scaling and RL loops** | [cs329a.stanford.edu](https://cs329a.stanford.edu/) |

> **Video pointer**: Individual lectures on [cs329z.stanford.edu](https://cs329z.stanford.edu/) link directly to `Slides` and `Video` as released (for example, Lecture 1 is on [YouTube](https://youtu.be/DGI4vucR71w)).

## CS329Z: The 5 Core Engineering Pillars

Looking directly at the Fall 2026 schedule on `cs329z.stanford.edu`, the curriculum reads like a production manual for modern agent stacks:

1. **Compound AI Systems & Context Engineering (Weeks 1–2)**
   - Frames agents as multi-component systems (models + retrievers + tools + optimizers) rather than oversized single prompts.
   - Covers constrained decoding, structured I/O, and practical context hygiene.
2. **Modern Retrieval & Agentic RAG (Week 2)**
   - Walks end-to-end from chunking, contextual retrieval, hybrid search, and ColBERT reranking to agentic loops like Self-RAG and Search-R1.
3. **Tool Use, Function Calling & MCP (Week 3)**
   - Traces standard interfaces from REST and function calling to the **Model Context Protocol (MCP)** specification, paired with BFCL, ToolBench, and τ-bench evaluations.
4. **Orchestration Frameworks & Agent Harnesses (Weeks 3–4)**
   - Contrasts declarative optimization in **DSPy** with graph-based orchestration in **LangGraph**, plus teardowns of real coding harnesses (`mini-SWE-agent`, `OpenHands`, `Pi`) and context compaction / observation masking.
5. **Memory, Multi-Agent & Proactive Systems (Weeks 4–10)**
   - Separates working, episodic, semantic, and procedural memory (`MemGPT` hierarchies, reflective consolidation) and closes with computer-use and proactive personal agents (`OpenClaw`).

## CS329A: 4 Research Tracks Worth Studying

The Autumn 2025 syllabus on `cs329a.stanford.edu` focuses on how agents improve through environment feedback rather than static pretraining alone:

- **Test-Time Compute Scaling (Lecture 2)**: Repeated sampling (*Large Language Monkeys*) and inference-compute allocation tradeoffs vs model size.
- **Robust Verification (Lecture 3)**: Shrinking the generation-verification gap using weak verifiers and process supervision.
- **Execution Feedback & Search Planning (Lectures 4–6)**: Grounding code models via execution feedback (`RLEF`), tree-search planning (`LATS`), and RL scaling (`DeepSeekMath`, `DAPO`).
- **Frontier Case Studies (Lectures 7–19)**: Covers `AlphaEvolve`, `KernelBench`, `DeepScholar-Bench`, and multimodal robotics agents.

## A 2-Week Builder Checklist

1. **Days 1–3**: Open [cs329z.stanford.edu](https://cs329z.stanford.edu/) and go straight through **Weeks 1–4** (Foundations → RAG → MCP/Tools → Scaffolds). Pick 3 concrete upgrades for your current project (such as observation masking or cleaner tool schemas).
2. **Days 4–7**: Inspect the referenced open-source coding harnesses (`mini-SWE-agent`, `OpenHands`) to see how they sandbox execution and bound context growth.
3. **Week 2**: Open [cs329a.stanford.edu](https://cs329a.stanford.edu/) and focus on Lectures 2, 3, and 13 to wire deterministic test runners and stronger verifiers into your own coding workflow.
