# WTJSE → JARVIS Local Bridge Contract (v1)

Status: **proposed contract implemented by WTJSE Phase 3 and exercised by the mock bridge in `scripts/mock-jarvis-bridge.mjs`.** JARVIS does not yet expose this browser-facing local API. At the reviewed JARVIS commit (`11e6bf8`), JARVIS is a Qt desktop application with LLM provider clients and an HTTPS Saarthi client; no local HTTP bridge for WTJSE exists. The JARVIS-side bridge must be added to JARVIS separately and is **not** part of WTJSE or this Phase 3 change.

JARVIS and Saarthi Studio remain separate products and were not modified.

## Roles

- **WTJSE** owns the browser extension UI, explicit Open Tabs metadata, explicit tab/page capture, opt-in local browser history, and browser-to-JARVIS transport.
- **JARVIS** owns AI reasoning, conversations, memory, analysis and research orchestration. The bridge endpoint belongs inside JARVIS and must delegate chat and research requests to JARVIS's existing conversation, research and model stack.
- **Saarthi Studio** is never called by WTJSE. All future Saarthi work must be orchestrated by JARVIS through the existing authenticated JARVIS–Saarthi integration.

## Transport and trust boundary

- Protocol version: `1`.
- HTTP only, loopback only: `http://127.0.0.1:<port>` or `http://localhost:<port>`.
- The configured base URL is an origin with an explicit port. Paths, queries, fragments and URL credentials are rejected. HTTPS, LAN addresses and public hosts are rejected.
- Endpoints are fixed relative to that origin:
  - `GET /api/wt/v1/health`
  - `POST /api/wt/v1/chat`
  - `POST /api/wt/v1/research`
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
    "version": "0.3.0"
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
    "version": "0.3.0"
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

Error responses for chat and research:

- `400 invalid_request`: malformed body, unsupported protocol version or invalid fields.
- `401 authentication_failed`: missing/invalid bearer token. WTJSE reports `JARVIS_AUTHENTICATION_FAILED`.
- `404 not_found`: unknown path.
- `405 method_not_allowed`: wrong HTTP method.
- `413 payload_too_large`: body over the bridge limit.
- `415 unsupported_media_type`: missing `application/json`.
- `503 model_unavailable`: JARVIS has no usable model. WTJSE reports `JARVIS_MODEL_UNAVAILABLE`.
- Other `5xx`/network/timeout/malformed responses map to `JARVIS_UNAVAILABLE` or `JARVIS_INVALID_RESPONSE`.
- WTJSE truncates and redacts bridge error messages before display and never includes the token. The bridge feature must not log the token, page text or full message bodies.

## Conversation ownership, research and history

- JARVIS owns canonical conversations, memory and research sessions. WTJSE only tracks the current conversation id in side-panel memory and displays replies for the current session.
- WTJSE local history is **off by default**. When the user enables it in Settings, WTJSE writes only user/assistant message text, roles, title, timestamps and conversation id to `chrome.storage.local` under `wtjse.conversations.v1`, bounded to 30 conversations, 100 messages per conversation and 16000 characters per message. Page context, source lists, selections, URLs, page titles and credentials are never written to local history.
- For a successful research exchange with local history enabled, WTJSE saves only `Research: <topic>` as the user message and the JARVIS reply as the assistant message. The selected source contexts are never saved.
- The JARVIS bridge is responsible for its own retention policy. It should not persist page text, source lists or selection text unless JARVIS has an explicit user-facing policy for it; WTJSE does not require JARVIS to store page context.
- A user can delete individual saved conversations or clear all local history in WTJSE.

## End-to-end verification in WTJSE Phase 3

- `tests/jarvis.test.ts` verifies URL/token/message/context/research validation, auth header construction, timeout/error mapping and redaction. `tests/open-tabs.test.ts` verifies metadata filtering and bounds. `tests/background.test.ts` verifies background routing, session-only token storage, history opt-in, explicit page extraction, open-tab listing and selected-tab research. `tests/page-context.test.ts`, `tests/communication.test.ts` and `tests/ui.test.ts` cover cross-tab capture, strict messages and UI controls. Total unit/component tests: 87.
- `scripts/mock-jarvis-bridge.mjs` is a local test double implementing this contract with bearer auth, strict payload checks and fixed mock replies for health, chat and research. Run it with `bun run mock:jarvis`. Default: `http://127.0.0.1:8765` with a random session token printed at startup. Environment overrides: `WTJSE_MOCK_JARVIS_PORT`, `WTJSE_MOCK_JARVIS_TOKEN`. It has no AI, no model calls, no persistence and no Saarthi connection; its research reply is `Mock JARVIS research reply from N sources.`
- `scripts/verify-browser.mjs` runs live headless Chrome/Edge checks in two passes:
  1. the real `dist/` artifact verifies Phase 3 UI defaults, ungranted optional permissions and no stored token;
  2. the same built runtime with a temporary test-only manifest that pre-grants optional host permissions verifies the mock bridge, page capture filtering, chat with page context, Open Tabs metadata, selected cross-tab previews, research orchestration through the mock endpoint, opt-in history and token clearing. The pre-grant is needed only because headless browsers cannot accept optional permission dialogs.
- Live verification passed in headless Google Chrome 159.0.8154.113 and Microsoft Edge 159.0.4402.78.

## Not implemented in Phase 3

- No JARVIS-side bridge endpoint exists in JARVIS yet; real JARVIS conversations, research, memory and model behavior have not been live-tested through this contract.
- No automatic monitoring, automatic tab refresh, automatic page capture, automatic message/research sending or Saarthi integration.
- No direct LLM provider calls, API keys, OAuth flow or remote JARVIS access.
- No streaming responses, attachments, voice or tool calling in v1.
- Send to Saarthi remains a Phase 4 placeholder; WTJSE never submits development tasks.
