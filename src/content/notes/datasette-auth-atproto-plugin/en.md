---
title: "datasette-auth-atproto 0.1 Released for Bluesky Logins"
summary: "Simon Willison released a new authentication plugin enabling zero-config sign-ins to Datasette using Bluesky and AT Protocol handles."
date: 2026-12-14
lang: en
translationKey: datasette-auth-atproto-plugin
category: indie-dev
sourceType: digest
sourceUrl: "https://simonwillison.net/2026/Dec/12/datasette-auth-atproto/"
sourceLabel: "AI Feed · SimonW"
tags:
  - "Datasette"
  - "ATProtocol"
  - "OpenSource"
cover: "/notes/datasette-auth-atproto-plugin/cover-en.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "Zero Setup: Skip complex developer app registrations found in OAuth."
  - "URL Identity: Use AT Protocol handles directly as sign-in identifiers."
  - "Seamless Flow: Modeled after clean authentication UX patterns."
slides:
  - src: "/notes/datasette-auth-atproto-plugin/cover-en.png"
    caption: "Cover: Datasette AT Protocol Auth"
  - src: "/notes/datasette-auth-atproto-plugin/slide-2-en.png"
    caption: "Key Shift: Ditching heavy OAuth setups"
  - src: "/notes/datasette-auth-atproto-plugin/slide-3-en.png"
    caption: "Action Guide: Steps to deploy and test"
---

## Quick Diagnostic Overview
| Scenario | Key Change or Root Cause | Actionable Approach | Trade-offs |
| --- | --- | --- | --- | 
| Self-hosted SQLite UI Auth | Traditional OAuth setup is too heavy | Install datasette-auth-atproto 0.1 | Requires AT Protocol identifier support |

## Verified Workflow
1. Prepare your running Datasette instance.
2. Install the plugin via pip: pip install datasette-auth-atproto.
3. Configure your metadata or configuration file to enable the plugin.
4. Access the login prompt and enter your AT Protocol handle to initiate authentication.

## Verification & Edge Cases
- Verify that the handle resolution successfully points to your active PDS or provider.
- Ensure SSL certificates are properly configured if deploying to production environments.
