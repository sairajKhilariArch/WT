# WTJSE → JARVIS Local Bridge Contract (v1)

Status: **implemented by WTJSE Phase 4–6 and the separate JARVIS-side bridge (`app/wt_bridge` in the JARVIS repository).** WTJSE verifies this contract against the mock bridge in `scripts/mock-jarvis-bridge.mjs`, against a running local JARVIS bridge through `bun run verify:jarvis` (`scripts/verify-real-jarvis.mjs`), and in headless Chrome/Edge against the real JARVIS bridge through `bun run verify:browser` with `WTJSE_REAL_JARVIS_URL` and `WTJSE_REAL_JARVIS_TOKEN`. JARVIS owns model calls, Saarthi credentials, project/workspace choice, handoff draft preparation, explicit confirmation and Saarthi calls.

JARVIS and Saarthi Studio remain separate products. The JARVIS-side bridge is implemented and verified separately in JARVIS; real LM Studio replies and a real Saarthi Studio run are still outstanding.

## Roles

- **WTJSE** owns the browser extension UI, explicit Open Tabs metadata, explicit tab/page capture, opt-in local browser history, browser-to-JARVIS transport and the Send to Saarthi handoff form.
- **JARVIS** owns AI reasoning, conversations, memory, analysis, research orchestration, Saarthi credentials, project/workspace choice, handoff confirmation and all Saarthi calls. The bridge endpoint belongs inside JARVIS and must delegate chat and research to JARVIS's existing conversation, research and model stack, and must delegate handoff requests to JARVIS's Saarthi integration.
- **Saarthi Studio** is never called by WTJSE. WTJSE never holds Saarthi credentials, creates projects, activates workspaces, submits Saarthi runs, changes permissions, approves actions or executes development tasks.

## Transport and trust boundary

- Protocol version: `1`.
- HTTP only, loopback only: `http://127.0.0.1:<port>` or `http://localhost:<port>`.
- The configured base URL is an origin with an explicit port. Paths, queries, fragments and URL credentials are rejected. HTTPS, LAN addresses and public hosts are rejected.
- Endpoints are fixed relative to that origin:
  - `GET /api/wt/v1/health`
  - `POST /api/wt/v1/chat`
  - `POST /api/wt/v1/research`
  - `POST /api/wt/v1/saarthi-handoff`
- The default placeholder address is `http://127.0.0.1:8765`. It is never used until the user saves it in Settings. The JARVIS bridge should bind to `127.0.0.1` only.
- The protocol is intended for a local single-user desktop installation. There is no multi-user or remote deployment mode in v1.

## Authentication boundary

- Every request carries `Authorization: Bearer <token>` and `Accept: application/json`.
- Token rules: 1–4096 printable ASCII characters (`\x21`–`\x7e`), no spaces or control characters.
- WTJSE stores the token **only** in `chrome.storage.session` under the key `wtjse.jarvis.token.v1`. It is lost when the browser session ends.
- The token is never stored in `chrome.storage.local`, extension settings, conversation history or logs. It is never returned to side panel/popup code or exposed to webpage scripts or the content script.
- Only the Manifest V3 background service worker reads the token and attaches the `Authorization` header.
- The user must grant optional local JARVIS host access (`http://127.0.0.1/*`, `http://localhost/*`) from WTJSE Settings. WTJSE checks this permission before any network request.
- Clearing the token in Settings removes it from session storage immediately.
- The JARVIS bridge must compare tokens in constant time if practical, return a generic `401` without echoing the token, never log the token, and reject requests with missing or incorrect credentials.
- No CORS wildcard is required for the extension background fetch; the bridge should not expose this API to web pages.

## `GET /api/wt/v1/health`

Checks that the bridge is alive, authenticated and has a model state.

Request headers:

```http
Authorization: Bearer <token>
Accept: application/json
```

Success `200` response:

```json
{
  "protocolVersion": 1,
  "service": "jarvis",
  "status": "ok",
  "model": "string or null"
}
```

Rules:

