# WTJSE — Project Documentation

**Version:** 0.3.0  
**Phase:** 3 — Open Tabs, Cross-Tab Context and JARVIS-Orchestrated Research  
**Status:** Phase 3 implemented and verified with automated tests and headless Chrome and Microsoft Edge. JARVIS and Saarthi Studio were not modified.

## 1. Purpose

WTJSE (**W**eb **T**o **J**ARVIS **S**aarthi **E**xtension) is an independent browser extension for Google Chrome and Microsoft Edge. It is the browser intelligence layer of the existing local ecosystem:

1. **JARVIS** — local AI assistant, intelligence, memory and orchestration.
2. **Saarthi Studio** — independent software development and project execution environment.
3. **WTJSE** — browser extension, browser UI, explicit browser context and browser-to-JARVIS communication.

The three products stay separate. Their repositories, application logic, databases, execution engines and responsibilities must not be merged.

## 2. Approved architecture and boundaries

### WTJSE owns in Phase 3

- Browser extension functionality for Chrome and Edge.
- Popup and side-panel interfaces.
- Explicit, user-triggered Open Tabs metadata listing and tab selection.
- Explicit, user-triggered active-page and selected-tab capture, privacy filtering and preview.
- Browser-to-JARVIS loopback bridge transport and session-only token handling.
- Opt-in local conversation history inside the extension.
- User interaction inside the browser.

### JARVIS owns

- AI reasoning and natural language understanding.
- User conversations and memory.
- Browser information analysis and research orchestration.
- Communication with Saarthi Studio.
- The future JARVIS-side bridge endpoint implementing `docs/JARVIS_BRIDGE_CONTRACT.md`.

### Saarthi Studio owns

- Project and workspace management.
- Software development and development task execution.
- Build and test processes.
- Development result reporting.

WTJSE never independently executes software development tasks. All future Saarthi operations must be orchestrated by JARVIS through the existing authenticated JARVIS–Saarthi integration. WTJSE does not store Saarthi credentials or call Saarthi directly, and it never calls an LLM provider directly.

### Phase 3 implementation boundary

Phase 3 keeps the Phase 2 **proposed** JARVIS bridge contract v1, auth boundary, conversation UI, explicit Current Page capture and opt-in local history. It adds the explicit Open Tabs metadata view, user-selected cross-tab capture (maximum three tabs), privacy filtering before any request, a JARVIS research endpoint and the Research workspace.

Phase 3 does **not** implement automatic monitoring, automatic tab refreshes, automatic page capture, automatic sending, browser research performed by WTJSE itself, LLM provider calls, Saarthi integration, project creation, memory synchronization or the Phase 4 Send to Saarthi workflow.

Research at JARVIS commit `11e6bf8` found no browser-facing local HTTP API in JARVIS (JARVIS is a Qt desktop application with provider clients and an HTTPS Saarthi client). JARVIS was intentionally left unchanged. WTJSE implements the client side of the proposed contract against a documented mock bridge; a matching JARVIS-side bridge must be added to JARVIS separately. See `docs/JARVIS_BRIDGE_CONTRACT.md`.

## 3. Browser compatibility

- **Google Chrome:** Manifest V3, minimum Chrome 116 (required for the `sidePanel` API).
- **Microsoft Edge:** Chromium-based Edge with equivalent Manifest V3 and `sidePanel` support (version 116+).
- **Single codebase:** one manifest, one set of TypeScript/HTML/CSS sources and one build output for both browsers. Browser-specific handling accepts `chrome-extension://` and `edge-extension://` sender URLs.
- The extension does not support Firefox or Manifest V2.

## 4. Technology stack

| Area | Choice |
|---|---|
| Language | TypeScript 7.1.2, strict mode, `noEmit` |
| Manifest | Chrome Manifest V3 |
| UI | HTML, CSS and DOM APIs; no framework |
| Runtime dependencies | None |
| Build | Bun 1.4.2 (`Bun.build`) with `scripts/build.mjs` |
| Tests | Bun test runner; tests use `node:test` and `node:assert/strict` |
| Dev dependencies | `typescript`, `@types/chrome`, `@types/node` |
| State | `chrome.storage.local` for lifecycle, settings and opt-in history; `chrome.storage.session` for side-panel page requests, attached page context and the JARVIS bridge token |
| Network | `fetch` only in the background JARVIS bridge client, only to a user-configured loopback origin |
| IndexedDB | Not used |
| Icons | PNG files in `assets/icons/` |

### Build pipeline (`scripts/build.mjs`)

1. Remove and recreate `dist/`.
2. Bundle four TypeScript entries with `Bun.build`, target `browser`:
   - `src/background/service-worker.ts` → `dist/background/service-worker.js` (ES module)
   - `src/content/content-script.ts` → `dist/content/content-script.js` (IIFE, injected on demand only)
   - `src/popup/popup.ts` → `dist/popup/popup.js` (ES module)
   - `src/sidepanel/sidepanel.ts` → `dist/sidepanel/sidepanel.js` (ES module)
3. Copy `manifest.json`, icons and static HTML/CSS into `dist/`.
4. Minify and omit source maps for production; development build keeps linked source maps.
5. Parse the copied manifest and fail if any referenced file is missing or any required output is absent.

