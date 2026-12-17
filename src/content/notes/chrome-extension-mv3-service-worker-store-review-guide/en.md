---
title: "Chrome Extension Manifest V3: Service Worker Lifecycle, Minimal Permissions & Web Store Review Guide"
summary: "Master Manifest V3 without fragile workarounds: handle 30-second Service Worker suspension with chrome.alarms, chrome.storage.session, and Offscreen Documents, minimize manifest.json permissions, and avoid the top Chrome Web Store rejection triggers."
date: 2026-12-17
lang: en
translationKey: chrome-extension-mv3-service-worker-store-review-guide
category: oss-deals
sourceType: original
tags:
  - "Chrome Extension"
  - "Manifest V3"
  - "Service Worker"
  - "Indie Dev"
productCta: mv3-kit
takeaways:
  - "MV3 suspends idle Service Workers after ~30 seconds, wiping in-memory variables; persist state in chrome.storage.session/local and replace setInterval with chrome.alarms registered synchronously at the top level."
  - "Using activeTab plus optional_host_permissions instead of broad <all_urls> access shrinks your security surface and often turns multi-day manual Web Store reviews into fast automated approvals."
  - "The most common Chrome Web Store rejections stem from broad unused permissions, remote hosted scripts (including CDN analytics), async onMessage listeners forgetting return true, and mismatched Privacy Practices declarations."
cover: "/notes/chrome-extension-mv3-service-worker-store-review-guide/cover.png"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "MV3 Playbook · Runnable Worker, Offscreen & Review Checklist"
---

Shipping a Chrome extension from local prototype to a live Chrome Web Store listing usually stalls on two **Manifest V3 (MV3)** hurdles:

1. **Runtime reliability**: Features that work fine during local testing silently stop working 30 seconds after the user switches tabs because Chrome terminates idle MV3 Service Workers.
2. **Store review rejections**: Clean, legitimate extensions get stuck in manual review—or rejected for broad host permissions or Single Purpose mismatches—delaying launches by days or weeks.

This engineering guide covers the exact patterns needed to ship durable MV3 extensions cleanly: event-driven Service Worker lifecycles, minimal permission manifests, resilient messaging, and a pre-submission Web Store checklist.

---

## 1. MV3 Lifecycle & Persistence Pattern Comparison

Never fight Chrome's power management with hacky keep-alive loops. Design around event-driven primitives instead:

| Use Case | Legacy MV2 Pattern (Breaks) | Recommended MV3 Pattern | Key Limits & Notes |
| :--- | :--- | :--- | :--- |
| **Periodic polling / sync** | `setInterval()` | **`chrome.alarms`** | 30-second minimum period in production (Chrome 120+) |
| **Ephemeral session state** | Top-level `let cache = {}` | **`chrome.storage.session`** | 10 MB quota; survives SW suspension, cleared on browser exit |
| **Persistent settings** | `localStorage` (unavailable in SW) | **`chrome.storage.local` / `sync`** | `local` 10 MB; `sync` 8 KB/item, 100 KB total |
| **DOM / Clipboard / Audio** | Background `document` access | **`chrome.offscreen`** | Max 1 offscreen document at a time; close when finished |
| **Realtime push** | Persistent WebSocket | **WebSocket + `chrome.alarms` recovery** | Active WS traffic extends SW lifetime (Chrome 116+) |

---

## 2. Production-Ready MV3 Code Templates

### 1. Minimal-Permission `manifest.json`

Avoid declaring `<all_urls>` or `tabs` unless strictly required. Prefer `activeTab` for user-invoked actions and move API or domain access into `optional_host_permissions`:

```json
{
  "manifest_version": 3,
  "name": "Page Focus Clipper",
  "version": "1.2.0",
  "description": "Extract clean markdown notes from the active tab on demand.",
  "permissions": [
    "activeTab",
    "storage",
    "alarms",
    "offscreen"
  ],
  "optional_host_permissions": [
    "https://api.solaris-sub.xyz/*"
  ],
  "action": {
    "default_popup": "popup.html"
  },
  "background": {
    "service_worker": "background.js",
    "type": "module"
  }
}
```

### 2. Top-Level Event Registration, `chrome.alarms`, and `storage.session` (`background.js`)

**Golden rule**: Register every `chrome.*.addListener()` synchronously at the module top level. Wrapping listeners inside an `async init()` causes missed events whenever Chrome wakes a suspended Service Worker.

```javascript
const SYNC_ALARM = 'solaris-license-sync';

// 1. Register periodic alarm once on install/update
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.alarms.get(SYNC_ALARM);
  if (!existing) {
    chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 30 });
  }
});

// 2. Top-level alarm listener
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== SYNC_ALARM) return;
  const { authToken } = await chrome.storage.local.get('authToken');
  if (!authToken) return;
  await chrome.storage.session.set({ lastSyncAt: Date.now() });
});

// 3. Safe async message handler: return true synchronously to keep the channel open
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'GET_SESSION_STATUS') {
    (async () => {
      try {
        const data = await chrome.storage.session.get(['lastSyncAt', 'activeJob']);
        sendResponse({ ok: true, data });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'storage_error' });
      }
    })();
    return true;
  }
  return false;
});
```