- Exact keys only: `protocolVersion`, `service`, `status`, `model`.
- `protocolVersion` must be `1`; `service` must be `"jarvis"`; `status` must be `"ok"`.
- `model` is a non-empty string (up to 120 characters) or `null` when no model is loaded. A bridge with no loaded model may report `model: "..."` only if it can answer; otherwise it should return `503 model_unavailable`.
- WTJSE maps failures without showing response bodies or tokens:
  - `401` → `JARVIS_AUTHENTICATION_FAILED`
  - `503` with `error.code = "model_unavailable"` → `JARVIS_MODEL_UNAVAILABLE`
  - `404`/`405`/other HTTP errors → `JARVIS_UNAVAILABLE`
  - timeout or network failure → `JARVIS_UNAVAILABLE`
  - malformed JSON or schema mismatch → `JARVIS_INVALID_RESPONSE`
- WTJSE health-check timeout: 5 seconds.

Error response shape:

```json
{
  "error": {
    "code": "machine_readable_code",
    "message": "Optional short human-readable text."
  }
}
```

## `POST /api/wt/v1/chat`

Sends one validated user message with optional explicit page context. WTJSE never sends a message automatically: the user must click **Send**, and page context is included only after the user clicks **Read current page**, reviews the preview, attaches it and leaves **Include this filtered page** checked.

Request headers:

```http
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json
```

Request body:

```json
{
  "protocolVersion": 1,
  "conversationId": "conv-8e7b2c4a-...",
  "message": "What does this page say?",
  "context": {
    "pageTitle": "Example page",
    "url": "https://example.com/docs?safe=1",
    "selectionText": "optional selected words or null",
    "pageText": "optional filtered page text or null"
  },
  "client": {
    "name": "WTJSE",
    "version": "0.5.0"
  }
}
```

Rules:

- Exact keys only: `protocolVersion`, `conversationId`, `message`, `context`, `client`.
- `conversationId` matches `^[A-Za-z0-9_-]{8,128}$`. WTJSE generates a new id for a new conversation; the bridge must echo the same id in the response.
- `message` is trimmed/control-character-sanitized text, 1–4000 characters. WTJSE validates before sending.
- `context` is either `null` or an object with exact keys `pageTitle`, `url`, `selectionText`, `pageText`:
  - `pageTitle`: 0–300 characters, plain text.
  - `url`: HTTP/HTTPS URL, up to 2048 characters, with credentials, sensitive query parameters and fragments removed by WTJSE.
  - `selectionText`: `null` or up to 2000 characters.
  - `pageText`: `null` or up to 8000 characters.
- Page text comes from an on-demand content script that clones the page, removes `form`, `input`, `textarea`, `select`, `option`, `button`, `script`, `style`, `noscript`, `template`, `iframe`, `frame`, `canvas`, `svg`, `[contenteditable]` and `[role='textbox']` elements, and reads bounded visible text. WTJSE never reads form values, passwords, cookies, storage or credentials.
- `client.name` must be `"WTJSE"`; `client.version` is the extension manifest version.
- Request size is small and bounded (WTJSE sends no attachments or binary data).

Success `200` response:

```json
{
  "protocolVersion": 1,
  "conversationId": "conv-8e7b2c4a-...",
  "reply": "Plain text reply from JARVIS.",
  "createdAt": "2026-12-24T12:00:00.000Z"
}
```

Rules:

- Exact keys only: `protocolVersion`, `conversationId`, `reply`, `createdAt`.
- `protocolVersion` must be `1`; `conversationId` must match the request id.
- `reply` must be non-empty plain text, up to 16000 characters after trimming; WTJSE renders it with `textContent` and never interprets HTML or Markdown as HTML. Newlines are preserved in display.
- `createdAt` must be an ISO-parseable timestamp.
- WTJSE chat timeout: 120 seconds.

## `POST /api/wt/v1/research`

Phase 3 research endpoint. WTJSE sends a user-authored research topic and one to three explicitly selected, filtered source contexts. JARVIS owns research orchestration, reasoning and any model calls. WTJSE never calls an LLM provider or Saarthi directly.

WTJSE never sends a research request automatically. The user must load/select tabs, click **Read selected tabs**, review the filtered previews, enter a research topic and click **Start research**.

Request headers:

```http
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json
```

Request body:

```json
{
  "protocolVersion": 1,
  "conversationId": "res-4c1d9e2f-...",
  "topic": "Compare these two articles and list the key differences.",
  "sources": [
    {
      "pageTitle": "First page",
      "url": "https://example.com/first?safe=1",
      "selectionText": null,
      "pageText": "Filtered visible text from the first tab."
    },
    {
      "pageTitle": "Second page",
      "url": "https://example.com/second",
      "selectionText": null,
      "pageText": "Filtered visible text from the second tab."
    }
  ],
  "client": {
    "name": "WTJSE",
    "version": "0.5.0"
  }
}
```