The root `manifest.json` is the source manifest. The loadable extension is always `dist/`.

## 5. Directory structure

```
WT/
├── manifest.json
├── package.json
├── bun.lock
├── tsconfig.json
├── README.md
├── PROJECT_DOCUMENTATION.md
├── docs/
│   └── JARVIS_BRIDGE_CONTRACT.md
├── LICENSE
├── .gitignore
├── assets/icons/icon16.png, icon32.png, icon48.png, icon128.png
├── src/
│   ├── background/
│   │   ├── background-controller.ts   # routes validated Phase 1–3 messages
│   │   ├── conversations.ts           # bounded local history store
│   │   ├── jarvis-service.ts          # bridge auth, health, chat, research, error mapping
│   │   ├── lifecycle.ts               # lifecycle + trusted message entry
│   │   ├── open-tabs.ts               # explicit filtered Open Tabs metadata query
│   │   ├── page-context.ts            # explicit active/selected-tab extraction
│   │   └── service-worker.ts
│   ├── communication/
│   │   ├── jarvis-contract.ts         # bridge URL/token/message/research/response validation
│   │   ├── messages.ts                # internal request/response contracts
│   │   └── page-snapshot.ts           # content-script snapshot contract
│   ├── content/content-script.ts      # on-demand extractor, not declared in manifest
│   ├── context/
│   │   ├── context-record.ts          # filtered record guard
│   │   └── limits.ts                  # shared size limits
│   ├── popup/
│   │   ├── popup.html, popup.css
│   │   ├── popup-controller.ts
│   │   └── popup.ts
│   ├── sidepanel/
│   │   ├── sidepanel.html, sidepanel.css
│   │   ├── sidepanel-controller.ts
│   │   ├── jarvis-chat-controller.ts
│   │   ├── history-controller.ts
│   │   ├── open-tabs-controller.ts    # Open Tabs metadata list and selection
│   │   ├── research-controller.ts     # selected-tab read, preview and research request UI
│   │   ├── sidepanel-api.ts
│   │   └── sidepanel.ts
│   ├── security/
│   │   ├── permissions.ts
│   │   └── privacy-filter.ts
│   └── shared/
│       ├── dom.ts
│       ├── extension-client.ts
│       ├── settings.ts
│       ├── types.ts
│       ├── ui-model.ts
│       ├── theme.css
│       └── components.css
├── scripts/
│   ├── build.mjs
│   ├── mock-jarvis-bridge.mjs         # local test double for health, chat and research
│   └── verify-browser.mjs             # optional live headless Chrome/Edge check
├── tests/
│   ├── helpers/fake-dom.ts, fakes.ts
│   ├── background.test.ts
│   ├── build.test.ts
│   ├── communication.test.ts
│   ├── conversations.test.ts
│   ├── jarvis.test.ts
│   ├── lifecycle.test.ts
│   ├── manifest.test.ts
│   ├── open-tabs.test.ts
│   ├── page-context.test.ts
│   ├── security.test.ts
│   ├── types.test.ts
│   └── ui.test.ts
└── dist/                              # generated; gitignored
```

## 6. Extension manifest

Key manifest fields:

- `manifest_version: 3`
- `name: "WTJSE"`, `short_name: "WTJSE"`, `version: "0.3.0"`
- `minimum_chrome_version: "116"`
- `incognito: "not_allowed"`
- `background: { service_worker: "background/service-worker.js", type: "module" }`
- `action.default_popup: "popup/popup.html"`
- `side_panel.default_path: "sidepanel/sidepanel.html"`
- `permissions: ["tabs", "storage", "sidePanel", "scripting", "activeTab"]`
- `optional_host_permissions: ["http://127.0.0.1/*", "http://localhost/*", "http://*/*", "https://*/*"]`
- `content_security_policy.extension_pages: "script-src 'self'; object-src 'self'"`
- No `host_permissions`, `content_scripts`, `web_accessible_resources`, `externally_connectable` or `options_page`.

## 7. Extension lifecycle and background controller

Implementation: `src/background/lifecycle.ts`, `src/background/background-controller.ts` and `src/background/service-worker.ts`.

- **Worker start:** every service worker start increments `workerStarts`, updates `workerStartedAt`, and appends a `worker_started` event. This detects a suspended and restarted worker.
- **`chrome.runtime.onInstalled`:** records install/update reason, version, install/update timestamps, appends an event, and writes default settings only if no valid settings object exists.
- **`chrome.runtime.onStartup`:** records browser startup time and event, and ensures default settings exist.
- **Uncaught errors / unhandled rejections:** recorded by `recordError`, with control characters removed, common secret patterns redacted (`Bearer`, token/password/secret/api key values), length capped at 200 characters and stored in `lastError`.
- **Logging:** lifecycle and bridge messages use the `[WTJSE]` prefix. Logs contain event names, versions and safe error text only. Bridge tokens, message bodies, page text and research topics are never logged.
- **Storage:** lifecycle state lives in `chrome.storage.local` under `wtjse.lifecycle.v1`; no lifecycle data depends on permanent in-memory state when the worker is suspended. Other local keys are `wtjse.settings.v1` and (when opted in) `wtjse.conversations.v1`. Session keys are `wtjse.jarvis.token.v1`, `wtjse.jarvis.status.v1`, `wtjse.pendingSidePanelPage.v1` and `wtjse.pendingPageContext.v1`.
- **Bounded history:** `recentEvents` keeps at most 20 events.
- **Phase 3 routing:** `createBackgroundController` routes validated messages for JARVIS status/connection/chat/research, Open Tabs listing, explicit active/selected-tab extraction, local conversations and settings. All requests pass trusted-sender and strict schema checks first. Unknown message fields, including an attempted token in `UPDATE_SETTINGS`, are rejected with `INVALID_MESSAGE`.

