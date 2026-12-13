---
title: "Sign in with Bluesky for Datasette and Permissions Guide"
summary: "Integrate decentralized AT Protocol authentication into your Datasette instance instantly using the new datasette-auth-atproto plugin without third-party OAuth setup."
date: 2026-12-13
lang: en
translationKey: datasette-sign-in-with-bluesky
category: ai-workflow
sourceType: digest
sourceUrl: "https://simonwillison.net/2026/Dec/12/sign-in-with-bluesky/"
sourceLabel: "AI Feed · SimonW"
tags:
  - "Datasette"
  - "Bluesky"
  - "Auth"
cover: "/notes/datasette-sign-in-with-bluesky/cover-en.png"
coverRatio: "3/4"
productCta: solaris-hub
takeaways:
  - "Plug and play with zero third-party OAuth setup required"
  - "Leverage AT Protocol for decentralized user identity"
  - "Fine-grained access control with Datasette permissions"
slides:
  - src: "/notes/datasette-sign-in-with-bluesky/cover-en.png"
    caption: "Datasette Bluesky Authentication"
  - src: "/notes/datasette-sign-in-with-bluesky/slide-2-en.png"
    caption: "Root Cause: Eliminating complex OAuth provider configurations"
  - src: "/notes/datasette-sign-in-with-bluesky/slide-3-en.png"
    caption: "Actionable Guide: Install, configure permissions, and test login"
---

## Quick Diagnostic & Overview
| Scenario | Key Change or Root Cause | Actionable Approach | Trade-offs |
| --- | --- | --- | --- | 
| Secure internal database UI | Traditional OAuth setup is heavy | Install datasette-auth-atproto | Requires active AT Protocol identity |

## Step-by-Step Verified Workflow
1. Install the plugin via command line: `datasette install datasette-auth-atproto`.
2. Run your Datasette instance; the plugin works immediately out of the box without manual OAuth app creation.
3. Configure permissions via Datasette's native policy system to restrict database and table access per user identity.

## Verification & Checklist
- [ ] Verify plugin compatibility with your current Datasette version.
- [ ] Test the login flow using your existing Bluesky or AT Protocol handle.
- [ ] Confirm unauthorized users face correct restriction barriers on protected endpoints.