Rules:

- Exact keys only: `protocolVersion`, `conversationId`, `topic`, `sources`, `client`.
- `protocolVersion` must be `1`; `conversationId` matches `^[A-Za-z0-9_-]{8,128}$` and uses a `res-` prefix generated by WTJSE. The bridge must echo the same id in the response.
- `topic` is trimmed/control-character-sanitized text, 1–2000 characters. WTJSE validates before sending.
- `sources` is an array of 1–3 source objects. Each source has the same exact shape and limits as the chat `context` object: `pageTitle` (0–300 chars), sanitized HTTP/HTTPS `url` (≤2048 chars), `selectionText` (`null` or ≤2000 chars) and `pageText` (`null` or ≤8000 chars).
- Sources come only from tabs the user explicitly selected (maximum three) and explicitly read via **Read selected tabs**. Each selected tab is read with the same on-demand content script and privacy filter as Current Page; form values, passwords, cookies, storage, scripts and credentials are never read. URL credentials, sensitive query parameters and fragments are removed.
- WTJSE deduplicates selected tab ids, never includes unselected tabs, discards partial results if any selected tab fails, clears captured source previews after a successful request, and never saves source text, URLs or titles to local history.
- `client.name` must be `"WTJSE"`; `client.version` is the extension manifest version.
- The request body is bounded: at most three sources; the mock bridge uses a 256 KiB body limit. A real JARVIS bridge should enforce an equivalent bounded limit and reject larger bodies with `413`.

Success `200` response: same shape as chat.

```json
{
  "protocolVersion": 1,
  "conversationId": "res-4c1d9e2f-...",
  "reply": "Plain text research reply from JARVIS.",
  "createdAt": "2026-12-24T12:00:00.000Z"
}
```

Rules:

- Exact keys only: `protocolVersion`, `conversationId`, `reply`, `createdAt`.
- `protocolVersion` must be `1`; `conversationId` must match the request id.
- `reply` must be non-empty plain text, up to 16000 characters after trimming; WTJSE renders it with `textContent` and never interprets HTML or Markdown as HTML. Newlines are preserved in display.
- `createdAt` must be an ISO-parseable timestamp.
- WTJSE research timeout: 120 seconds (shared with chat).

## `POST /api/wt/v1/saarthi-handoff`

Phase 4 Send to Saarthi endpoint. WTJSE sends one user-reviewed development task to local JARVIS. JARVIS owns the Saarthi credentials, project choice, workspace activation, handoff draft, explicit confirmation and the authenticated Saarthi call. WTJSE never calls Saarthi and never submits a Saarthi run.

WTJSE never sends a handoff automatically. The user must open Send to Saarthi, enter a task and click **Send handoff to JARVIS**. WTJSE sends no page context, project id, permission flags or Saarthi credentials.

Request headers:

```http
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json
```

Request body:

```json
{
  "protocolVersion": 1,
  "handoffId": "handoff-6f2a9c1e-...",
  "task": "Add a health check endpoint and a small test for it.",
  "client": {
    "name": "WTJSE",
    "version": "0.5.0"
  }
}
```

Rules:

- Exact keys only: `protocolVersion`, `handoffId`, `task`, `client`.
- `protocolVersion` must be `1`.
- `handoffId` matches `^[A-Za-z0-9_-]{8,128}$` and uses a `handoff-` prefix generated by WTJSE. The bridge must echo the same id in the response.
- `task` is trimmed/control-character-sanitized plain text, 1–5000 characters. WTJSE validates before sending. This limit matches the existing JARVIS/Saarthi task length limit.
- WTJSE does not send page context, URLs, selections, project ids, workspace ids, permission flags or Saarthi credentials. The body is small and bounded.
- In JARVIS, the handoff must use the existing fixed Saarthi task permissions (`allowWrites=false`, `allowCommands=false`, `autoApprove=false`, `allowMcp=false`). WTJSE cannot change permissions.
- JARVIS must prepare a draft/handoff for user review and require explicit confirmation inside JARVIS before any Saarthi run starts. `accepted: true` only means JARVIS prepared the handoff; it does not mean a Saarthi run started.
- JARVIS must not log the bearer token, full task text or message bodies. A real bridge should enforce the same bounded body limit as other endpoints (mock: 256 KiB).

