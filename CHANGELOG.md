# CacheTray changelog and release notes

Read this first when picking the project up again. It records what shipped,
why, and how to release without losing work.

## Where things live

| Part | Location | How it is deployed |
|---|---|---|
| Chrome extension | repo root (`manifest.json`, `background.js`, `popup.js`, …) | `node scripts/package-extension.cjs` → upload `CacheTray-<version>.zip` in the Chrome Web Store dashboard |
| Phone web app + site | `cachetraywebsite/` → https://cachetray.gitflex.lol | Cloudflare Pages project `cachetray-web`, **not connected to Git**. Deploy by hand (see below) |
| API / billing Worker | `transfer-worker/` → `cachetray-transfer-api.cachetray-vinay.workers.dev` | `cd transfer-worker && npx wrangler deploy` |
| Claude / ChatGPT connector (MCP) | `mcp-worker/` → https://mcp.cachetray.gitflex.lol/mcp | `cd mcp-worker && npm ci && npx wrangler deploy`. Shares the D1 database; OAuth state in KV `OAUTH_KV` |
| Payments | Dodo Payments (live mode) | Secrets `DODO_API_KEY`, `DODO_WEBHOOK_SECRET`, R2 keys are set on the Worker |

Extension ID in the Store: `pgohpbolcaaoenhaapkikmheckannlpn`.

## Release checklist

1. **Version must be higher than the Store's.** Check the published version first; the Store rejects equal or lower versions.
2. **Never build from an out-of-date repo.** 1.8.2 was published from code that was never pushed, so 1.8.3 briefly lost its clipboard fix. If unsure, download the published package and diff it:
   `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=159.0&acceptformat=crx2,crx3&x=id%3Dpgohpbolcaaoenhaapkikmheckannlpn%26uc`
   then `unzip -o <file>.crx -d store-copy` and compare with the repo.
3. Run every test: `for f in tests/*.test.js; do node --test "$f"; done` and `cd transfer-worker && npm ci && for f in test/*.test.js; do node --test "$f"; done`.
4. Build: `node scripts/package-extension.cjs` (includes a credential scan).
5. **Test with only one CacheTray installed.** Two copies (Store + unpacked, or a sideloaded .crx) each keep separate storage and both show "Text saved" toasts; it looks like clips are missing.
6. Commit and push to GitHub `main`.

Website deploy (only when `cachetraywebsite/` changed):

```
DIR=$(node scripts/prepare-pages.cjs | python3 -c "import json,sys;print(json.load(sys.stdin)['directory'])")
cd transfer-worker && npx wrangler pages deploy "$DIR" --project-name cachetray-web --branch main
```

Cloudflare Pages redirects `/x.html` → `/x` (308). The phone app's service worker must cache the final URL (`/received`), never the `.html` one.

## Handoff notes for the next agent (2026-12-22)

**State:** 1.9.0 is built (`CacheTray-1.9.0.zip`, repo root) and was tested unpacked by the owner (connect, screenshot, search, save-back all worked with Claude). Upload to the Web Store is the owner's step. Everything is on `main`; the connector Worker, transfer Worker and website are already deployed.

**UI changes in 1.9.0 (beyond the connector):**
- Header: Pro users see a small `PRO` tag (opens the plan window) and an AI button (green dot while Claude/ChatGPT is connected, pulsing dot until first opened). Free users keep "Go Pro". Code: `billing-ui.js` `render()`, styles at the end of `popup.css`.
- Pro window: for Pro users the pitch and price are hidden and the Claude & ChatGPT section moves to the top. After "Get connect code" it polls `/api/status` every 3 s and hides the single-use code once connected.
- "What's new" and the 4th onboarding step explain phone (free) and Claude & ChatGPT (Pro) with how-to text.
- Restore Pro: input accepts pasted keys with spaces/newlines; entering the install's own new key explains it cannot restore a payment.
- Approval page (`mcp-worker/src/index.js`): says codes are single use; accepts pasted codes with spaces; serves the CacheTray icon (`/favicon.ico`, `/icon.png`, `serverInfo.icons`); `X-Robots-Tag: noindex`.

**Testing gotchas (important):**
- **Pro is per install, not per key.** Removing and re-loading the unpacked extension creates a new install (new sender ID) that starts Free. Use the Reload button on `chrome://extensions` instead.
- Recovery keys shown in a fresh install were never used to pay, so Restore correctly says "No payment was made with this key". To test Pro without paying, mark the install in D1: `scripts/dev-pro.sh` (newest install) or
  `npx wrangler d1 execute cachetray-transfers --remote --command "UPDATE devices SET plan='pro' WHERE id='<id>'"`. `isPro()` falls back to `devices.plan` only when the install has no subscription rows.
- On 2026-12-21/22 about 7 test installs were hand-marked Pro. To revert: `UPDATE devices SET plan='free' WHERE platform='chrome-extension' AND plan='pro' AND id NOT IN (SELECT sender_id FROM billing_subscriptions)`.
- macOS screenshots (Cmd+Shift+4) save a file, not clipboard; CacheTray only sees the clipboard. Fix: Cmd+Shift+5 → Options → Save to Clipboard. A "capture tab" shortcut was suggested but not built.

