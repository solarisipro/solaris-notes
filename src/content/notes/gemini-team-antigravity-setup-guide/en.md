---
title: "Gemini Team & Antigravity Setup Guide: Zero-MX Domain Setup, Verification Fixes & Billing Guardrails"
summary: "A complete playbook for setting up Gemini Team Standard or Premium without GCP or migrating corporate email: TXT-only domain verification, phone verification troubleshooting, dual admin console configuration, Antigravity sign-in, and billing guardrails."
date: 2026-12-24
lang: en
translationKey: gemini-team-antigravity-setup-guide
category: free-ai
sourceType: original
tags:
  - "Gemini Team"
  - "Antigravity"
  - "Google Workspace"
productCta: solaris-hub
takeaways:
  - "Gemini Team (Standard / Premium) requires no existing Google Workspace subscription or GCP project, scales self-serve up to 200 seats, and does not train AI models on Antigravity data by default."
  - "When registering with an existing custom-domain mailbox, skip Gmail activation and MX changes—add only a single DNS TXT record so corporate email stays online with zero downtime."
  - "Before domain verification and an active subscription exist, Google treats a stalled sign-up as a free personal account, so Workspace Support cannot manually unlock phone challenges."
cover: "/notes/gemini-team-antigravity-setup-guide/cover.jpg"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: yes
benefitHighlight: "Self-Serve 1-200 Seats · Zero-MX Setup & Dual Console Guide"
---

> Short answer: **Gemini Team** is Google's self-serve commercial plan for bringing Antigravity and Gemini to organizations of **1–200 seats**. It requires **no existing Google Workspace subscription and no Google Cloud project**, and you can onboard your custom domain with **zero email downtime** by keeping your existing MX records and adding only one DNS TXT verification record.
>
> Based on live Google Antigravity documentation as of December 2026. Pricing, eligibility, and console menus may evolve—always confirm against the official pages before purchasing.

---

## 1. Choosing the Right Plan: Gemini Team vs. Personal AI Pro vs. Workspace PAYG

Before starting checkout, map your team's needs against the three most common Antigravity billing paths:

| Dimension | Personal Google AI Pro | Gemini Team (Standard / Premium) | Workspace Pay-as-you-go |
| :--- | :--- | :--- | :--- |
| **Best For** | Individual `@gmail.com` accounts | Teams & studios with **1–200 seats** (Standard + Premium combined) | Existing direct card-paying Google Workspace orgs (no seat cap) |
| **Official Pricing (USD)** | **$19.99/month** | **Standard**: **$20/seat/mo** billed annually (**$25/seat/mo** monthly)<br>**Premium**: **$100/seat/mo** billed annually (**$125/seat/mo** monthly) | **$0 seat fee**; consumption billed via organization prepaid credits |
| **Existing Workspace Required?** | No | **No** (works with or without Google Workspace) | Yes (direct online card-billed Business/Enterprise; no trials or Education) |
| **GCP Project Required?** | No | **No** | No |
| **Quota & Billing Model** | Personal 5-hour rolling + weekly limits; optional personal AI credit overages | **Per-seat independent 5-hour and weekly Gemini quotas** shared between Antigravity and Gemini agent (**Team Premium = 5x usage**; **not** pooled across teammates, unlike Gemini Enterprise) | No seat fee; token usage billed against shared organization **prepaid credits** |
| **Included Gemini Models** | Tier-dependent Gemini 4 Neon / Carbon / Hydrogen | Base quota includes **Gemini Neon, Carbon, Helium, Hydrogen**, and **Orchestrator** | Available via prepaid credits at API pricing |
| **Third-Party Models (Claude)** | Included per current paid Pro/Ultra terms | Not in base quota; requires **pay-as-you-go prepaid credits** enabled in Gemini Admin Console (**Claude Sonnet 5.5 (thinking)** & **Claude Opus 5.5 (thinking)**; unavailable during free trials) | Available when enabled and funded via prepaid credits |
| **Data Privacy** | Consumer terms | Antigravity data is **not used to train AI models by default** | Not used to train AI models by default |
| **Personal Gemini API Key (BYOK)** | Supported (personal accounts only) | **Not supported** | **Not supported** |

### Three Hard Boundaries to Know Upfront

1. **Billing eligibility limits**: Gemini Team is **not** currently available for **reseller-managed (resold)** Google Workspace accounts or **net-terms (invoiced)** billing. Those organizations should use **Gemini Enterprise** or connect a **Google Cloud project via the Gemini API** instead.
2. **Supported client boundary**:
   - **Supported**: **Antigravity App**, **Antigravity CLI (`agy`)**, and **IDE extensions** (VS Code, Visual Studio, Eclipse, JetBrains IDEs, Android Studio, Zed, Xcode).
   - **Not supported**: The **standalone Antigravity IDE** supports personal Google Accounts only—not Workspace or Gemini Team accounts.
