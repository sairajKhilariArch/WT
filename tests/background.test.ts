import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBackgroundController,
  type BackgroundController,
} from "../src/background/background-controller";
import {
  buildJarvisPageContext,
  JARVIS_PROTOCOL_VERSION,
} from "../src/communication/jarvis-contract";
import {
  createExtensionRequest,
  validateExtensionResponse,
  type ExtensionRequest,
  type ExtensionResponse,
  type MessageSenderLike,
} from "../src/communication/messages";
import { STORAGE_KEYS } from "../src/shared/settings";
import {
  createBackgroundFake,
  RUNTIME_ID,
  sampleContext,
} from "./helpers/fakes";

const TRUSTED_SENDER: MessageSenderLike = {
  id: RUNTIME_ID,
  url: `chrome-extension://${RUNTIME_ID}/sidepanel/sidepanel.html`,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function send(
  controller: BackgroundController,
  request: ExtensionRequest,
  sender: MessageSenderLike = TRUSTED_SENDER,
): Promise<ExtensionResponse> {
  const response = await controller.handleMessage(request, sender);
  assert.equal(validateExtensionResponse(response), true, JSON.stringify(response));
  return response;
}

test("background controller routes settings, JARVIS bridge and local history messages", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.siteGranted = true;
  fake.permissionsState.jarvisGranted = true;
  fake.tabsState.queryResult = [
    {
      id: 7,
      windowId: 2,
      title: "Example page",
      url: "https://example.com/docs?token=SECRET&safe=1",
      favIconUrl: "https://example.com/icon.png?key=SECRET_KEY",
      active: true,
      pinned: false,
      incognito: false,
    },
  ];
  fake.tabsState.sendResponse = {
    schemaVersion: 1,
    title: "Example page",
    url: "https://example.com/docs?token=SECRET&safe=1",
    selectionText: "chosen words",
    pageText: "Visible page body text without forms.",
  };

  let chatStatus: 200 | 401 | 503 = 200;
  const fetchCalls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, init: init ?? {} });
    if (url.endsWith("/health")) {
      return jsonResponse({
        protocolVersion: JARVIS_PROTOCOL_VERSION,
        service: "jarvis",
        status: "ok",
        model: "local-model",
      });
    }
    if (chatStatus === 401) return jsonResponse({ error: { code: "auth" } }, 401);
    if (chatStatus === 503) {
      return jsonResponse(
        { error: { code: "model_unavailable", message: "Load a model first." } },
        503,
      );
    }
    const body = JSON.parse(String(init?.body)) as { conversationId: string };
    return jsonResponse({
      protocolVersion: JARVIS_PROTOCOL_VERSION,
      conversationId: body.conversationId,
      reply: "Answer from the local mock bridge.",
      createdAt: "2026-12-24T12:00:00.000Z",
    });
  };
  const controller = createBackgroundController(fake.api, fake.logger, {
    fetchImpl,
    now: () => new Date("2026-12-24T12:00:00.000Z"),
  });
  await controller.initialize();

  const initialSettings = await send(
    controller,
    createExtensionRequest("GET_SETTINGS", "req-settings-01"),
  );
  assert.equal(initialSettings.ok, true);
  if (initialSettings.ok && initialSettings.type === "SETTINGS") {
    assert.equal(initialSettings.data.jarvis.baseUrl, null);
    assert.equal(initialSettings.data.privacy.storeConversationHistory, false);
    assert.doesNotMatch(JSON.stringify(initialSettings), /token|password|secret/i);
  }

  const updated = await send(
    controller,
    createExtensionRequest(
      "UPDATE_SETTINGS",
      { storeConversationHistory: true },
      "req-settings-02",
    ),
  );
  assert.equal(updated.ok, true);
  if (updated.ok && updated.type === "SETTINGS") {
    assert.equal(updated.data.privacy.storeConversationHistory, true);
    assert.equal(updated.data.privacy.collectPageText, false);
    assert.equal(updated.data.privacy.sendAutomatically, false);
  }

  const saved = await send(
    controller,
    createExtensionRequest(
      "SAVE_JARVIS_CONNECTION",
      { baseUrl: "http://127.0.0.1:8765/", token: "bridge-token-123" },
      "req-jarvis-01",
    ),
  );
  assert.equal(saved.ok, true);
  if (saved.ok && saved.type === "JARVIS_STATUS") {
    assert.equal(saved.data.baseUrl, "http://127.0.0.1:8765");
    assert.equal(saved.data.hasToken, true);
    assert.equal(saved.data.localAccessGranted, true);
    assert.equal(saved.data.status.state, "connected");
    assert.equal(saved.data.status.label, "Connected");
  } else {
    assert.fail("expected JARVIS_STATUS");
  }
  assert.doesNotMatch(
    JSON.stringify(fake.local.data.get(STORAGE_KEYS.settings)),
    /bridge-token-123|token/i,
  );
  assert.equal(fake.session.data.get(STORAGE_KEYS.jarvisToken), "bridge-token-123");
  const healthCall = fetchCalls.find((call) => call.url.endsWith("/api/wt/v1/health"));
  assert.equal(healthCall?.url, "http://127.0.0.1:8765/api/wt/v1/health");
  assert.equal(
    (healthCall?.init.headers as Record<string, string>).Authorization,
    "Bearer bridge-token-123",
  );

  const statusResponse = await send(
    controller,
    createExtensionRequest("GET_JARVIS_STATUS", "req-jarvis-02"),
  );
  assert.equal(statusResponse.ok, true);
  if (statusResponse.ok && statusResponse.type === "JARVIS_STATUS") {
    assert.equal(statusResponse.data.status.state, "connected");
    assert.equal(statusResponse.data.hasToken, true);
    assert.equal("token" in statusResponse.data, false);
  }

  const context = buildJarvisPageContext(
    sampleContext({
      pageText: "Visible page body text without forms.",
      selectionText: "chosen words",
    }),
  );
  assert.ok(context);
  const chatRequest = createExtensionRequest(
    "SEND_JARVIS_MESSAGE",
    {
      conversationId: "conv-background-0001",
      message: "Summarize this page for me.",
      context,
    },
    "req-chat-0001",
  );
  const chatResponse = await send(controller, chatRequest);
  assert.equal(chatResponse.ok, true);
  if (chatResponse.ok && chatResponse.type === "JARVIS_CHAT") {
    assert.equal(chatResponse.data.conversationId, "conv-background-0001");
    assert.equal(chatResponse.data.reply, "Answer from the local mock bridge.");
    assert.equal(chatResponse.data.historySaved, true);
  } else {
    assert.fail("expected JARVIS_CHAT");
  }
  const chatCall = fetchCalls.find((call) => call.url.endsWith("/api/wt/v1/chat"));
  assert.ok(chatCall);
  const chatBody = JSON.parse(String(chatCall?.init.body)) as Record<string, any>;
  assert.equal(chatBody.protocolVersion, 1);
  assert.equal(chatBody.message, "Summarize this page for me.");
  assert.equal(chatBody.context.pageText, "Visible page body text without forms.");
  assert.equal(chatBody.context.url, "https://example.com/docs");
  assert.deepEqual(chatBody.client, { name: "WTJSE", version: "1.2.3" });

  const savedConversation = await send(
    controller,
    createExtensionRequest(
      "GET_CONVERSATION",
      { conversationId: "conv-background-0001" },
      "req-conv-0001",
    ),
  );
  assert.equal(savedConversation.ok, true);
  if (savedConversation.ok && savedConversation.type === "CONVERSATION") {
    assert.equal(savedConversation.data.messageCount, 2);
    assert.equal(savedConversation.data.messages[0]?.text, "Summarize this page for me.");
    assert.equal(savedConversation.data.messages[1]?.role, "assistant");
  } else {
    assert.fail("expected CONVERSATION");
  }
  const storedHistory = JSON.stringify(
    fake.local.data.get(STORAGE_KEYS.conversations),
  );
  assert.doesNotMatch(
    storedHistory,
    /Visible page body text|chosen words|https:\/\/example\.com|formValues|token/i,
  );

  await send(
    controller,
    createExtensionRequest(
      "UPDATE_SETTINGS",
      { storeConversationHistory: false },
      "req-settings-03",
    ),
  );
  const unsavedChat = await send(
    controller,
    createExtensionRequest(
      "SEND_JARVIS_MESSAGE",
      {
        conversationId: "conv-background-0002",
        message: "Second question",
        context: null,
      },
      "req-chat-0002",
    ),
  );
  assert.equal(unsavedChat.ok, true);
  if (unsavedChat.ok && unsavedChat.type === "JARVIS_CHAT") {
    assert.equal(unsavedChat.data.historySaved, false);
  }
  const missingConversation = await send(
    controller,
    createExtensionRequest(
      "GET_CONVERSATION",
      { conversationId: "conv-background-0002" },
      "req-conv-0002",
    ),
  );
  assert.equal(missingConversation.ok, false);
  if (!missingConversation.ok) assert.equal(missingConversation.code, "NOT_FOUND");

  const list = await send(
    controller,
    createExtensionRequest("LIST_CONVERSATIONS", "req-conv-0003"),
  );
  assert.equal(list.ok, true);
  if (list.ok && list.type === "CONVERSATION_LIST") {
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0]?.id, "conv-background-0001");
  }

  const deleted = await send(
    controller,
    createExtensionRequest(
      "DELETE_CONVERSATION",
      { conversationId: "conv-background-0001" },
      "req-conv-0004",
    ),
  );
  assert.equal(deleted.ok, true);
  if (deleted.ok && deleted.type === "CONVERSATION_DELETED") {
    assert.equal(deleted.data.deleted, true);
  }
  const cleared = await send(
    controller,
    createExtensionRequest("CLEAR_CONVERSATIONS", "req-conv-0005"),
  );
  assert.equal(cleared.ok, true);
  if (cleared.ok && cleared.type === "CONVERSATIONS_CLEARED") {
    assert.equal(cleared.data.cleared, 0);
  }

  chatStatus = 401;
  const authFailure = await send(
    controller,
    createExtensionRequest(
      "SEND_JARVIS_MESSAGE",
      {
        conversationId: "conv-background-0003",
        message: "Will fail auth",
        context: null,
      },
      "req-chat-0003",
    ),
  );
  assert.equal(authFailure.ok, false);
  if (!authFailure.ok) {
    assert.equal(authFailure.code, "JARVIS_AUTHENTICATION_FAILED");
  }
  chatStatus = 503;
  const modelFailure = await send(
    controller,
    createExtensionRequest(
      "SEND_JARVIS_MESSAGE",
      {
        conversationId: "conv-background-0004",
        message: "Will fail model",
        context: null,
      },
      "req-chat-0004",
    ),
  );
  assert.equal(modelFailure.ok, false);
  if (!modelFailure.ok) {
    assert.equal(modelFailure.code, "JARVIS_MODEL_UNAVAILABLE");
  }

  const logText = fake.logs.map((entry) => entry.message).join("\n");
  assert.doesNotMatch(
    logText,
    /bridge-token-123|Summarize this page|Visible page body|Second question|Will fail/,
  );
});

