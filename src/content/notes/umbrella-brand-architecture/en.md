---
title: "Unifying Multiple Indie Products Under One Umbrella Domain"
summary: "How Solaris Labs organized separate products, legal pages, and field notes under clean subdomains to build trust and cross-product discovery."
date: 2026-12-05
lang: en
translationKey: umbrella-brand-architecture
category: growth
tags:
  - Branding
  - Architecture
  - Subdomains
cover: "/notes/umbrella-brand-architecture/cover-en.png"
coverRatio: "4/3"
productCta: cultucore
takeaways:
  - "Keep one umbrella hub for brand trust and run each product on its own subdomain"
  - "Payment reviewers expect working legal pages and a verified contact email"
  - "Cross-link tutorials and product hubs so readers flow naturally into tools"
slides:
  - src: "/notes/umbrella-brand-architecture/cover-en.png"
    caption: "Why scattered preview URLs hurt trust and conversions"
  - src: "/notes/umbrella-brand-architecture/slide-2-en.png"
    caption: "Solaris Labs subdomain layout"
  - src: "/notes/umbrella-brand-architecture/slide-3-en.png"
    caption: "Three pre-launch trust checks to run every time"
---

When shipping multiple small tools, it is tempting to leave each project on its default preview URL. While fast for prototypes, scattered URLs make your studio look temporary during payment onboarding or community launches.

## The Umbrella + Subdomain Pattern

For **Solaris Labs**, we standardized on a lightweight three-part layout:

- **Studio Hub (`hub.solaris-sub.xyz`)**: A single static storefront listing live products alongside Privacy, Terms, and Refund policies.
- **Product Subdomains (e.g. `cultucore.solaris-sub.xyz`)**: Independent repositories and deployments so shipping updates to one tool never risks breaking another.
- **Playbook Subdomain (`notes.solaris-sub.xyz`)**: Deep-dive engineering logs and workflows that link directly back to the matching product.

## Two Practical Checks Before Sharing Links

1. **Verify your contact email actually receives mail**: Never publish an unconfigured domain mailbox on legal or refund pages.
2. **Update canonical tags and outbound card links together**: Keep every user-facing link pointing to your real custom subdomains rather than leftover staging URLs.
