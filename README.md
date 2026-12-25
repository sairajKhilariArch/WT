# WTJSE

WTJSE is the independent browser extension layer for **JARVIS** and **Saarthi Studio**. It connects Google Chrome and Microsoft Edge (Chromium) to those products without merging them.

**Phase 6 status: implemented and verified.** Version `0.6.0` keeps the Phase 1–5 extension and adds headless browser verification against the real local JARVIS bridge. The browser integration pass can run against the running JARVIS bridge (`WTJSE_REAL_JARVIS_URL`, `WTJSE_REAL_JARVIS_TOKEN`) in addition to the mock bridge. The JARVIS-side bridge lives in the separate JARVIS repository (`app/wt_bridge`). WTJSE still sends only explicit user input to local JARVIS; JARVIS owns model calls, Saarthi credentials, project choice, confirmation and all Saarthi calls.

**Important limitation:** real LM Studio model replies and a real Saarthi Studio project/draft have not been live-tested through the bridge. Browser verification against real JARVIS passed with a temporary fake model provider and a seeded in-memory Saarthi state; the browser pass in mock mode still uses the mock bridge. No Saarthi run is started by WTJSE.

## Product boundaries

WTJSE, JARVIS and Saarthi Studio remain three independent products. Their repositories, databases, logic and responsibilities are not merged.

| Product | Owns | Does not own in WTJSE |
|---|---|---|
| **WTJSE** (this repository) | Browser extension UI, popup, side panel, explicit tab and page context, browser-to-JARVIS transport, opt-in local extension history | AI reasoning, canonical conversations/memory, research reasoning, software development, project execution |
| **JARVIS** | AI reasoning, natural language understanding, user conversations, memory, browser information analysis, research orchestration, Saarthi credentials, project choice, handoff confirmation, communication with Saarthi Studio, and the future JARVIS-side bridge endpoint | Browser extension UI, direct page extraction |
| **Saarthi Studio** | Project and workspace management, software development, task execution, builds, tests and result reporting | Browser extension duties |

WTJSE never executes software development tasks. All future Saarthi operations must be orchestrated by JARVIS through the existing authenticated JARVIS–Saarthi integration. WTJSE does not store Saarthi credentials or call Saarthi directly, and it never calls an LLM provider directly.

## Features implemented in Phases 4–6

  - Chrome Manifest V3 extension for Chrome and Microsoft Edge (single shared codebase, version `0.6.0`).
- **Real JARVIS bridge verification (Phase 5):** `bun run verify:jarvis` checks authentication, health, chat, research, Saarthi handoff contract and session-only token handling against a running local JARVIS bridge, using the extension's own `createJarvisService` and contract validators. `WTJSE_JARVIS_STRICT=1` requires model replies and a prepared Saarthi draft (`accepted:true`). The token is read from `WTJSE_JARVIS_TOKEN` and is never printed.
- **Browser verification against real JARVIS (Phase 6):** `bun run verify:browser` supports `WTJSE_REAL_JARVIS_URL` and `WTJSE_REAL_JARVIS_TOKEN`. In real mode the same headless Chrome/Edge passes exercise the built extension against the running JARVIS bridge instead of the mock bridge, including health, explicit page capture, chat, research, Saarthi handoff, opt-in history and token clearing. Mock-request summary checks are skipped in real mode; DOM and storage privacy checks still run.
- TypeScript source with strict type checking; lightweight Bun build producing `dist/`.
- Background service worker with lifecycle tracking, bounded event history, error recording and validated message routing for Phases 1–4.
- **Proposed JARVIS bridge contract v1** (`docs/JARVIS_BRIDGE_CONTRACT.md`):
  - Loopback HTTP only (`http://127.0.0.1:<port>` or `http://localhost:<port>`, explicit port, no path/query/credentials). Default placeholder `http://127.0.0.1:8765` is never used until saved by the user.
  - Bearer token stored only in `chrome.storage.session` (`wtjse.jarvis.token.v1`), never in local settings, UI responses, logs or webpage scripts.
  - Background-only `fetch` to `GET /api/wt/v1/health`, `POST /api/wt/v1/chat`, `POST /api/wt/v1/research` and `POST /api/wt/v1/saarthi-handoff`, with strict request/response validation, timeouts, error mapping and secret redaction.
