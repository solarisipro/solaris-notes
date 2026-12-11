---
title: "One Subscription, Two Neon Workflows: Antigravity + Gemini App Quota Guide"
summary: "How Google AI Pro & Ultra split quota pools between Gemini App and Antigravity, why Antigravity feels like 'half' the web limit, and how to run two Neon workflows cleanly."
date: 2026-12-09
lang: en
translationKey: google-ai-dual-neon-workflow
category: ai-workflow
sourceType: original
tags:
  - "Gemini 4 Neon"
  - "Antigravity"
  - "Quota Strategy"
cover: "/notes/google-ai-dual-neon-workflow/cover-en.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "Under one Google AI Pro/Ultra plan, Gemini App (web/mobile) and Antigravity (IDE/CLI) use separate quota pools that do not drain each other."
  - "Antigravity feels smaller because it meters multi-step agent compute (file reads, terminal runs, retries) inside a 5-hour rolling window plus a weekly cap."
  - "Do research and spec drafting in Gemini App, reserve Antigravity for local edits & verification, and pair Neon with Hydrogen to stretch every 5-hour window."
slides:
  - src: "/notes/google-ai-dual-neon-workflow/cover-en.png"
    caption: "One Subscription, Two Neon Workflows"
  - src: "/notes/google-ai-dual-neon-workflow/slide-2-en.png"
    caption: "Quota Pools & Compute Metering Explained"
  - src: "/notes/google-ai-dual-neon-workflow/slide-3-en.png"
    caption: "Handoff Template & Guardrail Checklist"
---

Developers on **Google AI Pro ($19.99/mo)** or **Google AI Ultra** often notice the same pattern: **running Gemini 4 Neon inside Antigravity drains much faster than chatting with Neon on `gemini.google.com`—making it feel like Antigravity only gets half the web quota.**

Google has **not** published a fixed `1/2` ratio. Instead, your single subscription unlocks **two separate quota pools** with very different metering rules. Once you split your workflow across both surfaces, one subscription cleanly powers two parallel Neon tracks without hitting walls mid-sprint.

## 1. Why Antigravity Feels Like "Half" the Web Quota

| Dimension | Track 1: Gemini App (Web / Mobile / Chrome) | Track 2: Antigravity (Desktop / IDE / `agy` CLI) | Developer API (Google AI Studio) |
|---|---|---|---|
| **Quota Pool** | Consumer Gemini App pool | Dedicated Antigravity agentic pool | Completely separate (Free Tier / Pay-as-you-go) |
| **Metering Model** | Dynamic limits across chat turns, Deep Research & Canvas | **Compute-based**: **5-hour rolling refresh + weekly cap** | Token-based billing + context caching |
| **Burn Rate Feel** | Slow (single-turn prompts, user-controlled context) | Fast (each prompt triggers file scans, tool calls, test retries, orchestration) | Predictable; supports BYOK inside Antigravity v2.38.0+ |
| **Best Workload** | Architecture design, log postmortems, Deep Research, spec drafting | Multi-file edits, builds, test loops, browser/UI verification | High-volume batch runs or unattended automation |

Key takeaway: **When Antigravity hits its 5-hour rolling ceiling, your Gemini App quota pool is still untouched.** Burning Antigravity compute on open-ended brainstorming or reading long docs is what makes the developer pool evaporate prematurely.

---

## 2. The Dual Neon Workflow Architecture

Split every engineering task into a **Planning Track (Gemini App)** and an **Execution Track (Antigravity)**:

### Track 1 — Gemini App for Research, Design & Diagnosis
Use **Gemini 4 Neon** (plus Deep Research and Canvas) on `gemini.google.com` or the mobile/desktop Gemini App:
1. **Architecture & trade-off reviews**: Compare libraries, design schemas, and review API contracts before touching local code.
2. **Traceback & log triage**: Paste full CI logs, stack traces, or profiler outputs into Gemini App to pinpoint root causes without burning Antigravity agent loops.
3. **Spec compression**: Converge the discussion into a tight, file-scoped implementation checklist before opening Antigravity.

### Track 2 — Antigravity for Local Edits, Builds & Verification
Reserve Antigravity's 5-hour rolling window strictly for work that needs filesystem, terminal, git, or browser access:
1. **Enter with a crisp spec**: Feed Antigravity exact file paths and verification commands so it skips expensive repo-wide exploration.
2. **Pair Gemini 4 Neon with Gemini 4 Hydrogen**: Inside Antigravity's v2.37.0+ model trident (Neon / Carbon / Hydrogen) and Orchestrator:
   - **Gemini 4 Neon**: Handle complex planning, root-cause debugging, and security/architecture checks.
   - **Gemini 4 Hydrogen**: Execute routine edits, boilerplate, and test additions at lower compute cost.
   Combining both typically stretches a single 5-hour window 2–3x further than forcing Neon on every trivial edit.
3. **Optional Track 3 — BYOK Isolation**: Google AI Studio API keys sit outside consumer Pro/Ultra pools. In Antigravity (v2.38.0+), configure your own `GEMINI_API_KEY` (Bring Your Own Key) for bursty refactors so your weekly subscription cap stays intact.

---

## 3. Copyable Handoff Prompt (Gemini App → Antigravity)

After finalizing a design in **Gemini App**, run this prompt and paste the output directly into **Antigravity**:

```text
Condense our agreed solution into a concise execution brief for a local coding agent (Antigravity):
1. List only the exact file paths to create or edit, target symbol names, and concrete changes.
2. State explicit non-goals/boundaries so the agent avoids unnecessary repo-wide scans.
3. Include 1-2 terminal verification commands and expected pass criteria.
4. Keep the entire brief under 300 words in plain Markdown bullets.
```

---

## 4. 2026 Rules & Compliance Guardrails

1. **Avoid OAuth reverse-proxy wrappers on Antigravity logins**: Turning consumer Antigravity OAuth sessions into third-party API endpoints violates ToS and risks Antigravity access suspension (while Google's updated terms isolate Antigravity bans from Gmail/Drive, you still lose your coding quota). Use **Google AI Studio** for external API traffic.
2. **Remember the 2026-06-18 Gemini CLI transition**: Individual Google OAuth login for standalone `Gemini CLI` ended on **June 18, 2026**. Personal AI Pro/Ultra subscribers should run **Antigravity (`agy`)**, or bind a dedicated AI Studio / Vertex API key if keeping legacy CLI workflows.
3. **Family Sharing does not multiply full Pro quotas**: Google One Family members share a dynamic group pool rather than receiving separate full Pro allowances (and student promos disallow active family group membership).
4. **Monitor usage & overage settings**: Run `agy usage` (or `/usage` inside interactive sessions) to inspect per-model 5-hour and weekly headroom, and check **AI Credit Overages** settings before allowing automatic extra credit spend.