### 3. Safe Offscreen Document Singleton Wrapper

Because Service Workers lack `window` and `document`, use an Offscreen Document for clipboard writes or HTML parsing—and guard creation with a shared promise so concurrent calls never throw:

```javascript
let creatingOffscreen = null;

async function ensureOffscreenDocument(path = 'offscreen.html') {
  const offscreenUrl = chrome.runtime.getURL(path);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl],
  });
  if (contexts.length > 0) return;

  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: path,
      reasons: ['CLIPBOARD'],
      justification: 'Write formatted markdown output to the user clipboard on click.',
    });
  }
  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}
```

### 4. Timeout-Guarded Messaging Helper (Popup / Content Script)

```javascript
export function sendMessageWithTimeout(payload, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Background response timeout')), timeoutMs);
    chrome.runtime.sendMessage(payload, (response) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}
```

---

## 3. Five Frequent Chrome Web Store Rejection & Runtime Pitfalls

### 1. Broad Host Permissions triggering manual review delays
- **Symptom**: Declaring `"host_permissions": ["<all_urls>"]` triggers a 4–7 day manual review or rejection requesting narrower scope.
- **Fix**: Switch to `"activeTab"` + `"scripting"`, or request specific domains at runtime via `optional_host_permissions` and `chrome.permissions.request()`.

### 2. Violating the Remote Hosted Code ban
- **Symptom**: Immediate rejection citing MV3 remote code policy.
- **Cause**: Loading external `<script src="https://...">` tags (such as CDN analytics `gtag.js`), remote font scripts, or calling `eval()` / `new Function()`.
- **Fix**: Bundle 100% of executable JavaScript locally using Vite or esbuild; remote endpoints should exchange only JSON data.

### 3. Using `async` directly on `chrome.runtime.onMessage.addListener`
- **Symptom**: Callers always receive `undefined` with no obvious stack trace.
- **Cause**: An `async` listener returns a `Promise` instead of boolean `true`, so Chrome closes the message port before `sendResponse` fires.
- **Fix**: Keep the listener function synchronous, run an inner async IIFE, and `return true` synchronously.

### 4. Single Purpose & Privacy Practices mismatch
- **Symptom**: Rejection citing unnecessary permissions or unclear Single Purpose justification.
- **Fix**: Audit every entry in `manifest.json` against the Developer Dashboard's Privacy Practices tab. Delete unused permissions and map each remaining one to a concrete user action.

### 5. `Extension context invalidated` after extension updates
- **Symptom**: Already-open tabs throw uncaught errors when users click an injected UI button right after an extension update.
- **Fix**: Guard `chrome.runtime.sendMessage` calls by checking `chrome.runtime?.id` and catch `Extension context invalidated` with a subtle prompt to reload the tab.

---

## 4. Five-Minute Pre-Submission Checklist

1. Inspect the unpacked release ZIP: confirm **zero `.map` files, zero external `<script>` tags, and zero unused permissions**.
2. Open `chrome://extensions` -> click **Inspect** next to your Service Worker -> click **Stop** to simulate 30-second suspension, then re-trigger your extension action and verify full recovery from `chrome.storage.session`.
3. Link a public **Privacy Policy URL** (e.g., `/privacy/` on your primary domain) and ensure every data-handling checkbox in the Web Store dashboard matches your published policy verbatim.


---

## 5. On-Demand Permission Requests & `chrome.scripting` Injection

Many developers reach for `<all_urls>` only because they declare static `content_scripts` in `manifest.json`. When an action is user-initiated, pair `activeTab` with `chrome.scripting.executeScript` to inject code only into the active tab at click time, and request cloud API host permissions dynamically inside a user gesture:

```javascript
// popup.js — Request API host permission only when the user enables cloud sync
export async function enableCloudSync(originPattern = 'https://api.solaris-sub.xyz/*') {
  const alreadyGranted = await chrome.permissions.contains({ origins: [originPattern] });
  if (alreadyGranted) return true;

  // Must be invoked directly inside a user gesture (click) handler
  const granted = await chrome.permissions.request({ origins: [originPattern] });
  return Boolean(granted);
}

// background.js — Extract active-tab content on demand using activeTab
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !tab.url?.startsWith('http')) return;
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => ({
      title: document.title,
      selection: window.getSelection()?.toString() || '',
      excerpt: document.body.innerText.slice(0, 2000),
    }),
  });
  await chrome.storage.session.set({ lastClip: { ...result, url: tab.url, ts: Date.now() } });
});
```

Shipping with zero background content scripts and requesting host access only on explicit user intent gives users clear trust boundaries and keeps Chrome Web Store automated risk scoring low—cutting both initial launch and update review times dramatically.