- **Ask JARVIS conversation UI**: bridge status/check, JARVIS replies rendered as plain text, new conversation, attached-context panel, message validation and message preservation on errors.
- **Explicit Current Page capture**:
  - Website access is optional and requested only from **Grant access to all websites**, **Read current page**, or **Read selected tabs**.
  - On-demand content script injection (not declared in the manifest) removes forms, inputs, textareas, selects, buttons, editable regions, scripts, styles, iframes, canvas and SVG before reading bounded visible text.
  - Background filters the snapshot, strips URL secrets/fragments and returns a preview. Nothing is attached or sent until the user clicks **Use in Ask JARVIS** and then **Send**.
  - Page text is capped at 8000 characters, selection at 2000; form values, passwords, cookies, storage and credentials are never read.
- **Open Tabs (explicit metadata view)**:
  - Tabs are queried only when the user clicks **Refresh tabs**; there is no watching, polling or automatic refresh.
  - Lists only open HTTP/HTTPS tabs (up to 50), with sanitized title, URL and active/pinned state. Browser-internal tabs, incognito tabs, credentials, fragments and sensitive query parameters are omitted.
  - Users can select up to three tabs and bring them to Research. Selecting tabs reads metadata only and sends nothing.
- **Research workspace and cross-tab analysis controls**:
  - Tabs can be loaded on the Research page or carried over from Open Tabs. The user explicitly selects up to three source tabs.
  - **Read selected tabs** requests optional website access when needed, injects the bounded content script into each selected tab on demand, filters each snapshot in the background and shows per-tab previews (title, sanitized URL, character counts and bounded text). Nothing is sent automatically.
  - The user enters a research topic (up to 2000 characters) and clicks **Start research** to send the topic and filtered source contexts to JARVIS through `POST /api/wt/v1/research`. JARVIS owns research orchestration; WTJSE never calls an LLM provider or Saarthi.
  - Captured source text is held in side-panel memory only, cleared after a successful request or by **Clear sources**, and is never saved to local history. Selection changes clear old previews and require an explicit re-read.
  - JARVIS replies are rendered as plain text.
- **Send to Saarthi (JARVIS-orchestrated handoff)**:
  - The Send to Saarthi page and the popup **Send to Saarthi** quick action open an explicit handoff form with live JARVIS connection status, a task textarea (up to 5000 characters) and **Send handoff to JARVIS**. Nothing is sent automatically.
  - The request contains only `protocolVersion`, a generated `handoffId` (`handoff-` prefix), the sanitized task text and client metadata. WTJSE sends no page context, project id, permission flags or Saarthi credentials.
  - JARVIS owns the Saarthi connection, project/workspace choice, fixed task permissions (`allowWrites=false`, `allowCommands=false`, `autoApprove=false`, `allowMcp=false`), the prepared draft and the explicit confirmation in JARVIS. WTJSE never creates projects, activates workspaces, submits Saarthi tasks, approves actions or cancels runs.
  - `accepted: true` means JARVIS prepared the handoff for review; it does not mean a Saarthi run started. `accepted: false` means JARVIS did not prepare it and the reply explains why. Replies are rendered as plain text.
  - The result card states the boundary and whether the reply was saved. The task field clears after a successful reply; errors keep the task for correction.
- **Opt-in local history**:
  - Off by default (`storeConversationHistory: false`); enabled only from Settings.
  - Stored locally in the extension under `wtjse.conversations.v1`, bounded to 30 conversations, 100 messages per conversation and 16000 characters per message.
  - Supports list, open, delete and clear all. Never stores page context, page text, selections, source URLs, titles, permissions or credentials. Saved research exchanges store only the topic as `Research: <topic>` and the reply. Saved handoff exchanges store only `Saarthi handoff: <task>` and the JARVIS reply.