Success `200` response:

```json
{
  "protocolVersion": 1,
  "handoffId": "handoff-6f2a9c1e-...",
  "accepted": true,
  "reply": "Handoff prepared in JARVIS. Review the project choice and confirm there to continue. No Saarthi task has been submitted yet.",
  "createdAt": "2026-12-25T12:00:00.000Z"
}
```

Rules:

- Exact keys only: `protocolVersion`, `handoffId`, `accepted`, `reply`, `createdAt`.
- `protocolVersion` must be `1`; `handoffId` must match the request id.
- `accepted` must be a boolean. `true` means JARVIS prepared the handoff for review; `false` means JARVIS did not prepare it and `reply` should explain why (for example, no Saarthi connection or no project selected).
- `reply` must be non-empty plain text, up to 16000 characters after trimming; WTJSE renders it with `textContent` and never interprets HTML or Markdown as HTML. Newlines are preserved in display.
- `createdAt` must be an ISO-parseable timestamp.
- WTJSE handoff timeout: 120 seconds (shared with chat and research).

Error responses for chat, research and handoff:

- `400 invalid_request`: malformed body, unsupported protocol version or invalid fields.
- `401 authentication_failed`: missing/invalid bearer token. WTJSE reports `JARVIS_AUTHENTICATION_FAILED`.
- `404 not_found`: unknown path.
- `405 method_not_allowed`: wrong HTTP method.
- `413 payload_too_large`: body over the bridge limit.
- `415 unsupported_media_type`: missing `application/json`.
- `503 model_unavailable`: JARVIS has no usable model. WTJSE reports `JARVIS_MODEL_UNAVAILABLE`.
- Other `5xx`/network/timeout/malformed responses map to `JARVIS_UNAVAILABLE` or `JARVIS_INVALID_RESPONSE`.
- WTJSE truncates and redacts bridge error messages before display and never includes the token. The bridge feature must not log the token, page text, full task text or full message bodies.

## Conversation ownership, handoff, research and history

- JARVIS owns canonical conversations, memory, research sessions, Saarthi credentials, Saarthi project/workspace state and Saarthi task confirmation. WTJSE only tracks the current conversation id in side-panel memory and displays replies for the current session.
- WTJSE local history is **off by default**. When the user enables it in Settings, WTJSE writes only user/assistant message text, roles, title, timestamps and conversation id to `chrome.storage.local` under `wtjse.conversations.v1`, bounded to 30 conversations, 100 messages per conversation and 16000 characters per message. Page context, source lists, selections, URLs, page titles, project ids, permission flags and credentials are never written to local history.
- For a successful research exchange with local history enabled, WTJSE saves only `Research: <topic>` as the user message and the JARVIS reply as the assistant message. The selected source contexts are never saved.
- For a successful handoff exchange with local history enabled (including an `accepted: false` reply), WTJSE saves only `Saarthi handoff: <task>` as the user message and the JARVIS reply as the assistant message, using the handoff id as the conversation id. Saarthi credentials, project ids, permission flags and page context are never saved. JARVIS does not return Saarthi credentials or project permissions in its reply.
- The JARVIS bridge is responsible for its own retention policy. It should not persist page text, source lists, selection text or full handoff task text unless JARVIS has an explicit user-facing policy for it; WTJSE does not require JARVIS to store page context.
- A user can delete individual saved conversations or clear all local history in WTJSE.

## End-to-end verification in WTJSE Phase 4