**Website (SEO/GEO), deployed 2026-12-22:**
- New guides: `blog/let-claude-chatgpt-see-your-clips`, `blog/get-clipboard-on-phone`; homepage section `#claude-chatgpt` with FAQ + FAQPage/Offer JSON-LD; `llms.txt` (privacy/security first); sitemap; links use final URLs without `.html` (Pages 308-redirects `.html`; `received.html` is deliberately left as is).
- Owner submitted `sitemap.xml` in Google Search Console (first status was "Couldn't fetch", which was a startup delay; the file serves 200 with valid XML).
- **Cloudflare "Bot Preference Sync" (AI Crawl Control → Preferences) was turned OFF** for the `gitflex.lol` zone. It had been injecting a managed block into every hostname's `robots.txt` that disallowed GPTBot, ClaudeBot, Google-Extended, etc. Turning it back on re-adds the block. The "Block Crawler" switches for `Claude-User` and `ChatGPT-User` on the AI Crawl Control → Security page were left ON; the connector still worked with them on, but they may limit on-demand page reads by those assistants.

**Cleanup (2026-12-22):** test Pro marks reset to Free, all `ai_clips`, connect codes and the Claude grant/token deleted; payment records kept. R2 lifecycle rule `CacheTrayAiClipsExpiry` added: objects under `ai/` expire after 8 days (catches any image left by a failed delete; the Worker still deletes images with their clip).

**Chrome Web Store reminder:** Privacy practices should declare "Website content" collected (opt-in clip sync for the connector), and the description can mention the Claude & ChatGPT connector.

## 1.9.0 (2026-12-21)

**Use in Claude & ChatGPT (Pro, opt-in).** Pro window → "Use in Claude & ChatGPT": turn on sync, get a connect code, add `https://mcp.cachetray.gitflex.lol/mcp` as a custom connector (Claude: Settings → Connectors; ChatGPT: Plugins → Add custom MCP server), and type the code on the approval page.

- `mcp-worker/`: OAuth 2.1 (PKCE S256, dynamic client registration, client ID metadata documents, RFC 9207 `iss`) via `@cloudflare/workers-oauth-provider` 1.5; a stateless JSON-RPC MCP endpoint with tools `list_recent_clips`, `search_clips`, `get_clip`, `get_image`, `save_to_cachetray` (all with explicit annotations). Pro is checked on every call.
- D1 migration `0007_ai_connectors.sql`: `ai_clips` (7-day expiry, 500 newest per install), `ai_connect_codes` (10-minute single-use, hashed), `ai_connect_attempts` (10 wrong codes per IP per hour). Hourly cron deletes expired rows.
- Extension `ai-connect.js`: syncs the last 7 days of clips; the sensitive filter runs again before upload; local deletes delete the cloud copy; clips the AI saves are pulled into the inbox. Turning sync off, or Disconnect, revokes all grants and deletes the cloud copy.
- Privacy policy updated (deployed).
- Fixed: the "I saved this key" checkbox showed for Pro users (CSS overrode `hidden`).

**R2 was re-enabled on 2026-12-21** (the subscription had been removed from the Cloudflare account, which broke image storage with API error 10042). The connector now has the `OBJECTS` binding and syncs images; the code still degrades gracefully (503, retried later) if R2 is ever off again.

**Server notes (2026-12-21):**
- `cachetray-transfer-api` redeployed: the hourly device cleanup no longer deletes installs with `plan = 'pro'` or with connector clips. Before, an install marked Pro by hand (no billing rows, no phone) was deleted after a day, which broke its AI connection.
- Billing check: the only "active" subscription row is a **test-mode** one from 6 Oct; the single live-mode subscription failed payment the same day. The last webhook arrived on 6 Oct. No live renewals have been missed because no live subscription has ever been active.
- Expired phone-transfer rows (filename, type, size) stay in D1; R2 lifecycle rule `CacheTrayTransferExpiry` deletes the files after 1 day.

## 1.8.3 (2026-12-20)

Built from the published 1.8.2 plus the fixes below. Worker and Dodo setup unchanged.

**Reliability**
- Go Pro button no longer sticks on "Checking…": 4 s fallback, timeout, one retry; a cached Pro plan is never downgraded (`billing-ui.js`).
- Inbox paints instantly from `chrome.storage.local`; the background answer is merged afterwards, so a sleeping or busy service worker can't leave it blank (`popup.js`, `background.js`).
- Restored 1.8.2's clipboard-watcher fix that was missing from the repo: `offscreen.js` must not use `chrome.storage` (unavailable in offscreen documents). Without it, copied images and address-bar links were never captured. Regression test in `tests/capture-security.test.js`.

**Pro window**
- Plain wording: saving in Chrome is free; Pro is only for sending to the phone. Comparison rows use matching units.
- Recovery key always visible as "Step 1" with an explanation; checkout stays locked until "I saved this key" is ticked (remembered per key by a 12-char fingerprint).
- Opens instantly from local storage instead of blank; loading states for first-time users.

**Privacy**
- New `sensitive.js`: passwords, API keys, private keys, card numbers and labelled credentials are not auto-saved. Copies from password / one-time-code / card fields are refused. The Pro recovery key is never saved to history. Only a count is stored, never the text; the popup shows a notice. Explicit saves (shortcut, links, images, typed clips) are not filtered. Right-click "Save selection" is filtered.
- Known limits: random-looking IDs (e.g. YouTube video IDs) can be blocked; plain-word passwords may be missed.

**Website** (deployed 2026-12-20)
- `sw.js` caches `/received` (cache v17) so the installed phone app opens offline; `manifest.webmanifest` `start_url` is `/received`; the scanner accepts both link forms.

**Payment flow (for reference)**: Dodo checkout → user returns to `/billing-return` (static page, same for every outcome) → Dodo webhook → Worker verifies the signature, re-fetches the subscription and marks the install Pro in D1 → the extension picks it up when the popup opens or within 5 minutes (phone sync alarm).