- **Popup Phase 4**: real JARVIS status, enabled **Ask JARVIS**, **Read current page**, **Research topic** and **Send to Saarthi** quick actions (the last two open their side-panel pages), **Open side panel** and **Settings**.
- **Settings**: JARVIS bridge address/token form with Save connection, Check connection and Clear token; separate local JARVIS access and website access controls; opt-in local history checkbox; permission and privacy explanations.
- **Local mock bridge**: `bun run mock:jarvis` starts a loopback-only test double implementing health, chat, research and Saarthi handoff endpoints with bearer auth, strict payload validation and fixed mock replies (no AI, no persistence, no Saarthi connection). The handoff reply says that a mock handoff was prepared and that no Saarthi task was submitted.
- **94 automated tests** and updated two-pass headless Chrome/Edge verification.
- Documentation: `README.md`, `PROJECT_DOCUMENTATION.md`, `docs/JARVIS_BRIDGE_CONTRACT.md`.

## Intentionally deferred

The following are **not implemented**:

- Live verification against a real LM Studio model provider and a real Saarthi Studio project/draft through the bridge. The JARVIS-side bridge endpoint and handoff draft handling exist in the separate JARVIS repository.
- Automatic page capture, continuous webpage monitoring, automatic tab refresh/listening or automatic message, research or handoff sending.
- Direct LLM provider calls, API keys, OAuth or remote JARVIS access.
- Direct Saarthi integration from WTJSE: WTJSE never holds Saarthi credentials, chooses projects, creates projects, activates workspaces, submits Saarthi runs, approves actions, cancels runs or executes development tasks.
- Voice commands, streaming replies, attachments or tool calling.
- Browser memory synchronization (JARVIS owns memory).
- Real browser optional-permission dialog automation in headless verification; permission request/deny/revoke behavior is unit-tested.

## Technology stack

- **Language:** TypeScript 7.1.2 (strict mode, no emit; Bun bundles).
- **Manifest:** Chrome Manifest V3, minimum Chrome 116 (Chromium Edge equivalent).
- **UI:** HTML, CSS and browser DOM APIs; no framework and no runtime dependencies.
- **Build:** Bun 1.4.2 build API (`Bun.build`).
- **Tests:** Bun test runner executing TypeScript tests written with `node:test` and `node:assert/strict`.
- **Dev dependencies only:** `typescript`, `@types/chrome`, `@types/node`.
- **Icons:** static PNG assets in `assets/icons/`.

## Directory structure

```text
WT/
├── manifest.json                 # source manifest, copied to dist/
├── package.json
├── tsconfig.json
├── README.md
├── PROJECT_DOCUMENTATION.md
├── docs/
│   └── JARVIS_BRIDGE_CONTRACT.md # proposed WTJSE -> JARVIS bridge contract v1
├── LICENSE
├── .gitignore
├── assets/icons/                 # icon16/32/48/128.png
├── src/
│   ├── background/
│   │   ├── background-controller.ts
│   │   ├── conversations.ts
│   │   ├── jarvis-service.ts
│   │   ├── lifecycle.ts
│   │   ├── open-tabs.ts
│   │   ├── page-context.ts
│   │   └── service-worker.ts
│   ├── communication/
│   │   ├── jarvis-contract.ts
│   │   ├── messages.ts
│   │   └── page-snapshot.ts
│   ├── content/content-script.ts
│   ├── context/
│   │   ├── context-record.ts
│   │   └── limits.ts
│   ├── popup/
│   │   ├── popup.html, popup.css
│   │   ├── popup-controller.ts
│   │   └── popup.ts
│   ├── sidepanel/
│   │   ├── sidepanel.html, sidepanel.css
│   │   ├── sidepanel-controller.ts
│   │   ├── jarvis-chat-controller.ts
│   │   ├── history-controller.ts
│   │   ├── open-tabs-controller.ts
│   │   ├── research-controller.ts
│   │   ├── send-to-saarthi-controller.ts
│   │   ├── sidepanel-api.ts
│   │   └── sidepanel.ts
│   ├── security/
│   │   ├── permissions.ts
│   │   └── privacy-filter.ts
│   └── shared/
│       ├── dom.ts, extension-client.ts, settings.ts, types.ts, ui-model.ts
│       ├── theme.css, components.css
├── scripts/
│   ├── build.mjs
│   ├── mock-jarvis-bridge.mjs
│   ├── verify-browser.mjs
│   └── verify-real-jarvis.mjs
├── tests/
│   ├── helpers/fake-dom.ts, fakes.ts
│   ├── background.test.ts, build.test.ts, communication.test.ts
│   ├── conversations.test.ts, jarvis.test.ts, lifecycle.test.ts
│   ├── manifest.test.ts, open-tabs.test.ts, page-context.test.ts
│   ├── security.test.ts, types.test.ts, ui.test.ts
└── dist/                         # generated build output (gitignored)
```