test("background controller extracts filtered page context only on explicit request", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.siteGranted = true;
  fake.tabsState.queryResult = [
    {
      id: 7,
      windowId: 2,
      title: "Example page",
      url: "https://example.com/docs?token=SECRET",
      active: true,
      pinned: false,
      incognito: false,
    },
  ];
  fake.tabsState.sendResponse = {
    schemaVersion: 1,
    title: "Example page",
    url: "https://example.com/docs?token=SECRET",
    selectionText: "",
    pageText: "Only visible body text.",
  };
  const controller = createBackgroundController(fake.api, fake.logger);
  await controller.initialize();
  const localKeysBefore = [...fake.local.data.keys()].sort();

  const page = await send(
    controller,
    createExtensionRequest("EXTRACT_ACTIVE_PAGE", "req-extract-001"),
  );
  assert.equal(page.ok, true);
  if (page.ok && page.type === "PAGE_CONTEXT") {
    assert.equal(page.data.url, "https://example.com/docs");
    assert.equal(page.data.pageText, "Only visible body text.");
    assert.equal(page.data.selectionText, null);
    assert.equal(page.data.privacy.filtered, true);
  } else {
    assert.fail("expected PAGE_CONTEXT");
  }
  assert.deepEqual([...fake.local.data.keys()].sort(), localKeysBefore);
  assert.equal(fake.session.data.has(STORAGE_KEYS.pendingPageContext), false);
  assert.deepEqual(fake.tabsState.injectedFiles, [["content/content-script.js"]]);

  fake.permissionsState.siteGranted = false;
  const denied = await send(
    controller,
    createExtensionRequest("EXTRACT_ACTIVE_PAGE", "req-extract-002"),
  );
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.code, "SITE_ACCESS_NOT_GRANTED");

  fake.permissionsState.siteGranted = true;
  fake.tabsState.injectError = new Error("blocked");
  const blocked = await send(
    controller,
    createExtensionRequest("EXTRACT_ACTIVE_PAGE", "req-extract-003"),
  );
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.code, "EXTRACTION_FAILED");
});