## 8. Interfaces

### Popup (`src/popup/`)

A compact 380px dark interface:

- WTJSE brand, version pill and Phase 3 badge.
- Status list:
  - Extension background lifecycle: `Starting…`, `Ready` or `Background unavailable`, with detail.
  - JARVIS connection: real status from the background (`Not connected` before first check, `Not configured`, `Connected`, `Permission needed`, `Authentication failed`, `Bridge not available`, `Model unavailable`, `Invalid response`, `Status unavailable` as applicable).
  - Browser monitoring: `Off` (continuous monitoring is not enabled; tabs and pages are read only on explicit clicks).
  - Current page: `Not read` until a filtered page is attached to Ask JARVIS.
- Quick actions: **Ask JARVIS**, **Read current page** and **Research topic** open the side panel on the matching page. Research opens the Research workspace and does not query tabs or send anything by itself.
- **Open side panel** writes pending page `home` to `chrome.storage.session` and calls `chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT })` in the click turn.
- **Settings** writes pending page `settings` and opens the side panel with the same current-window call.
- Error region for background/side-panel failures.

### Side panel (`src/sidepanel/`)

- Header: WTJSE brand, Phase 3 badge and **Refresh status**.
- Responsive left navigation (horizontal scrollable bar at ≤640px) with eight pages: Home, Ask JARVIS, Current Page, Open Tabs, Research, Send to Saarthi, History, Settings.
- **Home:** extension, JARVIS, monitoring and current-page status cards plus the Phase 3 boundary notice.
- **Ask JARVIS:** bridge status/check, chat conversation log, new conversation, optional attached-context panel, message textarea (4000-character limit), Send button and history hint. No message is sent without clicking Send.
- **Current Page:** **Read current page** button, website access status, filtered preview card (title, sanitized URL, character counts, omitted fields, bounded preview text, selection note) and **Use in Ask JARVIS** button. Preview does not attach or send automatically.
- **Open Tabs (Phase 3):** **Refresh tabs** button, status/error regions, explicit tab list and selection controls.
  - Clicking **Refresh tabs** calls `LIST_OPEN_TABS`; nothing is queried automatically on navigation or startup.
  - Each row shows a checkbox, title, sanitized URL and Active/Pinned badges. Tabs are limited to 50 HTTP/HTTPS non-incognito tabs. Selecting a tab reads metadata only.
  - At most three tabs can be selected. Selecting a fourth is rejected with a message and the checkbox is cleared.
  - **Use selected in Research** carries only the selected tabs to the Research page and switches to it. Nothing is sent from Open Tabs.
- **Research (Phase 3):** JARVIS connection status row, tab source selection, filtered preview and topic form.
  - **1. Select source tabs:** **Load open tabs** (explicit `LIST_OPEN_TABS`), up to three checkboxes, selection count, JARVIS connection status and status/error regions. Tabs may also arrive pre-selected from Open Tabs.
  - **Read selected tabs:** checks optional website access, requests it after the user click when needed, calls `EXTRACT_TAB_PAGES` with the selected tab ids (1–3), and shows per-source previews (title, sanitized URL, page/selection character counts, filtered bounded text). A failed or denied read leaves no captured sources. Changing selection clears captured sources and requires a new explicit read.
  - **2. Review filtered sources:** preview card with filtered text, held in side-panel memory only; **Clear sources** discards it. Nothing is saved in local or session storage.
  - **3. Ask JARVIS to research:** research topic textarea (2000-character limit) and **Start research** button. Empty/invalid topics or missing captured sources are rejected before sending. A successful request clears captured sources and the topic field, displays the JARVIS reply as plain text in a result card, and reports whether local history saved the exchange.
- **Send to Saarthi:** Phase 4 placeholder. It has no inputs or actions and states that WTJSE never executes development tasks; JARVIS orchestrates the authenticated handoff.
- **History:** saved conversation list with Open/Delete per item, Refresh and Clear all; disabled note when local history is off. Research exchanges saved while history is on appear as `Research: <topic>` with the JARVIS reply.
- **Settings:** version/lifecycle/incognito; JARVIS bridge address and session token form with Save connection, Check connection and Clear token; local JARVIS access controls; website access controls; opt-in history checkbox; permission list and privacy/security statement.
- Status footer shows extension, JARVIS and monitoring state.

### Shared UI behavior