Structural notes:

- `manifest.json` stays at the repository root as the single source manifest; the build copies it to `dist/`.
- UI controllers are separate from entry scripts so initialization can be tested without a browser.
- `tests/helpers/` provides an inert DOM stub and Chrome API fakes.
- `scripts/verify-browser.mjs` is an optional live verification helper, not a runtime dependency.

## Installation

### Prerequisites

- Bun 1.1 or newer for development and build commands.
- Google Chrome 116+ or Microsoft Edge (Chromium) 116+.

```bash
bun install
bun run build:prod
```

The loadable extension is in `dist/`. Keep `src/`, `tests/` and `scripts/` for development; Chrome/Edge load `dist/`.

### Google Chrome (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select the `dist` folder.
5. Pin WTJSE and open the popup; use **Open side panel** or **Settings**.
6. In **Settings**, configure the JARVIS bridge address and token, and grant local JARVIS access. For explicit page or selected-tab reads, grant website access from Settings or click **Read current page** / **Read selected tabs**.

### Microsoft Edge (unpacked)

1. Open `edge://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select the same `dist` folder (there is no separate Edge build).
5. Pin WTJSE and use the popup/side panel as in Chrome.

### Try with the mock bridge

```bash
bun run mock:jarvis
```

The mock bridge listens on `http://127.0.0.1:8765` and prints a random session token. Paste the URL and token into WTJSE **Settings → JARVIS connection**, grant local JARVIS access and click **Save connection**. Use `WTJSE_MOCK_JARVIS_PORT` or `WTJSE_MOCK_JARVIS_TOKEN` to override defaults. The mock research reply reports how many sources it received. The mock handoff reply reports that a handoff was prepared and that no Saarthi task was submitted. It is a test double, not JARVIS.

### Verify a real local JARVIS bridge

Start JARVIS with `WTJSE_BRIDGE_ENABLED=true`, `WTJSE_BRIDGE_PORT` and `WTJSE_BRIDGE_TOKEN`, then run:

```bash
WTJSE_JARVIS_URL=http://127.0.0.1:8765 WTJSE_JARVIS_TOKEN=<token> bun run verify:jarvis
```

Add `WTJSE_JARVIS_STRICT=1` to require model replies and a prepared Saarthi draft. The token is never printed. JARVIS setup is in the JARVIS repository `docs/WTJSE_BRIDGE.md`.

For headless browser verification against the real bridge:

```bash
WTJSE_REAL_JARVIS_URL=http://127.0.0.1:8765 \
WTJSE_REAL_JARVIS_TOKEN=<token> \
bun run verify:browser
```

## Dependency and supply-chain safety

- Only three dev dependencies are declared: `typescript`, `@types/chrome` and `@types/node`. WTJSE has no runtime dependencies.
- `bunfig.toml` sets `ignoreScripts = true` and `frozenLockfile = true`. `package.json` sets `trustedDependencies: []`, so no package lifecycle scripts can run, including packages in Bun's built-in allowlist.
- Use `bun audit` to check known vulnerabilities and `bun install --frozen-lockfile --ignore-scripts` for a clean reinstall. `bun.lock` pins exact versions with SHA-512 integrity hashes.
- Checked on 2026-12-25: `bun audit` reported no vulnerabilities for 26 packages; 6 installed packages (654 files, 38,975,260 bytes) matched the official npm registry tarballs and `bun.lock` SHA-512 hashes; `bun pm untrusted` reported 0 script packages. The only files outside package tarballs are Bun's generated `.bin/tsc.bunx` and `.bin/tsc.exe` launchers.

