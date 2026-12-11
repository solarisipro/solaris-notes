---
title: "GitHub Sponsors Fee Bug: When a $1k Donation Got Trapped"
summary: "A developer discovered that GitHub Sponsors mistakenly swapped project donations and platform fees, routing funds directly into platform coffers. Here is what platforms and devs can learn from this billing disaster."
date: 2026-12-11
lang: en
translationKey: github-sponsors-fee-bug-postmortem
category: postmortem
sourceType: digest
sourceUrl: "https://news.ycombinator.com/item?id=50837118"
sourceLabel: "Community · HN"
tags:
  - "GitHub"
  - "Billing Bug"
  - "Indie Dev"
cover: "/notes/github-sponsors-fee-bug-postmortem/cover-en.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "Never hardcode or mix up split-payment and fee calculation logic"
  - "Automated financial reconciliation is non-negotiable for platforms"
  - "Public transparency and swift remediation are vital when bugs hit funds"
slides:
  - src: "/notes/github-sponsors-fee-bug-postmortem/cover-en.png"
    caption: "GitHub Sponsors Fee Calculation Bug Breakdown"
  - src: "/notes/github-sponsors-fee-bug-postmortem/slide-2-en.png"
    caption: "Core Issue: Swapped Fee and Payout Logic"
  - src: "/notes/github-sponsors-fee-bug-postmortem/slide-3-en.png"
    caption: "Actionable Checklist for Financial Safety"
---

## Quick Diagnostic & Overview Table

| Scenario / 场景 | Root Cause / 核心变化与原因 | Actionable Approach / 可执行方案 | Trade-offs / 注意事项 |
|---|---|---|---|
| Third-Party Donation Payouts | Split-payment logic inverted fees and payouts, routing intended project funds to platform accounts. | Implement strict schema assertions and dual-service validation for all fund-routing code. | Never rely on single-point logic for monetary calculations. |
| Lack of Automated Audits | The bug was flagged by an end user rather than internal finance monitoring or test suites. | Set up anomaly detection alerts for unusual balance shifts or fee-to-payout ratios. | Monitoring thresholds require periodic manual audits. |

## Verified Workflows and Remediation Specs

1. Audit Data Flow Pipelines: Ensure every transaction enforces strict boundary checks on `recipient_amount` vs `platform_fee` fields.
2. Automated Reconciliation Scripts: Run daily automated jobs comparing raw gateway ledgers (e.g., Stripe/PayPal) against internal databases. Trigger P1 alerts for any discrepancy > $0.01.
3. Incident Response Playbook: On discovering erroneous deductions, scope the affected user cohort within 24 hours and prepare automated reversal scripts.

## Verification & Checklist

- Guarantee webhook idempotency across all payment integration endpoints to prevent double-charging or missed credits.
- Mandate dual-person Code Review for all billing code changes alongside isolated sandbox end-to-end simulation.
- Establish an open communication channel and clear refund workflows to preserve community trust.