3. **Never mix consumer and Team billing links**: Do **not** direct Gemini Team or Workspace users to `one.google.com/ai/credits` or the CLI `/credits` purchase command. Team quotas, overage toggles, and prepaid credits live exclusively in the **Gemini Admin Console** (`https://gemini.admin.google.com`).

---

## 2. Pre-Flight Checklist

Gather four items before opening the sign-up link to avoid stalling halfway through onboarding:

1. **Custom domain with a working mailbox**: e.g., `ai@yourcompany.com`, verified to receive external mail.
   - **Important**: Track your **existing mailbox password** and your **new Google admin password** separately—they are completely independent credentials.
2. **DNS console access**: Ability to add a single `TXT` record for your domain.
3. **Physical credit card**: A Visa or Mastercard supporting international online charges for verification and billing.
4. **Clean browser/device & physical phone number**: Standard **desktop Chrome (Incognito)** or the official **Google / Gmail mobile app**, plus a physical carrier phone number that has not been repeatedly used for Google verifications.

---

## 3. Step-by-Step Onboarding (Zero MX Changes)

The guiding rule for existing corporate mail domains is simple: **prove domain ownership to Google without moving your mail flow.**

### Step 1 — Start From the Official Routing Link

Pick the tier that matches your engineering workload:

- **Team Standard** (getting started): [Buy Team Standard](https://workspace.google.com/solutions/routing?uj=agy&uj=entrypoint-xpaxs-agymarketinggtstandard)
- **Team Premium** (**5x** more usage per seat): [Buy Team Premium](https://workspace.google.com/solutions/routing?uj=agy&uj=entrypoint-xpaxs-agymarketinggtpremium)

### Step 2 — Verify Your Existing Work Email & Set a Separate Password

- Register using your existing `@yourcompany.com` email address.
- Read the verification code from your **existing corporate mail provider's inbox** (not Gmail), verify ownership, and create a standalone Google administrator password.

### Step 3 — Confirm Seat Count & Payment Method

- Start with **1 seat** during initial verification if you want to validate the pipeline cleanly—you can add or mix Standard/Premium seats later up to 200 total.
- Complete card verification with a physical Visa or Mastercard.

> **Checkout guardrail (verified December 2026)**: Google adjusts promotional offers without notice—for example, replacing a `$0` free trial with a short-term percentage discount billed **from day one**. Before submitting payment, always verify the **amount due today** and the **billing cycle (annual commitment vs. monthly flexible)**. If you only intended to test a free trial and see an immediate charge, simply close the checkout page without entering card details. Solo developers should also compare cost and included features against personal **Google AI Pro ($19.99/month)** before subscribing.

### Step 4 — DNS Domain Verification (Zero-Downtime Rule)

When prompted to verify your domain:

1. Open your domain DNS console and add **only** the single **`TXT`** ownership verification record provided by Google.
2. **Skip** any optional step that asks to **activate Gmail**, **migrate email**, or **update MX records**. Leave your existing `MX`, `SPF`, `DKIM`, and website `A / CNAME` records untouched.

Once verified, your corporate email continues running without interruption while Google recognizes your domain organization.

---

## 4. Troubleshooting Common Onboarding Blockers

### Blocker 1 — Missing Verification Email or Gmail Login Loop

**Symptom**: Google states a verification code was sent to `ai@yourcompany.com`, so you try signing into Gmail to read it—which sends you right back to the Google verification screen.

**How to fix it**:
- When keeping an existing mailbox, mail still arrives at your **original email provider**, not Gmail. Open your corporate webmail or mail client directly.
- Double-check which mailbox account is currently signed in—browsers often auto-fill a different alias such as `postmaster@` or `support@`.
- Check **Spam** and **Quarantine** folders, or inspect incoming mail logs in your mail admin panel to confirm Google's message was delivered.

### Blocker 2 — `challenge/iap`: "This phone number has been used too many times"

**Symptom**: Multiple phone numbers are rejected during identity verification even if you rarely use them.

**Why it happens**: Non-standard embedded browsers, high-risk shared exit IPs, and prior verification attempts frequently combine to trigger Google's automated risk shield.

**Recommended fixes**:
1. **Verify via an official mobile app first**: Open the **Gmail App** or **Google App** on a smartphone → **Add another account → Google** → sign in with `@yourcompany.com`. Mobile sign-in flows typically face softer automated friction than desktop web views. Once passed, desktop login works normally.
2. **If staying on desktop**: Use a clean **standard Chrome Incognito window** and switch the sign-in page language selector (bottom-left) to **`English (United States)`**.
3. **Phone hygiene**: Use a real carrier SIM number (avoid virtual/VoIP/SMS-receiver services). If you hit an error, pause rather than cycling numbers rapidly—repeated attempts extend cooldown locks.

### Blocker 3 — Why Workspace Support Rejects Tickets for Stalled Sign-Ups

If an account stalls on phone verification **before** completing DNS TXT verification and activating a paid or trial subscription, Google still classifies it as a **free personal Google Account**.

As a result, Google Workspace Support will decline manual unlocking requests because the account does not yet qualify for Workspace human support.

**Fastest way forward**:
- Because your domain has **not** been verified yet, it is **not** locked to that stalled sign-up.
- Instead of spending days chasing tickets on a broken half-registered account, create a fresh mailbox alias (e.g., `team@yourcompany.com`) in your corporate mail console and restart onboarding inside a clean Chrome or mobile app session.

---

## 5. Dual Admin Console Setup & Antigravity Verification

After domain verification succeeds, confirm settings across **both** admin consoles:

### Console 1 — Google Admin Console (`https://admin.google.com`)

1. Navigate to **Apps > Additional Google services > Google Cloud Platform > AI developer tools settings**.
2. Confirm that **AI developer tools** is enabled (it defaults on unless previously restricted by an admin).

### Console 2 — Gemini Admin Console (`https://gemini.admin.google.com`)

1. **Assign seats**: Assign **Team Standard** or **Team Premium** seats to your developers.
2. **Allowed models**:
   - Defaults to **All Gemini models** (Gemini Carbon, Neon, Helium, Hydrogen, and Orchestrator).
   - To enable **Claude Sonnet 5.5 (thinking)** and **Claude Opus 5.5 (thinking)**, turn on **Pay-as-you-go prepaid credits** (unavailable during free trials) and switch to **All models, including third-party models**.
   - Use **Only selected models** if you want to restrict specific models or thinking levels.
3. **Permissions & remote features**:
   - Set the maximum allowed permission preset (**Request Review**, **Auto**, or **Turbo**).
   - **Remote Control** and **Hosted remote agents** default to **off**; turn them on only after reviewing your organization's security requirements (Hosted remote agents also require Google Cloud Platform and Additional Google services enabled in Google Admin console).

### Client Sign-In & Quota Verification

1. Open **Antigravity App**, **Antigravity CLI (`agy`)**, or a supported IDE extension.
2. Sign out of any personal account (`/logout` in CLI), choose **Continue with Google**, sign in with `@yourcompany.com`, and select your Team plan.
3. **Confirm live quota**:
   - **Antigravity App**: Open **Settings > Usage** (labeled `Models & Usage` on older versions) or **Model selector > View Usage**.
   - **Antigravity CLI**: Run `/usage` in an interactive session (or `agy usage` in your shell).
   - **Admin overview**: Track per-user 5-hour/weekly percentage utilization, spillover status, and reset times under **Usage & spend** in the Gemini Admin Console (percentages only—dollar/token breakdowns are not shown per user).

---

## 6. Trial & Prepaid Credit Billing Guardrails

Set up cost protection on **day one**, before anyone forgets the renewal date:

1. **Record billing details immediately**: Go to `https://admin.google.com` → **Billing > Subscriptions**, open the Gemini Team subscription details, and log:
   - Start date
   - **Trial end / first charge date**
   - **Direct cancellation URL**
   - Card nickname or last 4 digits only (never store full card numbers or CVVs in docs)
2. **Create `T-7` / `T-3` / `T-1` reminders**: If you do not plan to renew, cancel before the billing date and archive the confirmation receipt.
3. **Cap Pay-as-you-go prepaid credits**:
   - Set a **Monthly spend limit** on auto-reload under **Usage & spend** in the Gemini Admin Console.
   - Note that prepaid credits expire **1 year** after purchase, are non-refundable (except as specified in Supplemental Paid Credit Terms), and deduct asynchronously (a brief negative balance must be cleared before usage resumes).
   - When pay-as-you-go overages are **off**, hitting the 5-hour or weekly quota simply pauses requests until reset—no surprise overage charges occur.
4. **Scope reminder**: Workspace prepaid credits do **not** cover **Google AI Studio**, which requires its own Google Cloud Billing account.

---

## Related Guides

- Running a personal Google AI Pro/Ultra subscription alongside Gemini App? See [One Subscription, Two Neon Workflows: Antigravity + Gemini App Quota Guide](/notes/en/google-ai-dual-neon-workflow/).
- Comparing free tiers, student offers, and developer API routes? Read [Gemini Pro Free & Low-Cost Access Guide](/notes/en/gemini-pro-free-access-guide/).