## Development commands

```bash
bun install             # safe install: frozen lockfile, no lifecycle scripts
bun audit               # check known dependency vulnerabilities
bun run typecheck       # strict TypeScript check; no emit
bun run build:dev       # development build with linked source maps
bun run build:prod      # production build (minified, no source maps)
bun run build           # alias for production build
bun test                # rebuild production output, then run all 94 tests
bun run check           # typecheck + production build + tests
bun run mock:jarvis     # start the local mock JARVIS bridge
bun run verify:browser  # optional live headless Chrome/Edge verification with mock bridge
bun run verify:jarvis   # verify a running local JARVIS bridge (set URL/token env vars)
```

`bun run verify:browser` launches an installed Chromium browser with a temporary headless profile and uses CDP `Extensions.loadUnpacked`. Branded Google Chrome 137+ ignores `--load-extension`. Set `WTJSE_BROWSER_PATH` to test a specific browser executable (for example EdgeCore `msedge.exe`). Without the real bridge variables it starts the mock bridge; with `WTJSE_REAL_JARVIS_URL` and `WTJSE_REAL_JARVIS_TOKEN` it uses the running JARVIS bridge.

### Live verification results (Phases 4–6)

- **Google Chrome 159.0.8154.113 headless:** PASS in two passes:
  1. Real `dist/`: Phase 5 UI at `v0.5.0`, optional website/local JARVIS permissions start ungranted, history and collection switches off, no token stored, popup quick actions (including Research and Send to Saarthi) navigate the side panel, side-panel navigation, initial hidden handoff result card and ungranted defaults work.
  2. Same built runtime with a temporary test-only manifest that pre-grants optional host permissions: mock bridge health/authenticated save, popup reload shows Connected, explicit page capture filters forms/script/URL token into a preview, attach does not send, live chat sends filtered context and receives a mock reply, history-off does not save, **Open Tabs lists two fixture tabs with filtered URLs, up to three tabs can be selected, selected tabs open in Research, explicit Read selected tabs extracts and previews both fixtures without sending, Start research sends two filtered sources to `POST /api/wt/v1/research` and shows the plain-text reply, source previews clear after send, no page text or token enters local storage; navigating to Send to Saarthi sends nothing, an explicit handoff posts only the task length to `POST /api/wt/v1/saarthi-handoff`, shows the mock reply and boundary note, clears the task and saves nothing while history is off; after history opt-in a second handoff saves only `Saarthi handoff: Saved handoff task` and the reply, no token, page text, permissions or project fields enter local storage**, local history opens the saved chat and handoff entries, history clears, token is cleared from session storage, and the mock bridge rejects unauthenticated handoff requests with `401`.
- **Microsoft Edge 159.0.4402.78 headless:** PASS with the same two-pass checks in Phases 4–5, and PASS in Phase 6 against the mock bridge with the `v0.6.0` UI.

Headless browsers cannot accept optional permission dialogs. The pre-granted temporary manifest copy is test-only and uses the same built extension code; real click-to-request optional permissions are covered by unit tests, not a real browser dialog. Browser verification passed in both modes on Google Chrome 159 headless: with the mock bridge, and with `WTJSE_REAL_JARVIS_URL`/`WTJSE_REAL_JARVIS_TOKEN` against the real JARVIS bridge server using a temporary fake model provider and seeded in-memory Saarthi project state. Edge passed the Phase 6 mock-bridge pass; Edge real-bridge mode was not rerun. Real LM Studio replies, a real Saarthi Studio project/draft and real Saarthi task execution were not live-tested. See `PROJECT_DOCUMENTATION.md` and `docs/JARVIS_BRIDGE_CONTRACT.md`.

## Permissions

Required permissions in `manifest.json`:

