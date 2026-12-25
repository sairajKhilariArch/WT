import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createExtensionErrorResponse,
  createExtensionRequest,
  EXTENSION_MESSAGE_SOURCE,
  isTrustedExtensionSender,
  validateExtensionMessage,
  validateExtensionResponse,
} from "../src/communication/messages";
import { sampleContext, sampleLifecycle } from "./helpers/fakes";

const RUNTIME_ID = "wtjse-test-runtime";

test("valid extension requests are created and accepted", () => {
  for (const type of ["PING", "GET_LIFECYCLE_STATUS"] as const) {
    const request = createExtensionRequest(type, "req-test-0001");
    assert.equal(request.source, EXTENSION_MESSAGE_SOURCE);
    assert.equal(request.protocolVersion, 1);
    assert.equal(request.type, type);
    assert.match(request.requestId, /^[A-Za-z0-9_-]{8,128}$/);
    assert.ok(!Number.isNaN(Date.parse(request.sentAt)));
    const result = validateExtensionMessage(request);
    assert.equal(result.ok, true);
  }
  const generated = createExtensionRequest("PING");
  assert.match(generated.requestId, /^req-[A-Za-z0-9-]{8,128}$/);
  assert.throws(() => createExtensionRequest("PING", "short"), /Invalid request id/);
});

test("message validation rejects malformed, unknown and oversized messages", () => {
  const valid = createExtensionRequest("PING", "req-test-0002") as unknown as Record<string, unknown>;
  const badCases: unknown[] = [
    null,
    "PING",
    [],
    {},
    { ...valid, source: "webpage" },
    { ...valid, protocolVersion: 2 },
    { ...valid, type: "RUN_SCRIPT" },
    { ...valid, requestId: "short" },
    { ...valid, requestId: "x".repeat(129) },
    { ...valid, requestId: "bad id with spaces" },
    { ...valid, sentAt: "not-a-date" },
    { ...valid, extra: "field" },
    { ...valid, type: undefined },
  ];
  for (const candidate of badCases) {
    const result = validateExtensionMessage(candidate);
    assert.equal(result.ok, false, `should reject ${JSON.stringify(candidate)}`);
    if (!result.ok) assert.ok(result.error.length > 0);
  }
});

