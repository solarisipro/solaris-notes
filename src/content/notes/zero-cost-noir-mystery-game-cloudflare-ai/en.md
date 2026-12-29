---
title: "Shipping a $0 Noir Deduction Web Game: Dual-Repo Cloudflare Proxy, 60fps Canvas2D Living Pets & Socratic AI"
summary: "An architectural postmortem of how KARVETHIUM launched inside Solaris Notes at /karvethium/ with zero server cost: public/private repo secret isolation, same-origin Pages Functions proxying, a pure Canvas2D articulated pet engine, spoiler-safe AI hints, and anonymous D1 funnel telemetry."
date: 2026-12-28
lang: en
translationKey: zero-cost-noir-mystery-game-cloudflare-ai
category: free-cloud
sourceType: original
tags:
  - "Cloudflare Pages"
  - "Cloudflare D1"
  - "Canvas2D"
  - "AI Game"
  - "Indie Dev"
productCta: solaris-hub
takeaways:
  - "Combining a thin public proxy with a private backend repo lets you serve a deduction game on your main domain and SEO footprint without ever leaking case answers."
  - "A pure Canvas2D multi-joint pet renderer (breathing, blinking, live eye tracking, twin tails, wings, and S-curve koi swimming) beats static cutouts by eliminating bright-background halo artifacts at near-zero bundle weight."
  - "Constrain the LLM to a Socratic questioner fed only discovered clues, with deterministic local fallback so free-tier rate limits never break the game loop."
cover: "/notes/zero-cost-noir-mystery-game-cloudflare-ai/cover.webp"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0 hosting · Archived architecture postmortem & engineering patterns"
---

When indie developers ship a browser game alongside an existing site, two common traps show up fast: spinning up a separate domain that splits traffic and adds billing overhead, or bundling level answers inside client-side JSON where anyone opening DevTools ruins the mystery.

This postmortem breaks down how we embedded **KARVETHIUM** into Solaris Notes at **$0 incremental server cost** (the experimental live demo has since been archived so the main site stays focused on developer guides and tools) while solving answer leakage, awkward cutout sprites, spoiler-prone AI hints, and blind analytics.

---

## 1. Public/Private Dual-Repo Isolation Behind a Same-Origin Proxy

Because our main site repository is **public**, case solutions, contradiction pairs, multi-tier hints, and truth recaps cannot live in it. We split responsibilities cleanly:

| Layer | Location | Visibility | Responsibility |
| :--- | :--- | :--- | :--- |
| Game Bundle | `solaris-notes/public/karvethium/` | Public | Public case briefs, clues, and witness profiles only |
| SPA Deep-Link Fallback | `functions/karvethium/[[path]].js` | Public | Rewrites extensionless deep routes to `index.html` while keeping real 404s for missing assets |
| Thin API Proxy | `functions/api/cases/[[path]].js` | Public | Forwards `/api/cases/*` to the private backend origin |
| Secrets & Grading | `karvethium/functions/_data/*` | **Private** | Holds all `contradictions`, `timelineOrder`, `verdictAnswers`, and AI prompts |

> **Gotcha we hit**: Cloudflare Pages ignores `200` internal rewrites in `_redirects` when a `404.html` file is present, which initially broke refreshes on `/karvethium/cases/fs-01-seventh-bell`. Moving fallback handling into `functions/karvethium/[[path]].js` fixed deep routes cleanly without masking broken asset URLs.

Every build runs `verify-no-answer-leak.mjs` against both `dist/` and `dist/karvethium/` to verify zero locked evidence IDs, contradiction keys, or truth headlines leak into client artifacts.

---

## 2. Replacing Static Cutouts with a 60fps Canvas2D Living Pet Engine

Our first iteration generated static pet illustrations and stripped backgrounds with a BFS cutout script. Against sunlit window frames inside oil-painting crime scenes, dark fur developed faint halos and looked unmistakably like pasted stickers.

So we replaced static images with a pure Canvas2D articulated renderer shared by both **Spirit Pets** and **KARVETHIUM**:

1. **Zero border or halo artifacts**: Layered radial/linear gradients plus warm lantern rim light blend cleanly onto any scene brightness.
2. **Four species with distinct joint animation**:
   - Twin-tailed Ember/Bamboo Fox with twitching ears and outstretched leap pose;
   - Rune Stone / Celadon Dragon with flapping wings, pulsing chest crystal, and orbiting pearl;
   - Blood Vow / Cinnabar Koi with 3-segment phase-delayed S-curve swimming and veined fins;
   - Raven / Bamboo Sparrow with flapping wings, flowing scarf, and gold charm.
3. **Real-time responsiveness**: Pupils and head tilt track the player's cursor or lantern, irregular natural blinking (~3.6s cycle), click-hop physics, and a live `Classic / Relic` skin toggle.

---

## 3. Spoiler-Safe Socratic AI with Local Rule Fallback

Handing an LLM the case answer makes it blurt out the culprit. Instead:

- **Public-only context**: Prompts receive only clues and statements the player has actually uncovered — never `verdictAnswers` or locked evidence;
- **Socratic constraint**: The pet companion asks pointed questions highlighting potential physical or timeline mismatches instead of naming the culprit;
- **Graceful local fallback**: If the free AI gateway times out or hits a quota ceiling, the endpoint transparently responds via deterministic local logic (`engine: "local"`).

Players who raise their pet's Bond to **≥ 50** in **Spirit Pets** unlock **+2 extra daily AI/hint credits** inside KARVETHIUM.

---

## 4. Zero-PII Funnel Telemetry on Cloudflare D1

To see where players drop off across cases without adding third-party trackers, we added a compact `karvethium_events` table in D1:

- Stores only truncated `SHA-256` `session_hash` values, a strict event allowlist (`case_open`, `clue_found`, `contradiction_hit`, `case_solved`, `ai_analyze`, `waitlist_join`, etc.), and `case_id`;
- Powers a super-admin dashboard tracking 7-day active sessions, the Open → Clue → Crack → Solve funnel, per-case completion rates, and early-access waitlist signups.

---

## 5. Archive Note & Related Resources

To keep the main site focused on practical engineering guides and free developer tools, the live **KARVETHIUM** and **Spirit Pets** experimental demos have been archived from the site. This postmortem remains published as an architectural reference on dual-repo proxying, Canvas2D animation, and spoiler-safe AI prompting.

- Free Full-Stack Utilities: **[Explore the Developer Tools Hub](/en/tools/)**
- More Engineering Playbooks: **[Browse All Guides](/en/archive/)**