test("background controller rejects untrusted senders and invalid message payloads", async () => {
  const fake = createBackgroundFake();
  const controller = createBackgroundController(fake.api, fake.logger);
  await controller.initialize();

  const untrustedSender: MessageSenderLike = {
    id: RUNTIME_ID,
    url: "https://example.com/page",
    tab: { id: 4, url: "https://example.com/page" },
  };
  const untrusted = await send(
    controller,
    createExtensionRequest(
      "SEND_JARVIS_MESSAGE",
      {
        conversationId: "conv-untrust-0001",
        message: "Hello",
        context: null,
      },
      "req-untrust-01",
    ),
    untrustedSender,
  );
  assert.equal(untrusted.ok, false);
  if (!untrusted.ok) assert.equal(untrusted.code, "UNTRUSTED_SENDER");

  const invalidPayload = await controller.handleMessage(
    {
      ...createExtensionRequest(
        "SEND_JARVIS_MESSAGE",
        {
          conversationId: "conv-invalid-0001",
          message: "Hello",
          context: null,
        },
        "req-invalid-01",
      ),
      payload: {
        conversationId: "bad id",
        message: "Hello",
        context: null,
      },
    },
    TRUSTED_SENDER,
  );
  assert.equal(validateExtensionResponse(invalidPayload), true);
  assert.equal(invalidPayload.ok, false);
  if (!invalidPayload.ok) assert.equal(invalidPayload.code, "INVALID_MESSAGE");

  const extraField = await controller.handleMessage(
    {
      ...createExtensionRequest(
        "UPDATE_SETTINGS",
        { storeConversationHistory: true },
        "req-invalid-02",
      ),
      payload: { storeConversationHistory: true, token: "leak" },
    },
    TRUSTED_SENDER,
  );
  assert.equal(extraField.ok, false);
  if (!extraField.ok) assert.equal(extraField.code, "INVALID_MESSAGE");

  const invalidAddress = await controller.handleMessage(
    {
      ...createExtensionRequest(
        "SAVE_JARVIS_CONNECTION",
        { baseUrl: "http://127.0.0.1:8765" },
        "req-invalid-03",
      ),
      payload: { baseUrl: "https://example.com", token: "bridge-token-123" },
    },
    TRUSTED_SENDER,
  );
  assert.equal(invalidAddress.ok, false);
  if (!invalidAddress.ok) assert.equal(invalidAddress.code, "INVALID_MESSAGE");

  fake.local.failGet = true;
  const storageError = await send(
    controller,
    createExtensionRequest("LIST_CONVERSATIONS", "req-storage-01"),
  );
  assert.equal(storageError.ok, false);
  if (!storageError.ok) assert.equal(storageError.code, "STORAGE_ERROR");
});