- Both interfaces use the shared dark theme (`src/shared/theme.css`) and component styles (`src/shared/components.css`); chat, preview, history, tab/research and input styles are included.
- Text is updated with `textContent`; `src/shared/dom.ts` exposes DOM helpers. No `innerHTML`, inline scripts, inline handlers or inline styles are used.
- Pending side-panel page requests travel through `chrome.storage.session` key `wtjse.pendingSidePanelPage.v1`. Attached context travels through `wtjse.pendingPageContext.v1`; attached context is cleared only by Remove context, starting a new conversation, opening another conversation, clearing the preview or a successful Send.
- Open Tabs and Research share selected tab state only inside side-panel memory when moving between pages; no source metadata or captured text is persisted.
- Both interfaces handle background failures with an unavailable status and keep navigation available.

## 9. Shared types, messages and the JARVIS bridge contract

### JARVIS bridge contract v1 (`src/communication/jarvis-contract.ts`, `docs/JARVIS_BRIDGE_CONTRACT.md`)

- Loopback HTTP only: `http://127.0.0.1:<port>` or `http://localhost:<port>`, explicit port, origin only (no path/query/fragment/credentials). Default placeholder `http://127.0.0.1:8765` is never used until the user saves it.
- Bearer token: printable ASCII without spaces, 1–4096 characters. Stored only in `chrome.storage.session` key `wtjse.jarvis.token.v1`. Never stored locally, returned to UI code, exposed to page scripts or written to logs.
- Endpoints:
  - `GET /api/wt/v1/health` → exact `{ protocolVersion: 1, service: \"jarvis\", status: \"ok\", model: string | null }`.
  - `POST /api/wt/v1/chat` with exact `{ protocolVersion, conversationId, message, context, client }` → exact `{ protocolVersion, conversationId, reply, createdAt }`.
  - `POST /api/wt/v1/research` (Phase 3) with exact `{ protocolVersion, conversationId, topic, sources, client }` where `sources` has 1–3 filtered source contexts → the same response shape as chat.
- `context` is `null` or a filtered page context with `pageTitle`, sanitized `url`, `selectionText` (≤2000 chars) and `pageText` (≤8000 chars). Each research source uses the same shape.
- Research topics are trimmed/sanitized and limited to 2000 characters. Sources are limited to 3. Conversation ids match `^[A-Za-z0-9_-]{8,128}$`; research ids use a `res-` prefix.
- Strict validation rejects unknown fields, wrong protocol versions, invalid conversation IDs, oversized messages/topics/sources/replies, mismatched conversation IDs and malformed JSON.
- WTJSE maps failures to extension codes `JARVIS_NOT_CONFIGURED`, `JARVIS_PERMISSION_REQUIRED`, `JARVIS_AUTHENTICATION_FAILED`, `JARVIS_MODEL_UNAVAILABLE`, `JARVIS_UNAVAILABLE`, `JARVIS_INVALID_RESPONSE`, `JARVIS_INVALID_REQUEST`, plus `SITE_ACCESS_NOT_GRANTED`, `PAGE_UNSUPPORTED`, `EXTRACTION_FAILED`, `TAB_LIST_FAILED`, `INVALID_REQUEST`, `STORAGE_ERROR`, `NOT_FOUND`, `UNTRUSTED_SENDER` and `INVALID_MESSAGE`.
- Health timeout is 5 seconds; chat and research timeouts are 120 seconds. Bridge error text is bounded and redacts token patterns before display.
- Only the background service worker calls `fetch`, and only against the configured loopback origin.

### Open Tabs metadata (`src/background/open-tabs.ts`)

- `LIST_OPEN_TABS` invokes `tabs.query({})` only after explicit user action. No event listeners, polling or caching are used.
- Filters to HTTP/HTTPS tabs only, excluding incognito tabs and browser-internal pages. Tabs without a usable numeric id are skipped.
- Returns up to 50 `OpenTabSummary` entries: `tabId`, `windowId`, `title` (sanitized, ≤300 chars, fallback `Untitled page`), sanitized `url`, `active` and `pinned`.
- URL sanitization removes credentials, fragments and sensitive query parameters (`token`, `key`, `secret`, `session`, etc.) using the shared privacy filter.
- Failures return `TAB_LIST_FAILED`. Nothing is stored, sent or read from page contents.

### Explicit page context (`src/background/page-context.ts`, `src/content/content-script.ts`)