- `tests/jarvis.test.ts` verifies URL/token/message/context/research/handoff validation, auth header construction, timeout/error mapping and redaction. `tests/open-tabs.test.ts` verifies metadata filtering and bounds. `tests/background.test.ts` verifies background routing, session-only token storage, history opt-in, explicit page extraction, open-tab listing, selected-tab research and handoff routing/history without Saarthi credentials. `tests/page-context.test.ts`, `tests/communication.test.ts` and `tests/ui.test.ts` cover cross-tab capture, strict messages, Send to Saarthi UI controls, accepted/not-accepted replies, errors and opt-in history. Total unit/component tests: 94.
- `scripts/mock-jarvis-bridge.mjs` is a local test double implementing this contract with bearer auth, strict payload checks and fixed mock replies for health, chat, research and Saarthi handoff. Run it with `bun run mock:jarvis`. Default: `http://127.0.0.1:8765` with a random session token printed at startup. Environment overrides: `WTJSE_MOCK_JARVIS_PORT`, `WTJSE_MOCK_JARVIS_TOKEN`. It has no AI, no model calls, no persistence and no Saarthi connection. Its research reply is `Mock JARVIS research reply from N sources.` Its handoff reply is `Mock JARVIS handoff prepared for Saarthi Studio. No Saarthi task was submitted.` Request summaries record only `handoffId`, `accepted` and `taskLength` for handoff (no raw task text or token).
- `scripts/verify-browser.mjs` runs live headless Chrome/Edge checks in two passes:
  1. the real `dist/` artifact verifies Phase 4 UI defaults, ungranted optional permissions, no stored token and hidden initial handoff result;
  2. the same built runtime with a temporary test-only manifest that pre-grants optional host permissions verifies the mock bridge, page capture filtering, chat with page context, Open Tabs metadata, selected cross-tab previews, research orchestration through the mock endpoint, explicit Saarthi handoff without history and with opt-in history, history open/clear and token clearing. The pre-grant is needed only because headless browsers cannot accept optional permission dialogs.
- Live verification passed in headless Google Chrome 159.0.8154.113 and Microsoft Edge 159.0.4402.78.

## Real JARVIS bridge verification (Phase 5)

- `scripts/verify-real-jarvis.mjs` (`bun run verify:jarvis`) uses the extension's own `createJarvisService` and strict contract validators against a running local JARVIS bridge. Environment: `WTJSE_JARVIS_URL` (default `http://127.0.0.1:8765`), `WTJSE_JARVIS_TOKEN` (required; never printed), optional `WTJSE_JARVIS_STRICT=1` to require chat/research replies and a prepared Saarthi draft (`accepted:true`).
- It verifies missing/wrong token rejection, health, chat with page context, research with two sources, Saarthi handoff response contract (including the `accepted:false` reply), session-only token storage and clearing, and that the token is not in local settings or logs. Model-unavailable replies and a valid `accepted:false` handoff are reported as skipped unless strict mode is on.
- Verified on 2026-12-25 against the JARVIS bridge server with a temporary fake OpenAI-compatible model provider: auth, health, chat, research and a valid `accepted:false` handoff passed. Real LM Studio model replies, real Saarthi project choice and a prepared `accepted:true` draft were not live-tested.

## Real JARVIS browser verification (Phase 6)

- `WTJSE_REAL_JARVIS_URL=http://127.0.0.1:8765 WTJSE_REAL_JARVIS_TOKEN=<token> bun run verify:browser` runs the same two headless browser passes as mock mode, but the built extension talks to the running JARVIS bridge. Token is never printed.
- Mock-only request-summary assertions are skipped in real mode. DOM, permission, page-capture filtering, chat, research, Saarthi handoff, opt-in history, token-clearing and storage-privacy checks still run with generic valid-reply checks.
- Verified on 2026-12-25 in headless Google Chrome 159 against the real JARVIS bridge server with a temporary fake OpenAI-compatible model provider and seeded in-memory Saarthi project state (`accepted:true` handoff): both passes passed. Headless Edge 159 also passed both Phase 6 passes against the mock bridge. Real LM Studio replies, a real Saarthi Studio project/draft and Edge real-bridge mode were not run.

## Not implemented in WTJSE

- Real LM Studio model replies, real Saarthi Studio project choice and a real prepared `accepted:true` handoff (backed by Saarthi Studio) have not been live-tested through this contract. The JARVIS-side bridge endpoint and handoff draft handling exist in JARVIS.

## Not implemented in WTJSE

- Real LM Studio model replies, real Saarthi Studio project choice and a prepared `accepted:true` handoff have not been live-tested through this contract. The JARVIS-side bridge endpoint and handoff draft handling exist in JARVIS.
- No automatic monitoring, automatic tab refresh, automatic page capture, automatic message/research/handoff sending or direct Saarthi integration.
- No direct LLM provider calls, API keys, OAuth flow or remote JARVIS access.
- No Saarthi credentials, project/workspace selection, permission changes, task submission, action approval or run cancellation in WTJSE. JARVIS owns all Saarthi operations.
- No streaming responses, attachments, voice or tool calling in v1.