| Permission | Why it is required | What the browser may show |
|---|---|---|
| `tabs` | Reads tab metadata for explicit Open Tabs listing, Current Page capture and Research source selection (`tabs.query`). Does not read page contents by itself. | Chrome/Edge may show "Read your browsing history" during install. |
| `storage` | Stores extension lifecycle state, settings, opt-in local history and session page requests/token. | Normally no separate install warning. |
| `sidePanel` | Lets the popup open the WTJSE side panel. | Normally no separate warning. |
| `scripting` | Injects the bounded content script after explicit website access on **Read current page** or **Read selected tabs**. Grants no site access alone. | Site-access warnings come from host permissions, not scripting alone. |
| `activeTab` | Temporary access to the current tab after a user action. | May be covered by the browser's active-tab notice. |

Optional host access is declared with `optional_host_permissions`:

- `http://127.0.0.1/*`, `http://localhost/*` — local JARVIS bridge only, requested from **Grant local JARVIS access**.
- `http://*/*`, `https://*/*` — explicit page reading, requested from **Grant access to all websites**, **Read current page** or **Read selected tabs**.

No `host_permissions` are declared and nothing is requested at install. The user must explicitly click a grant control; Chrome/Edge shows its own prompt. **Revoke** controls remove access. Permission text varies slightly by browser version.

**Incognito:** disabled by default with `"incognito": "not_allowed"`.

## Security considerations

- **Bridge token:** stored only in `chrome.storage.session`. It is never stored in local settings/history, returned to the UI, exposed to webpage scripts or content scripts, or logged. Only the background service worker attaches it to loopback requests. Clearing the token removes it immediately; it also ends with the browser session.
- **Trusted messages:** the background accepts internal messages only from WTJSE extension pages. Messages from web pages, content scripts, other extensions and external sources are rejected. External messaging (`onMessageExternal`) is not registered.
- **Strict validation:** requests, payloads and responses are validated against exact schemas. Unknown fields, wrong protocol versions, invalid request IDs, invalid tab IDs, invalid URLs/tokens, oversized topics/sources/tasks/replies and mismatched conversation or handoff IDs are rejected. Research is limited to 3 sources, 2000-character topics, 8000-character page text per source and 2000-character selection per source. Handoff tasks are trimmed/sanitized and limited to 5000 characters; handoff requests accept only `protocolVersion`, `handoffId`, `task` and `client`.
- **Network:** `fetch` exists only in the background JARVIS service and only targets the configured loopback origin at fixed health/chat/research/saarthi-handoff paths. No LLM provider calls, no Saarthi calls, no WebSocket/XHR, no remote endpoints. Build tests enforce this.
- **Saarthi handoff privacy:** explicit click only; task text is not logged or stored while history is off; no page context, project id, permission flags or Saarthi credentials are sent. JARVIS owns the Saarthi connection, project choice, fixed permissions, draft and confirmation. WTJSE has no Saarthi token or Saarthi endpoint.
- **Open Tabs privacy:** only explicit **Refresh tabs** queries tab metadata. Only HTTP/HTTPS non-incognito tabs are listed; titles and URLs are sanitized and capped at 50 tabs. No page text is read on this page; nothing is sent from Open Tabs.
- **Cross-tab page capture:** explicit selection (max 3) and explicit **Read selected tabs** only; no manifest content script; no background page reads; content script strips forms/inputs/textareas/selects/buttons/editable/script/style/iframe/canvas/SVG; background filters each snapshot, strips URL credentials/sensitive query params/fragments, bounds text and selection, and shows a preview before send. Page text and source URLs are never saved to local history.
- **Local history:** off by default; opt-in only; bounded; never stores page content, selections, source URLs or credentials. Saved research exchanges contain only the `Research: <topic>` text and reply. Saved conversations can be deleted individually or cleared.
- **Safe rendering:** no HTML is built from strings. UI updates use `textContent`; extension pages have no inline scripts, inline handlers or inline styles and use strict self-only CSP.
- **No automatic behavior:** no monitoring, automatic tab refresh, automatic page capture, automatic message/research/handoff sending or Saarthi integration. Everything beyond lifecycle/status requests happens only on explicit user clicks.

See `PROJECT_DOCUMENTATION.md` for full architecture, contracts, data bounds, testing and limitations, and `docs/JARVIS_BRIDGE_CONTRACT.md` for the bridge contract.