test("only WTJSE extension pages are trusted senders", () => {
  assert.equal(isTrustedExtensionSender(undefined, RUNTIME_ID), false);
  assert.equal(isTrustedExtensionSender({ id: RUNTIME_ID }, undefined), false);
  assert.equal(isTrustedExtensionSender({ id: "other-extension" }, RUNTIME_ID), false);
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/popup/popup.html` },
      RUNTIME_ID,
    ),
    true,
  );
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/sidepanel/sidepanel.html`, origin: `chrome-extension://${RUNTIME_ID}` },
      RUNTIME_ID,
    ),
    true,
  );
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, url: `edge-extension://${RUNTIME_ID}/popup/popup.html` },
      RUNTIME_ID,
    ),
    true,
  );
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, url: "https://example.com/page" },
      RUNTIME_ID,
    ),
    false,
  );
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, origin: "https://example.com" },
      RUNTIME_ID,
    ),
    false,
  );
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, tab: { id: 7 } },
      RUNTIME_ID,
    ),
    false,
  );
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, url: "https://example.com/page", tab: { id: 3 } },
      RUNTIME_ID,
    ),
    false,
  );
  assert.equal(
    isTrustedExtensionSender(
      { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/popup/popup.html`, tab: { id: 3 } },
      RUNTIME_ID,
    ),
    true,
  );
});

test("extension responses are validated before UI code trusts them", () => {
  const lifecycle = sampleLifecycle();
  const ok = {
    source: EXTENSION_MESSAGE_SOURCE,
    protocolVersion: 1,
    requestId: "req-test-0003",
    ok: true,
    type: "LIFECYCLE_STATUS",
    data: lifecycle,
  };
  assert.equal(validateExtensionResponse(ok), true);
  assert.equal(
    validateExtensionResponse({
      ...ok,
      type: "PONG",
      data: { extensionVersion: "1.2.3", workerStartedAt: null },
    }),
    true,
  );
  assert.equal(
    validateExtensionResponse(createExtensionErrorResponse("req-test-0003", "UNTRUSTED_SENDER", "no")),
    true,
  );
  const invalidResponses: unknown[] = [
    null,
    {},
    { ...ok, source: "other" },
    { ...ok, protocolVersion: 2 },
    { ...ok, requestId: "bad" },
    { ...ok, ok: "yes" },
    { ...ok, type: "UNKNOWN" },
    { ...ok, data: { schemaVersion: 2 } },
    { ...ok, ok: false, code: "NOT_A_CODE", error: "x" },
    { ...ok, ok: false, code: "INTERNAL_ERROR", error: 42 },
  ];
  for (const candidate of invalidResponses) {
    assert.equal(validateExtensionResponse(candidate), false, `should reject ${JSON.stringify(candidate)}`);
  }
});

test("error responses truncate long messages and never invent a request id", () => {
  const long = createExtensionErrorResponse("req-test-0004", "INVALID_MESSAGE", "x".repeat(500));
  assert.equal(long.ok, false);
  if (!long.ok) {
    assert.ok(long.error.length <= 201);
    assert.equal(long.code, "INVALID_MESSAGE");
  }
  const invalidId = createExtensionErrorResponse("bad", "INTERNAL_ERROR", "failed");
  assert.equal(invalidId.requestId, "");
});


test("Phase 2 requests are created and validated with strict payload shapes", () => {
  const context = {
    pageTitle: "Example",
    url: "https://example.com/",
    selectionText: null,
    pageText: "Visible text",
  };
  const validRequests = [
    createExtensionRequest("GET_JARVIS_STATUS", "req-p2-0001"),
    createExtensionRequest("CHECK_JARVIS_CONNECTION", "req-p2-0002"),
    createExtensionRequest("CLEAR_JARVIS_TOKEN", "req-p2-0003"),
    createExtensionRequest("EXTRACT_ACTIVE_PAGE", "req-p2-0004"),
    createExtensionRequest("LIST_CONVERSATIONS", "req-p2-0005"),
    createExtensionRequest("CLEAR_CONVERSATIONS", "req-p2-0006"),
    createExtensionRequest("GET_SETTINGS", "req-p2-0007"),
    createExtensionRequest(
      "SAVE_JARVIS_CONNECTION",
      { baseUrl: "http://127.0.0.1:8765", token: "bridge-token-123" },
      "req-p2-0008",
    ),
    createExtensionRequest(
      "SEND_JARVIS_MESSAGE",
      { conversationId: "conv-test-0001", message: "Hello", context },
      "req-p2-0009",
    ),
    createExtensionRequest(
      "GET_CONVERSATION",
      { conversationId: "conv-test-0001" },
      "req-p2-0010",
    ),
    createExtensionRequest(
      "DELETE_CONVERSATION",
      { conversationId: "conv-test-0001" },
      "req-p2-0011",
    ),
    createExtensionRequest(
      "UPDATE_SETTINGS",
      { storeConversationHistory: true },
      "req-p2-0012",
    ),
  ];
  for (const request of validRequests) {
    assert.equal(validateExtensionMessage(request).ok, true, JSON.stringify(request));
  }

  assert.throws(
    () =>
      createExtensionRequest(
        "SAVE_JARVIS_CONNECTION",
        { baseUrl: "https://example.com", token: "x" },
        "req-p2-bad001",
      ),
    /invalid/i,
  );
  const base = createExtensionRequest(
    "SEND_JARVIS_MESSAGE",
    { conversationId: "conv-test-0001", message: "Hello", context: null },
    "req-p2-0013",
  ) as unknown as Record<string, any>;
  const badCases: unknown[] = [
    { ...base, payload: undefined },
    { ...base, payload: { conversationId: "bad", message: "Hello", context: null } },
    { ...base, payload: { conversationId: "conv-test-0001", message: "   ", context: null } },
    { ...base, payload: { conversationId: "conv-test-0001", message: "x".repeat(4001), context: null } },
    { ...base, payload: { conversationId: "conv-test-0001", message: "Hello", context: { bad: true } } },
    { ...base, payload: { conversationId: "conv-test-0001", message: "Hello", context: null, extra: 1 } },
    { ...base, extra: true },
    { ...createExtensionRequest("GET_JARVIS_STATUS", "req-p2-0014"), payload: {} },
    {
      ...createExtensionRequest("SAVE_JARVIS_CONNECTION", { baseUrl: "http://127.0.0.1:8765" }, "req-p2-0015"),
      payload: { baseUrl: "http://127.0.0.1:8765", token: "bad token" },
    },
    {
      ...createExtensionRequest("UPDATE_SETTINGS", { storeConversationHistory: true }, "req-p2-0016"),
      payload: { storeConversationHistory: "yes" },
    },
    {
      ...createExtensionRequest("GET_CONVERSATION", { conversationId: "conv-test-0001" }, "req-p2-0017"),
      payload: { conversationId: "bad id" },
    },
  ];
  for (const candidate of badCases) {
    const result = validateExtensionMessage(candidate);
    assert.equal(result.ok, false, `should reject ${JSON.stringify(candidate)}`);
  }
});

test("Phase 2 success and error responses are validated strictly", () => {
  const jarvisStatus = {
    status: {
      provider: "jarvis",
      state: "connected",
      label: "Connected",
      detail: "Bridge ready.",
      checkedAt: "2026-12-24T12:00:00.000Z",
    },
    baseUrl: "http://127.0.0.1:8765",
    hasToken: true,
    localAccessGranted: true,
    autoConnect: false,
  };
  const conversation = {
    id: "conv-test-0001",
    title: "Hello",
    createdAt: "2026-12-24T12:00:00.000Z",
    updatedAt: "2026-12-24T12:00:00.000Z",
    messageCount: 2,
    messages: [
      { id: "m1", role: "user", text: "Hello", createdAt: "2026-12-24T12:00:00.000Z" },
      { id: "m2", role: "assistant", text: "Hi", createdAt: "2026-12-24T12:00:00.000Z" },
    ],
  };
  const settings = {
    schemaVersion: 1,
    jarvis: { baseUrl: null, autoConnect: false },
    saarthi: { enabled: false },
    privacy: {
      collectPageText: false,
      collectSelection: false,
      collectTabsMetadata: false,
      sendAutomatically: false,
      storeConversationHistory: false,
    },
    monitoring: { enabled: false, paused: false },
    ui: { theme: "dark", lastSidePanelPage: "home" },
  };
  const base = {
    source: EXTENSION_MESSAGE_SOURCE,
    protocolVersion: 1,
    requestId: "req-p2-resp01",
  };
  const valid = [
    { ...base, ok: true, type: "JARVIS_STATUS", data: jarvisStatus },
    {
      ...base,
      ok: true,
      type: "JARVIS_CHAT",
      data: {
        conversationId: "conv-test-0001",
        reply: "Hi",
        createdAt: "2026-12-24T12:00:00.000Z",
        historySaved: true,
      },
    },
    { ...base, ok: true, type: "CONVERSATION_LIST", data: [{ ...conversation, messages: undefined }].map(({ messages: _m, ...summary }) => summary) },
    { ...base, ok: true, type: "CONVERSATION", data: conversation },
    { ...base, ok: true, type: "CONVERSATION_DELETED", data: { conversationId: "conv-test-0001", deleted: true } },
    { ...base, ok: true, type: "CONVERSATIONS_CLEARED", data: { cleared: 2 } },
    { ...base, ok: true, type: "SETTINGS", data: settings },
    { ...base, ok: false, code: "JARVIS_AUTHENTICATION_FAILED", error: "Rejected." },
    { ...base, ok: false, code: "SITE_ACCESS_NOT_GRANTED", error: "No access." },
  ];
  for (const candidate of valid) {
    assert.equal(validateExtensionResponse(candidate), true, JSON.stringify(candidate));
  }
  const invalid = [
    { ...base, ok: true, type: "JARVIS_STATUS", data: { ...jarvisStatus, token: "leak" } },
    { ...base, ok: true, type: "JARVIS_STATUS", data: { ...jarvisStatus, status: { ...jarvisStatus.status, state: "weird" } } },
    { ...base, ok: true, type: "JARVIS_CHAT", data: { conversationId: "bad", reply: "x", createdAt: "2026-12-24T12:00:00.000Z", historySaved: false } },
    { ...base, ok: true, type: "JARVIS_CHAT", data: { conversationId: "conv-test-0001", reply: "x", createdAt: "bad", historySaved: false } },
    { ...base, ok: true, type: "JARVIS_CHAT", data: { conversationId: "conv-test-0001", reply: "x", createdAt: "2026-12-24T12:00:00.000Z", historySaved: false, token: "x" } },
    { ...base, ok: true, type: "CONVERSATION", data: { ...conversation, messageCount: 5 } },
    { ...base, ok: true, type: "CONVERSATION", data: { ...conversation, messages: [{ ...conversation.messages[0], role: "system" }] } },
    { ...base, ok: true, type: "CONVERSATION_LIST", data: [{ id: "bad id", title: "x", createdAt: "2026-12-24T12:00:00.000Z", updatedAt: "2026-12-24T12:00:00.000Z", messageCount: 0 }] },
    { ...base, ok: true, type: "CONVERSATIONS_CLEARED", data: { cleared: -1 } },
    { ...base, ok: true, type: "SETTINGS", data: { ...settings, token: "leak" } },
    { ...base, ok: true, type: "SETTINGS", data: { ...settings, privacy: { ...settings.privacy, storeConversationHistory: "yes" } } },
    { ...base, ok: false, code: "UNKNOWN_CODE", error: "x" },
  ];
  for (const candidate of invalid) {
    assert.equal(validateExtensionResponse(candidate), false, `should reject ${JSON.stringify(candidate)}`);
  }
});

test("Phase 3 requests are created and validated with strict cross-tab and research shapes", () => {
  const source = {
    pageTitle: "Example",
    url: "https://example.com/",
    selectionText: null,
    pageText: "Visible text",
  };
  const validRequests = [
    createExtensionRequest("LIST_OPEN_TABS", "req-p3-0001"),
    createExtensionRequest("EXTRACT_TAB_PAGES", { tabIds: [7, 8, 9] }, "req-p3-0002"),
    createExtensionRequest(
      "SEND_JARVIS_RESEARCH",
      { conversationId: "res-test-0001", topic: "Compare the pages", sources: [source] },
      "req-p3-0003",
    ),
  ];
  for (const request of validRequests) {
    assert.equal(validateExtensionMessage(request).ok, true, JSON.stringify(request));
  }

  const extractBase = createExtensionRequest(
    "EXTRACT_TAB_PAGES",
    { tabIds: [7] },
    "req-p3-0004",
  ) as unknown as Record<string, any>;
  const researchBase = createExtensionRequest(
    "SEND_JARVIS_RESEARCH",
    { conversationId: "res-test-0001", topic: "Compare", sources: [source] },
    "req-p3-0005",
  ) as unknown as Record<string, any>;
  const badCases: unknown[] = [
    { ...extractBase, payload: undefined },
    { ...extractBase, payload: { tabIds: [] } },
    { ...extractBase, payload: { tabIds: [7, 7] } },
    { ...extractBase, payload: { tabIds: [7, 8, 9, 10] } },
    { ...extractBase, payload: { tabIds: ["7"] } },
    { ...extractBase, payload: { tabIds: [7.5] } },
    { ...extractBase, payload: { tabIds: [-1] } },
    { ...extractBase, payload: { tabIds: [7], extra: true } },
    { ...researchBase, payload: { conversationId: "res-test-0001", topic: "   ", sources: [source] } },
    { ...researchBase, payload: { conversationId: "res-test-0001", topic: "x".repeat(2001), sources: [source] } },
    { ...researchBase, payload: { conversationId: "res-test-0001", topic: "Compare", sources: [] } },
    { ...researchBase, payload: { conversationId: "res-test-0001", topic: "Compare", sources: [source, source, source, source] } },
    { ...researchBase, payload: { conversationId: "res-test-0001", topic: "Compare", sources: [{ ...source, url: "file:///etc/passwd" }] } },
    { ...researchBase, payload: { conversationId: "bad", topic: "Compare", sources: [source] } },
    { ...researchBase, payload: { conversationId: "res-test-0001", topic: "Compare", sources: [source], extra: true } },
    { ...createExtensionRequest("LIST_OPEN_TABS", "req-p3-0006"), payload: {} },
  ];
  for (const candidate of badCases) {
    const result = validateExtensionMessage(candidate);
    assert.equal(result.ok, false, `should reject ${JSON.stringify(candidate)}`);
  }
});

test("Phase 3 success and error responses are validated strictly", () => {
  const base = {
    source: EXTENSION_MESSAGE_SOURCE,
    protocolVersion: 1,
    requestId: "req-p3-resp01",
  };
  const tab = {
    tabId: 7,
    windowId: 2,
    title: "Example page",
    url: "https://example.com/docs",
    active: true,
    pinned: false,
  };
  const recordA = sampleContext();
  const recordB = sampleContext({
    recordId: "ctx-test-0002",
    pageTitle: "Second page",
    url: "https://example.com/second",
    tab: {
      ...sampleContext().tab,
      tabId: 8,
      title: "Second page",
      url: "https://example.com/second",
      active: false,
    },
  });
  const valid = [
    { ...base, ok: true, type: "OPEN_TABS", data: [tab] },
    { ...base, ok: true, type: "TAB_PAGES", data: [recordA, recordB] },
    {
      ...base,
      ok: true,
      type: "JARVIS_RESEARCH",
      data: {
        conversationId: "res-test-0001",
        reply: "Research reply.",
        createdAt: "2026-12-24T12:00:00.000Z",
        historySaved: false,
      },
    },
    { ...base, ok: false, code: "TAB_LIST_FAILED", error: "No tabs." },
  ];
  for (const candidate of valid) {
    assert.equal(validateExtensionResponse(candidate), true, JSON.stringify(candidate));
  }
  const invalid = [
    { ...base, ok: true, type: "OPEN_TABS", data: { tabs: [tab] } },
    { ...base, ok: true, type: "OPEN_TABS", data: [{ ...tab, url: "https://example.com/docs?token=SECRET" }] },
    { ...base, ok: true, type: "OPEN_TABS", data: [{ ...tab, extra: true }] },
    { ...base, ok: true, type: "OPEN_TABS", data: [{ ...tab, title: "" }] },
    { ...base, ok: true, type: "TAB_PAGES", data: [] },
    { ...base, ok: true, type: "TAB_PAGES", data: [recordA, recordA] },
    { ...base, ok: true, type: "TAB_PAGES", data: [{ ...recordA, tab: { ...recordA.tab, incognito: true } }] },
    { ...base, ok: true, type: "TAB_PAGES", data: [{ ...recordA, url: "https://example.com/docs?token=SECRET" }] },
    {
      ...base,
      ok: true,
      type: "JARVIS_RESEARCH",
      data: {
        conversationId: "res-test-0001",
        reply: "Research reply.",
        createdAt: "2026-12-24T12:00:00.000Z",
        historySaved: false,
        token: "leak",
      },
    },
    { ...base, ok: true, type: "JARVIS_RESEARCH", data: { conversationId: "bad", reply: "x", createdAt: "2026-12-24T12:00:00.000Z", historySaved: false } },
  ];
  for (const candidate of invalid) {
    assert.equal(validateExtensionResponse(candidate), false, `should reject ${JSON.stringify(candidate)}`);
  }
});

test("Phase 4 handoff requests and responses are validated strictly", () => {
  const valid = createExtensionRequest(
    "SEND_JARVIS_SAARTHI_HANDOFF",
    {
      handoffId: "handoff-test-0001",
      task: "Add a small health check endpoint.",
    },
    "req-p4-0001",
  );
  assert.equal(validateExtensionMessage(valid).ok, true);
  const base = valid as unknown as Record<string, any>;
  const badRequests: unknown[] = [
    { ...base, payload: undefined },
    { ...base, payload: { handoffId: "handoff-test-0001", task: "   " } },
    { ...base, payload: { handoffId: "handoff-test-0001", task: "x".repeat(5001) } },
    { ...base, payload: { handoffId: "bad id", task: "Add tests" } },
    { ...base, payload: { handoffId: "handoff-test-0001", task: "Add tests", projectId: "p1" } },
    { ...base, payload: { handoffId: "handoff-test-0001", task: "Add tests", permissions: {} } },
    { ...base, extra: true },
  ];
  for (const candidate of badRequests) {
    const result = validateExtensionMessage(candidate);
    assert.equal(result.ok, false, `should reject ${JSON.stringify(candidate)}`);
  }

  const responseBase = {
    source: EXTENSION_MESSAGE_SOURCE,
    protocolVersion: 1,
    requestId: "req-p4-resp01",
  };
  const validResponse = {
    ...responseBase,
    ok: true,
    type: "JARVIS_SAARTHI_HANDOFF",
    data: {
      handoffId: "handoff-test-0001",
      accepted: true,
      reply: "JARVIS prepared the handoff. Confirm it in JARVIS.",
      createdAt: "2026-12-25T12:00:00.000Z",
      historySaved: false,
    },
  };
  assert.equal(validateExtensionResponse(validResponse), true);
  const invalidResponses: unknown[] = [
    { ...validResponse, data: { ...validResponse.data, handoffId: "bad id" } },
    { ...validResponse, data: { ...validResponse.data, accepted: "yes" } },
    { ...validResponse, data: { ...validResponse.data, reply: "" } },
    { ...validResponse, data: { ...validResponse.data, createdAt: "bad" } },
    { ...validResponse, data: { ...validResponse.data, historySaved: "no" } },
    { ...validResponse, data: { ...validResponse.data, token: "leak" } },
    { ...validResponse, data: { ...validResponse.data, permissions: {} } },
  ];
  for (const candidate of invalidResponses) {
    assert.equal(validateExtensionResponse(candidate), false, `should reject ${JSON.stringify(candidate)}`);
  }
});