- Requires optional website access (`http://*/*`, `https://*/*`), checked in the background before extraction.
- **Active page:** reads only the active HTTP/HTTPS tab in the current window. Internal browser pages, non-HTTP(S) URLs and incognito tabs return `PAGE_UNSUPPORTED`.
- **Selected tabs (Phase 3):** reads only the explicitly requested 1–3 unique HTTP/HTTPS tab ids in the requested order. Unknown, closed, internal, non-HTTP(S) or incognito tabs return `PAGE_UNSUPPORTED`. If any selected tab fails, the request fails and no partial records are returned.
- Injects `content/content-script.js` on demand per tab; there is no manifest-declared content script.
- The content script clones `main`/`article` (or `body`), removes `form`, `input`, `textarea`, `select`, `option`, `button`, `script`, `style`, `noscript`, `template`, `iframe`, `frame`, `canvas`, `svg`, `[contenteditable]` and `[role='textbox']` elements, then reads bounded visible text. It never reads form values, passwords, cookies, storage or credentials and makes no network calls.
- Background validates each snapshot (`schemaVersion: 1`, URL matches the tab's sanitized URL), applies the privacy filter with page text and selection enabled for this explicit capture, strips URL credentials/sensitive query parameters/fragments, and returns filtered records. Records are not stored in local or session storage; Current Page records can be attached to Ask JARVIS only on explicit **Use in Ask JARVIS**, and Research records stay in side-panel memory until cleared or consumed by a successful research request.
- Page text is bounded to 8000 characters per tab, selection to 2000 and title to 300.

### Local history (`src/background/conversations.ts`)

- Off by default (`privacy.storeConversationHistory: false`). Enabling it in Settings calls `UPDATE_SETTINGS`; only the boolean setting is accepted.
- Stored under `chrome.storage.local` key `wtjse.conversations.v1` as `{ schemaVersion: 1, conversations: ConversationRecord[] }`.
- Bounds: 30 conversations, 100 messages per conversation, 16000 characters per message, 60-character title. Corrupt storage is normalized; storage failures return `STORAGE_ERROR` without crashing the worker.
- Saves only user/assistant message text, roles, title, timestamps and conversation id. Page context, page titles, URLs, source lists, selections, form values, credentials and tokens are never stored. The background only saves history after a successful JARVIS reply and only when the opt-in is on.
- For research, the background saves only `Research: <topic>` and the reply; selected source contexts are never passed to the history store.
- Old history-off messages are not retroactively saved. Turning history off keeps existing conversations until the user deletes or clears them.

### Internal messages (`src/communication/messages.ts`)

- Source `\"wtjse-extension\"`, protocol version `1`.
- Request types:
  - No payload: `PING`, `GET_LIFECYCLE_STATUS`, `GET_JARVIS_STATUS`, `CHECK_JARVIS_CONNECTION`, `CLEAR_JARVIS_TOKEN`, `EXTRACT_ACTIVE_PAGE`, `LIST_OPEN_TABS`, `LIST_CONVERSATIONS`, `CLEAR_CONVERSATIONS`, `GET_SETTINGS`.
  - With payload: `SAVE_JARVIS_CONNECTION`, `SEND_JARVIS_MESSAGE`, `SEND_JARVIS_RESEARCH`, `EXTRACT_TAB_PAGES`, `GET_CONVERSATION`, `DELETE_CONVERSATION`, `UPDATE_SETTINGS`.
- Phase 3 payloads and responses:
  - `EXTRACT_TAB_PAGES` accepts `{ tabIds: number[] }` with 1–3 unique integer ids; response `TAB_PAGES` contains 1–3 filtered `BrowserContextRecord` values with distinct tab ids and non-incognito, sanitized URLs. `SEND_JARVIS_RESEARCH` accepts `{ conversationId, topic, sources }`; response `JARVIS_RESEARCH` uses the same validated shape as `JARVIS_CHAT`. `LIST_OPEN_TABS` returns validated `OPEN_TABS` summaries. Failure code `TAB_LIST_FAILED` covers tab query failures.
- Every request has a validated `requestId` and ISO timestamp; unknown fields, wrong source/version/type, invalid IDs and invalid timestamps are rejected. Success and error responses are strictly validated before UI code trusts them; error responses echo a valid request id when available.
- Trusted sender check:
  - Sender ID must match the extension runtime ID.
  - Sender URL, when present, must be `chrome-extension://<id>/...` or `edge-extension://<id>/...`.
  - Content scripts/web pages have non-extension URLs or tab metadata and are rejected.
  - Extension pages opened in a tab (with an extension URL) are accepted.
  - External extension messaging (`onMessageExternal`) is not registered.

## 10. Permissions and required browser prompts

| Manifest key | Type | Reason | Approximate browser display |
|---|---|---|---|
| `tabs` | Required | Tab metadata for explicit Open Tabs listing, Current Page capture and Research source selection (`tabs.query`) | "Read your browsing history" during install |
| `storage` | Required | Local lifecycle, settings, opt-in history; session token/page requests | Normally no separate warning |
| `sidePanel` | Required | Popup opens the WTJSE side panel | Normally no separate warning |
| `scripting` | Required | Injects the bounded content script only on **Read current page** or **Read selected tabs** after website access | No host access by itself |
| `activeTab` | Required | Temporary current-tab access after user action | May be covered by active-tab notice |
| `optional_host_permissions: [\"http://127.0.0.1/*\", \"http://localhost/*\", \"http://*/*\", \"https://*/*\"]` | Optional | Loopback access to the user-configured JARVIS bridge; broad HTTP/HTTPS access for explicit page reads | Separate prompts after the user clicks **Grant local JARVIS access** or **Grant access to all websites** / **Read current page** / **Read selected tabs** |

- No `host_permissions` are declared and no site or loopback access is requested at install.
- Local JARVIS access is requested only by `requestJarvisAccess` from the Settings button click and checked before every background bridge request.
- Website access is requested only from the Settings **Grant access to all websites** click, the Current Page **Read current page** click, or the Research **Read selected tabs** click after user gesture; failure or denial fails closed and shows an accurate message.
- Revocation uses `chrome.permissions.remove`; removing access stops future extraction/bridge requests.
- `privacy.collectTabsMetadata` remains `false` by default as an automatic-collection guard; explicit Open Tabs and Research actions do not enable monitoring or automatic collection.
- Incognito is disabled by default with `\"incognito\": \"not_allowed\"`.
- Browser prompt wording varies by browser and version; the table gives the expected meaning rather than an exact guarantee.

## 11. Security architecture

- **Background vs page responsibilities:** lifecycle, validation, token storage, history storage, tab/page extraction orchestration and the only network client live in the background service worker. Popup and side panel request actions through validated internal messages. The content script is injected on demand per explicitly selected tab, reads bounded visible text only, has no network calls and holds no secrets.
- **Secret handling:** the JARVIS bridge token exists only in `chrome.storage.session`. It is never returned in a response or rendered in UI/logs and is used only in the background `Authorization: Bearer` header. `SAVE_JARVIS_CONNECTION` accepts an optional token; an empty token keeps the existing session token.
- **Restricted communication:** internal messages are validated; sender ID and extension URL extension origin are checked; no external message listener exists; no `web_accessible_resources` expose extension files to webpages.
- **Safe rendering:** all UI writes use `textContent`; JARVIS replies, research replies and page previews are treated as plain text. No HTML string rendering; extension pages use strict self-only CSP and no inline scripts/handlers/styles.
- **Privacy filtering:** `src/security/privacy-filter.ts` defines `PrivacyFilter`, `RawBrowserContextRecord` and `defaultPrivacyFilter`.
  - Form values, credentials, cookies, local storage and tokens are always omitted from output records; `context-record.ts` rejects raw sensitive fields.
  - Page text and selection text are omitted by default and kept only with explicit `allowPageText` / `allowSelection` options, capped at 8000 and 2000 characters per source; multiline sanitization collapses control characters and repeated spaces while keeping paragraph breaks.
  - URLs are limited to HTTP/HTTPS; credentials, fragments and sensitive query parameters (`token`, `key`, `secret`, `password`, `auth`, `session`, `code`, `state`, `sig`, `signature`, etc.) are removed. Open Tabs metadata uses the same URL sanitizer.
  - Output marks `privacy.filtered: true` and lists `omittedFields`.
- **Research privacy controls:** explicit tab selection (max 3), explicit read, preview before send, no auto-send, source text held only in side-panel memory, previews cleared after send, selection changes require re-read, and source content never enters local history or logs. Cross-tab capture requires website access and is bounded per source.
- **Network restrictions:** only `src/background/jarvis-service.ts` calls `fetch`; `globalThis.fetch` is used only for the configured loopback origin with the fixed `/api/wt/v1/health`, `/api/wt/v1/chat` and `/api/wt/v1/research` paths. No LLM provider endpoints, no Saarthi endpoints, no XMLHttpRequest/WebSocket. Build tests enforce that no non-background source or built script calls `fetch` and that source URL literals are limited to loopback/permission patterns.
- **No automatic behavior:** no DOM reads from webpages until **Read current page** or **Read selected tabs** is clicked; no tab queries except explicit Open Tabs/Research/active-tab actions; no automatic sending, monitoring, tab watching or Saarthi calls.
- **Error handling:** lifecycle error text and bridge error messages are bounded and redact common credential patterns; UI errors are safe messages or validated error responses.

## 12. Installation and mock bridge usage

Build first:

```bash
bun install
bun run build:prod
```

### Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked** and choose the `dist` folder.
4. Pin WTJSE; click the toolbar icon for the popup.
5. Open the side panel, go to **Settings**, grant local JARVIS access and enter the bridge address/token.
6. For explicit page or selected-tab reads, grant website access from Settings or click **Read current page** / **Read selected tabs**.
7. Use **Open Tabs → Refresh tabs** to list metadata and carry selected tabs to **Research**, or load tabs directly on the Research page.

### Edge

1. Open `edge://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked** and choose the same `dist` folder.
4. Pin WTJSE; use the popup and side panel as in Chrome.

Reload the extension from the extensions page after rebuilding. Branded Chrome 137+ ignores `--load-extension`; manual **Load unpacked** or the supported CDP `Extensions.loadUnpacked` command is required.

### Local mock bridge

```bash
bun run mock:jarvis
```

- Listens on `http://127.0.0.1:8765` by default; prints a random session token at startup for pasting into WTJSE Settings. `WTJSE_MOCK_JARVIS_PORT` and `WTJSE_MOCK_JARVIS_TOKEN` override port/token.
- Implements `GET /api/wt/v1/health`, `POST /api/wt/v1/chat` and `POST /api/wt/v1/research`, with bearer auth and strict payload checks. It is a test double with fixed replies, no AI/model calls, no persistence and no Saarthi connection. The research reply reports the number of sources received.
- A real JARVIS bridge does not exist in JARVIS yet; integrating against JARVIS requires a separate approved JARVIS-side implementation of `docs/JARVIS_BRIDGE_CONTRACT.md`.

## 13. Development commands

Dependency safety: WTJSE has no runtime dependencies and only three dev dependencies. `bunfig.toml` forces `ignoreScripts = true` and `frozenLockfile = true`; `package.json` sets `trustedDependencies: []` to disable Bun's default script allowlist. On 2026-12-25, `bun audit` found no vulnerabilities for 26 packages, `bun pm untrusted` found 0 script packages, and all 6 installed packages (654 files, 38,975,260 bytes) matched the official npm registry tarballs and `bun.lock` SHA-512 integrity hashes. The only non-tarball files in `node_modules` are Bun's generated `.bin/tsc.bunx` and `.bin/tsc.exe` launchers.

| Command | Purpose |
|---|---|
| `bun install` | Install dev dependencies with frozen lockfile and no lifecycle scripts |
| `bun audit` | Check known dependency vulnerabilities |
| `bun run typecheck` | `tsc --noEmit` strict type check |
| `bun run build:dev` | Development bundle with source maps |
| `bun run build:prod` / `bun run build` | Production minified bundle without source maps |
| `bun test` | Build then run all 87 tests |
| `bun run check` | Typecheck + production build + tests |
| `bun run mock:jarvis` | Start the local mock JARVIS bridge |
| `bun run verify:browser` | Launch an installed Chromium browser headlessly with a temporary profile, load the built extension via CDP and run Phase 3 live checks |

`bun run verify:browser` uses `WTJSE_BROWSER_PATH` when set; otherwise it checks common Chrome/Edge paths, including EdgeCore install folders, for Windows, macOS and Linux.

## 14. Testing strategy and actual results

Automated test files cover:

- **Manifest** (`manifest.test.ts`): MV3 fields, exact required permissions, optional host permissions including loopback and HTTP/HTTPS, no host permissions/content scripts/web resources, incognito disabled, CSP, icons, dist manifest sync.
- **Build** (`build.test.ts`): required outputs, manifest paths, non-empty scripts, valid PNG icons, no unsafe HTML/network APIs, fetch restricted to the background bridge client, endpoint URL literals limited to loopback/permission patterns, no inline scripts/handlers/styles, popup/side-panel Phase 3 structure and dark responsive CSS.
- **Communication** (`communication.test.ts`): Phase 2 and Phase 3 request creation and strict payload validation, response validation for all success/error types, trusted sender checks, unknown-field rejection, tab id/research source bounds.
- **JARVIS bridge service** (`jarvis.test.ts`): loopback URL validation, token/message/context/topic/source validation, health/chat/research response validation, auth headers, missing configuration/permission handling before network access, session-only token storage, health timeout/auth/service/model/invalid/network error mapping, chat/research error mapping and secret redaction, token clearing.
- **Conversations** (`conversations.test.ts`): bounds, normalization, save/list/get/delete/clear, no page context, corrupt storage and storage failures.
- **Background controller** (`background.test.ts`): settings, save/check/status/chat routing, history opt-in behavior, explicit page extraction, Phase 3 Open Tabs listing, selected-tab extraction, research routing/history, no local storage of page/source context or token, secret-free logs, untrusted sender and invalid payload rejection.
- **Open Tabs** (`open-tabs.test.ts`): filtering unsupported/incognito/internal tabs, URL/title sanitization, secret removal, 50-tab bound, query failure and no storage writes.
- **Page context** (`page-context.test.ts`): permission requirement, active-tab restrictions, selected-tab restrictions and ordering, on-demand script injection, snapshot validation, URL sanitization, selection/page text filtering, partial-failure discard, content-script form/input/script exclusion and bounds.
- **Lifecycle** (`lifecycle.test.ts`): worker start, install/update, startup, persistence across worker restart, default settings, trusted lifecycle messages, untrusted/invalid rejection, bounded/redacted errors and storage failures.
- **Security** (`security.test.ts`): privacy filtering, page text opt-in, selection opt-in, URL sanitization, context record guard, permission constants and API wrappers (site and local JARVIS), privacy-first defaults.
- **Types** (`types.test.ts`): foundational type definitions compile and remain serializable without endpoints or secrets.
- **UI** (`ui.test.ts`): navigation order, status view models, popup initialization/actions/errors (including Research quick action), side-panel initialization, pending page navigation, permissions grant/revoke/denial, JARVIS settings save/test/clear without token exposure, history opt-in, chat send/errors/history open/delete/clear, page read/preview/attach/send/clear/denial/error, Open Tabs explicit refresh/selection limit/carry to Research, Research tab loading, permission flow, filtered previews, topic validation, no auto-send, errors/clear, saved history without sources, session restore and refresh/error paths.

Phase 3 verification performed:

- `bun run typecheck`: passed.
- `bun run build:prod`: passed; `dist/` produced with manifest, service worker, popup, side panel, content script, shared CSS and icons.
- `bun test`: **87 passed, 0 failed** across 12 test files.
- `bun run verify:browser` on Google Chrome 159 headless (temporary profile): **PASS** in two passes:
  1. Real `dist/` artifact: Phase 3 popup/side panel UI, `v0.3.0`, ungranted optional website/local JARVIS permissions, settings/history defaults off, no stored token, popup quick actions (including Research) navigate the side panel via session storage.
  2. Same built runtime with a temporary test-only manifest that pre-grants optional HTTP/HTTPS and loopback host permissions: live mock bridge health/save connection with bearer auth, popup connected status after reload, explicit active-page extraction from a fixture page with forms/script/URL token excluded and preview shown, attach context without auto-send, live chat with page context, context cleared after send, history-off not saved; then Open Tabs explicit refresh lists two fixture tabs with sanitized URLs, selecting two tabs and carrying them to Research does not send, Read selected tabs shows filtered previews from both fixtures without secrets, Start research sends two sources to `/api/wt/v1/research` and shows the plain-text mock reply, previews clear after send, no page text or token enters local storage; then local history opt-in save/open/clear and token clearing from session storage.
- `WTJSE_BROWSER_PATH=<EdgeCore msedge.exe> bun run verify:browser` on Microsoft Edge 159 headless (temporary profile): **PASS** with the same two passes.
- Standalone mock smoke was exercised through the browser verification startup checks: unauthenticated health/chat/research return `401`, authorized health returns `200`; mock requests are authorized and record only summary metadata (no tokens or raw page text).

Limitations of verification:

- Live verification runs headlessly and checks DOM state through CDP. It does not visually render the browser toolbar popup or browser side-panel chrome, so visual appearance still needs a manual review.
- Headless browsers cannot accept optional permission dialogs. The real artifact pass verifies ungranted optional permissions and UI; the integration pass uses a temporary copy of the built extension with the same code and a test-only manifest that pre-grants the optional host permissions. The real click-to-request optional permission flow (including Read selected tabs) is covered by unit tests with a fake permissions API, not by a real browser permission dialog.
- The live bridge is `scripts/mock-jarvis-bridge.mjs`, not JARVIS. The JARVIS-side bridge endpoint is not implemented in JARVIS; real JARVIS conversations, research, memory, model behavior and JARVIS-side auth were not live-tested.
- Edge verification used the installed EdgeCore `msedge.exe` (version 159) through `WTJSE_BROWSER_PATH`; standard Edge paths are checked by the script when available.
- Cross-tab extraction in live verification used two local HTTP fixture tabs pre-granted website access; content scripts were injected into both selected tabs and returned filtered previews. It did not test a real third-party website or more than three tabs in the browser (bounds are unit-tested).

## 15. Phase 3 completion status

Completed:

- Phase 1 and Phase 2 functionality retained (MV3 foundation, lifecycle, popup/side panel, strict JARVIS bridge, explicit Current Page context, local history).
- Proposed JARVIS bridge contract v1 extended with `POST /api/wt/v1/research` and documented in `docs/JARVIS_BRIDGE_CONTRACT.md`; JARVIS and Saarthi repositories remain unchanged.
- Explicit Open Tabs metadata view: click-only `LIST_OPEN_TABS` query, HTTP/HTTPS filtering, incognito/internal omission, URL/title sanitization, 50-tab cap, up to three selected tabs, carry selection to Research, no page text read on Open Tabs.
- Cross-tab capture: `EXTRACT_TAB_PAGES` for 1–3 unique selected tabs, optional website access flow on **Read selected tabs**, on-demand content script injection per tab, background filtering, partial-failure discard, previews before send, clear sources, selection-change invalidation and no persistence of source content.
- Research workspace: topic validation (2000 chars), explicit **Start research**, JARVIS research request with filtered sources only, plain-text reply rendering, error preservation, history reporting and no auto-send.
- Background routing, strict internal message validation, extension client functions, popup Research quick action, UI labels/status/footer updates, styles and build metadata (`0.3.0`).
- Local history handles research exchanges only when opted in and stores only `Research: <topic>` plus reply; sources/page text/URLs never stored.
- Mock bridge handles health, chat and research with bearer auth, strict validation and summary-only request records.
- Automated tests: 87 passing across 12 files; production build and strict typecheck passed; headless Chrome and Edge live verification passed both passes.
- Documentation updated (`README.md`, `PROJECT_DOCUMENTATION.md`, `docs/JARVIS_BRIDGE_CONTRACT.md`).

Remaining items (future work, not started):

- Add a matching JARVIS-side bridge endpoint in JARVIS (separate approval required; JARVIS was not changed here) and verify live against real JARVIS conversations, research/memory and models.
- Manual visual review of popup and side panel in a visible Chrome and Edge window, including real optional permission dialogs and real-tab multi-tab research.
- Phase 4: JARVIS-orchestrated Saarthi handoff; WTJSE never submits development tasks or holds Saarthi credentials. Send to Saarthi remains a placeholder.
- Browser memory synchronization is not scheduled; JARVIS owns memory.

Failed checks: none in the final Phase 3 check run (`typecheck`, production build, 87 tests, headless Chrome verification, headless Edge verification).  
Blockers: real JARVIS bridge endpoint does not exist yet in JARVIS; mock bridge verification only for live chat and research.

## 16. Future phase roadmap

Phase 3 is implemented and verified. Planned work, subject to later approval:

- **Phase 4:** JARVIS-orchestrated Saarthi handoff; WTJSE never submits development tasks or holds Saarthi credentials. Send to Saarthi remains a placeholder until that phase.
- Browser memory synchronization is not scheduled; JARVIS owns memory.
- A real JARVIS-side bridge endpoint must be approved and implemented in JARVIS separately before live JARVIS integration replaces the mock bridge.

Each phase must preserve the three-product separation and update this documentation and tests independently.
