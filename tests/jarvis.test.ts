import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildJarvisPageContext,
  JARVIS_PROTOCOL_VERSION,
  normalizeJarvisBaseUrl,
  validateChatMessage,
  validateJarvisChatResponse,
  validateJarvisHealthResponse,
  validateJarvisPageContext,
  validateJarvisResearchSources,
  validateJarvisToken,
  validateResearchTopic,
} from "../src/communication/jarvis-contract";
import {
  createJarvisService,
  JarvisServiceError,
  pageContextForJarvis,
} from "../src/background/jarvis-service";
import { cloneDefaultSettings, STORAGE_KEYS } from "../src/shared/settings";
import { createBackgroundFake, sampleContext } from "./helpers/fakes";

interface FetchCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function healthOk(model: string | null = "local-model"): Response {
  return jsonResponse({
    protocolVersion: JARVIS_PROTOCOL_VERSION,
    service: "jarvis",
    status: "ok",
    model,
  });
}

function chatOk(conversationId: string, reply = "Answer from JARVIS."): Response {
  return jsonResponse({
    protocolVersion: JARVIS_PROTOCOL_VERSION,
    conversationId,
    reply,
    createdAt: "2026-12-24T12:00:00.000Z",
  });
}

function configureStoredConnection(
  fake: ReturnType<typeof createBackgroundFake>,
  baseUrl = "http://127.0.0.1:8765",
  token = "bridge-token-123",
): void {
  const settings = cloneDefaultSettings();
  settings.jarvis.baseUrl = baseUrl;
  fake.local.data.set(STORAGE_KEYS.settings, settings);
  fake.session.data.set(STORAGE_KEYS.jarvisToken, token);
}

test("bridge URL validation allows only plain loopback origins with a port", () => {
  assert.deepEqual(normalizeJarvisBaseUrl("http://127.0.0.1:8765/"), {
    ok: true,
    baseUrl: "http://127.0.0.1:8765",
  });
  assert.deepEqual(normalizeJarvisBaseUrl(" http://localhost:9000 "), {
    ok: true,
    baseUrl: "http://localhost:9000",
  });
  for (const value of [
    "https://127.0.0.1:8765",
    "http://example.com:8765",
    "http://192.168.1.5:8765",
    "http://user:pass@127.0.0.1:8765",
    "http://127.0.0.1:8765/api",
    "http://127.0.0.1:8765?x=1",
    "http://127.0.0.1:8765#frag",
    "http://127.0.0.1",
    "not a url",
    "",
    null,
    42,
  ]) {
    const result = normalizeJarvisBaseUrl(value);
    assert.equal(result.ok, false, `should reject ${String(value)}`);
  }
});

test("token and chat message validation enforce bounds and safe characters", () => {
  assert.equal(validateJarvisToken("abc_DEF-123.~+/=").ok, true);
  for (const value of ["", "has space", "line\nbreak", "x".repeat(4097), null]) {
    assert.equal(validateJarvisToken(value).ok, false);
  }
  const cleaned = validateChatMessage("  Hello\r\nworld\u0000  ");
  assert.equal(cleaned.ok, true);
  if (cleaned.ok) assert.equal(cleaned.message, "Hello\nworld");
  assert.equal(validateChatMessage("   ").ok, false);
  assert.equal(validateChatMessage("x".repeat(4001)).ok, false);
  assert.equal(validateChatMessage("x".repeat(4000)).ok, true);
  const topic = validateResearchTopic("  Compare\r\nthese tabs\u0000  ");
  assert.equal(topic.ok, true);
  if (topic.ok) assert.equal(topic.topic, "Compare\nthese tabs");
  assert.equal(validateResearchTopic("   ").ok, false);
  assert.equal(validateResearchTopic("x".repeat(2001)).ok, false);
  assert.equal(validateResearchTopic("x".repeat(2000)).ok, true);
});

test("page context built for JARVIS strips URL secrets and bounds text", () => {
  const record = sampleContext({
    pageText: "  Visible page text\n\nwith   spaces  ",
    selectionText: "chosen words",
    url: "https://example.com/docs?token=SECRET&safe=1#frag",
  });
  const context = buildJarvisPageContext(record);
  assert.ok(context);
  assert.equal(context?.url, "https://example.com/docs?safe=1");
  assert.equal(context?.pageText, "Visible page text\n\nwith spaces");
  assert.equal(context?.selectionText, "chosen words");
  assert.equal(validateJarvisPageContext(context), true);
  assert.equal(pageContextForJarvis(record)?.url, context?.url);

  const bounded = buildJarvisPageContext(
    sampleContext({ pageText: "z".repeat(8000), selectionText: "s".repeat(2000) }),
  );
  assert.equal(bounded?.pageText?.length, 8000);
  assert.equal(bounded?.selectionText?.length, 2000);

  const huge = sampleContext({ pageText: "z".repeat(9000), selectionText: "s".repeat(2500) });
  assert.equal(buildJarvisPageContext(huge), null);

  assert.equal(buildJarvisPageContext(sampleContext({ url: "javascript:alert(1)" })), null);
  assert.equal(
    validateJarvisPageContext({
      pageTitle: "x",
      url: "https://example.com/",
      selectionText: null,
      pageText: null,
      extra: true,
    }),
    false,
  );
  assert.equal(
    validateJarvisPageContext({
      pageTitle: "x",
      url: "https://example.com/",
      selectionText: null,
      pageText: "x".repeat(8001),
    }),
    false,
  );
  assert.equal(
    validateJarvisPageContext({
      pageTitle: "x",
      url: "file:///etc/passwd",
      selectionText: null,
      pageText: null,
    }),
    false,
  );
  const source = {
    pageTitle: "Example",
    url: "https://example.com/",
    selectionText: null,
    pageText: "Visible",
  };
  assert.equal(validateJarvisResearchSources([source]), true);
  assert.equal(validateJarvisResearchSources([source, source, source]), true);
  assert.equal(validateJarvisResearchSources([]), false);
  assert.equal(validateJarvisResearchSources([source, source, source, source]), false);
  assert.equal(validateJarvisResearchSources([{ ...source, url: "javascript:alert(1)" }]), false);
  assert.equal(validateJarvisResearchSources(null), false);
});

test("bridge health and chat responses are validated strictly", () => {
  assert.equal(
    validateJarvisHealthResponse({
      protocolVersion: 1,
      service: "jarvis",
      status: "ok",
      model: null,
    }),
    true,
  );
  assert.equal(
    validateJarvisHealthResponse({
      protocolVersion: 1,
      service: "jarvis",
      status: "ok",
      model: null,
      extra: true,
    }),
    false,
  );
  assert.equal(
    validateJarvisHealthResponse({
      protocolVersion: 2,
      service: "jarvis",
      status: "ok",
      model: null,
    }),
    false,
  );

  const good = validateJarvisChatResponse(
    {
      protocolVersion: 1,
      conversationId: "conv-test-0001",
      reply: " Hello\nworld ",
      createdAt: "2026-12-24T12:00:00.000Z",
    },
    "conv-test-0001",
  );
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.response.reply, "Hello\nworld");
  for (const [value, expectedId] of [
    [{ protocolVersion: 1, conversationId: "conv-other-0001", reply: "x", createdAt: "2026-12-24T12:00:00.000Z" }, "conv-test-0001"],
    [{ protocolVersion: 1, conversationId: "conv-test-0001", reply: "   ", createdAt: "2026-12-24T12:00:00.000Z" }, "conv-test-0001"],
    [{ protocolVersion: 1, conversationId: "conv-test-0001", reply: "x", createdAt: "bad-date" }, "conv-test-0001"],
    [{ protocolVersion: 1, conversationId: "conv-test-0001", reply: "x", createdAt: "2026-12-24T12:00:00.000Z", token: "leak" }, "conv-test-0001"],
    [null, "conv-test-0001"],
  ] as Array<[unknown, string]>) {
    assert.equal(validateJarvisChatResponse(value, expectedId).ok, false);
  }
});

test("JARVIS status handles missing configuration and permission before network access", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.jarvisGranted = false;
  let fetchCalls = 0;
  const service = createJarvisService(fake.api, fake.logger, {
    fetchImpl: async () => {
      fetchCalls += 1;
      return healthOk();
    },
  });

  const initial = await service.getStatus();
  assert.equal(initial.status.state, "not_configured");
  assert.equal(initial.baseUrl, null);
  assert.equal(initial.hasToken, false);
  assert.equal(initial.localAccessGranted, false);

  configureStoredConnection(fake);
  const permission = await service.checkConnection();
  assert.equal(permission.status.label, "Permission needed");
  assert.equal(permission.status.state, "not_configured");
  assert.equal(fetchCalls, 0);

  fake.permissionsState.jarvisGranted = true;
  fake.session.data.delete(STORAGE_KEYS.jarvisToken);
  const noToken = await service.checkConnection();
  assert.equal(noToken.status.label, "Not configured");
  assert.equal(noToken.status.detail, "Add the JARVIS bridge token in Settings.");
  assert.equal(fetchCalls, 0);
});

test("saving a connection validates input, stores the token only in session storage and checks health", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.jarvisGranted = true;
  const calls: FetchCall[] = [];
  const service = createJarvisService(fake.api, fake.logger, {
    now: () => new Date("2026-12-24T12:00:00.000Z"),
    fetchImpl: async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      return healthOk("local-model");
    },
  });

  await assert.rejects(
    () =>
      service.saveConnection({
        baseUrl: "https://example.com:8765",
        token: "bridge-token-123",
      }),
    (error: unknown) =>
      error instanceof JarvisServiceError &&
      error.extensionCode === "JARVIS_INVALID_REQUEST",
  );
  assert.equal(fake.local.data.has(STORAGE_KEYS.settings), false);
  assert.equal(fake.session.data.has(STORAGE_KEYS.jarvisToken), false);

  await assert.rejects(
    () =>
      service.saveConnection({
        baseUrl: "http://127.0.0.1:8765",
        token: "bad token with spaces",
      }),
    (error: unknown) =>
      error instanceof JarvisServiceError &&
      error.extensionCode === "JARVIS_INVALID_REQUEST",
  );

  const status = await service.saveConnection({
    baseUrl: "http://127.0.0.1:8765/",
    token: "bridge-token-123",
  });
  assert.equal(status.baseUrl, "http://127.0.0.1:8765");
  assert.equal(status.hasToken, true);
  assert.equal(status.localAccessGranted, true);
  assert.equal(status.status.state, "connected");
  assert.equal(status.status.label, "Connected");
  assert.equal(status.status.detail, "Bridge ready (local-model).");
  assert.ok(status.status.checkedAt);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "http://127.0.0.1:8765/api/wt/v1/health");
  assert.equal(calls[0]?.init.method, "GET");
  const headers = calls[0]?.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer bridge-token-123");
  assert.equal(headers.Accept, "application/json");

  const settingsJson = JSON.stringify(
    fake.local.data.get(STORAGE_KEYS.settings),
  );
  assert.doesNotMatch(settingsJson, /bridge-token-123|token/i);
  assert.equal(
    fake.session.data.get(STORAGE_KEYS.jarvisToken),
    "bridge-token-123",
  );
  const logText = fake.logs.map((entry) => entry.message).join("\n");
  assert.doesNotMatch(logText, /bridge-token-123/);
  assert.ok(logText.includes("JARVIS bridge settings saved"));
  assert.ok(logText.includes("JARVIS connection check: connected"));
});

test("connection checks map authentication, service, invalid and timeout failures", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.jarvisGranted = true;
  configureStoredConnection(fake);
  let mode: "401" | "network" | "invalid" | "model" | "timeout" | "404" = "401";
  const service = createJarvisService(fake.api, fake.logger, {
    healthTimeoutMs: 15,
    fetchImpl: async (_input, init) => {
      if (mode === "401") return jsonResponse({ error: { code: "auth", message: "no" } }, 401);
      if (mode === "404") return jsonResponse({}, 404);
      if (mode === "network") throw new Error("connect ECONNREFUSED");
      if (mode === "invalid") return jsonResponse({ ok: true });
      if (mode === "model") {
        return jsonResponse(
          { error: { code: "model_unavailable", message: "No model is loaded." } },
          503,
        );
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    },
  });

  const auth = await service.checkConnection();
  assert.equal(auth.status.state, "authentication_failed");
  assert.equal(auth.status.label, "Authentication failed");

  mode = "404";
  const missing = await service.checkConnection();
  assert.equal(missing.status.label, "Bridge not available");

  mode = "network";
  const network = await service.checkConnection();
  assert.equal(network.status.state, "service_unavailable");
  assert.equal(network.status.detail, "Cannot reach the local JARVIS bridge.");

  mode = "invalid";
  const invalid = await service.checkConnection();
  assert.equal(invalid.status.label, "Invalid response");
  assert.equal(invalid.status.detail, "The JARVIS bridge returned an invalid health response.");

  mode = "model";
  const model = await service.checkConnection();
  assert.equal(model.status.state, "model_unavailable");
  assert.equal(model.status.detail, "No model is loaded.");

  mode = "timeout";
  const timeout = await service.checkConnection();
  assert.equal(timeout.status.state, "service_unavailable");
  assert.equal(timeout.status.detail, "The local JARVIS bridge did not respond in time.");
});

test("chat sends context to the bridge and maps errors without leaking secrets", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.jarvisGranted = true;
  configureStoredConnection(fake);
  const calls: FetchCall[] = [];
  let chatMode: "ok" | "401" | "model" | "mismatch" | "server-error" | "bad-json" = "ok";
  const service = createJarvisService(fake.api, fake.logger, {
    fetchImpl: async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      if (String(input).endsWith("/health")) return healthOk();
      if (chatMode === "401") return jsonResponse({ error: { code: "auth" } }, 401);
      if (chatMode === "model") {
        return jsonResponse(
          { error: { code: "model_unavailable", message: "Load a model first." } },
          503,
        );
      }
      if (chatMode === "mismatch") return chatOk("conv-other-0001");
      if (chatMode === "server-error") {
        return jsonResponse(
          {
            error: {
              code: "bad_request",
              message: "Request failed for bridge-token-123 Bearer bridge-token-123",
            },
          },
          400,
        );
      }
      if (chatMode === "bad-json") return new Response("not json", { status: 200 });
      return chatOk("conv-test-0001", "Reply with **plain text**.");
    },
  });

  const context = buildJarvisPageContext(
    sampleContext({
      pageText: "Visible page body text.",
      selectionText: "selected words",
    }),
  );
  const result = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "  What does this page say?  ",
    context,
    extensionVersion: "0.2.0",
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.response.reply, "Reply with **plain text**.");
    assert.equal(result.response.conversationId, "conv-test-0001");
  }
  const chatCall = calls.find((call) => call.url.endsWith("/api/wt/v1/chat"));
  assert.ok(chatCall);
  assert.equal(chatCall?.init.method, "POST");
  const headers = chatCall?.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer bridge-token-123");
  assert.equal(headers["Content-Type"], "application/json");
  const body = JSON.parse(String(chatCall?.init.body)) as Record<string, any>;
  assert.equal(body.protocolVersion, 1);
  assert.equal(body.conversationId, "conv-test-0001");
  assert.equal(body.message, "What does this page say?");
  assert.deepEqual(body.client, { name: "WTJSE", version: "0.2.0" });
  assert.equal(body.context.pageText, "Visible page body text.");
  assert.equal(body.context.selectionText, "selected words");
  assert.equal(body.context.url, "https://example.com/docs");

  const logs = fake.logs.map((entry) => entry.message).join("\n");
  assert.doesNotMatch(logs, /bridge-token-123|What does this page say|Visible page body/);

  chatMode = "401";
  const authFailure = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "Hello",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(authFailure.ok, false);
  if (!authFailure.ok) {
    assert.equal(authFailure.code, "JARVIS_AUTHENTICATION_FAILED");
    assert.equal(authFailure.error, "JARVIS rejected the bridge token.");
  }

  chatMode = "model";
  const modelFailure = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "Hello",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(modelFailure.ok, false);
  if (!modelFailure.ok) {
    assert.equal(modelFailure.code, "JARVIS_MODEL_UNAVAILABLE");
    assert.equal(modelFailure.error, "Load a model first.");
  }

  chatMode = "mismatch";
  const mismatch = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "Hello",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.equal(mismatch.code, "JARVIS_INVALID_RESPONSE");

  chatMode = "server-error";
  const serverError = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "Hello",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(serverError.ok, false);
  if (!serverError.ok) {
    assert.equal(serverError.code, "JARVIS_UNAVAILABLE");
    assert.doesNotMatch(serverError.error, /bridge-token-123/);
    assert.match(serverError.error, /redacted/);
  }

  chatMode = "bad-json";
  const badJson = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "Hello",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(badJson.ok, false);
  if (!badJson.ok) assert.equal(badJson.code, "JARVIS_INVALID_RESPONSE");
});

test("chat reports not configured and permission errors without sending network traffic", async () => {
  const fake = createBackgroundFake();
  let fetchCalls = 0;
  const service = createJarvisService(fake.api, fake.logger, {
    fetchImpl: async () => {
      fetchCalls += 1;
      return healthOk();
    },
  });
  const notConfigured = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "Hello",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(notConfigured.ok, false);
  if (!notConfigured.ok) assert.equal(notConfigured.code, "JARVIS_NOT_CONFIGURED");

  configureStoredConnection(fake);
  fake.permissionsState.jarvisGranted = false;
  const permission = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "Hello",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(permission.ok, false);
  if (!permission.ok) assert.equal(permission.code, "JARVIS_PERMISSION_REQUIRED");
  assert.equal(fetchCalls, 0);

  const invalid = await service.sendChat({
    conversationId: "conv-test-0001",
    message: "   ",
    context: null,
    extensionVersion: "0.2.0",
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, "JARVIS_INVALID_REQUEST");
});

test("research sends multi-tab sources to the bridge and enforces configuration and validation", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.jarvisGranted = true;
  configureStoredConnection(fake);
  const calls: FetchCall[] = [];
  let researchMode: "ok" | "401" | "mismatch" | "invalid-json" = "ok";
  const service = createJarvisService(fake.api, fake.logger, {
    fetchImpl: async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      if (researchMode === "401") return jsonResponse({ error: { code: "auth" } }, 401);
      if (researchMode === "mismatch") return chatOk("res-other-0001");
      if (researchMode === "invalid-json") return new Response("not json", { status: 200 });
      return chatOk("res-test-0001", "Research reply from JARVIS.");
    },
  });
  const sources = [
    buildJarvisPageContext(sampleContext({ pageText: "First visible text." })),
    buildJarvisPageContext(
      sampleContext({
        recordId: "ctx-test-0002",
        pageTitle: "Second page",
        url: "https://example.com/second",
        pageText: "Second visible text.",
        selectionText: null,
        tab: {
          ...sampleContext().tab,
          tabId: 8,
          title: "Second page",
          url: "https://example.com/second",
        },
      }),
    ),
  ].filter((source): source is NonNullable<typeof source> => source !== null);

  const result = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "  Compare these tabs  ",
    sources,
    extensionVersion: "0.3.0",
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.response.reply, "Research reply from JARVIS.");
    assert.equal(result.response.conversationId, "res-test-0001");
  }
  const call = calls.find((item) => item.url.endsWith("/api/wt/v1/research"));
  assert.ok(call);
  assert.equal(call?.init.method, "POST");
  const headers = call?.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer bridge-token-123");
  assert.equal(headers["Content-Type"], "application/json");
  const body = JSON.parse(String(call?.init.body)) as Record<string, any>;
  assert.equal(body.protocolVersion, 1);
  assert.equal(body.conversationId, "res-test-0001");
  assert.equal(body.topic, "Compare these tabs");
  assert.equal(body.sources.length, 2);
  assert.equal(body.sources[0].pageText, "First visible text.");
  assert.equal(body.sources[1].url, "https://example.com/second");
  assert.deepEqual(body.client, { name: "WTJSE", version: "0.3.0" });
  const logs = fake.logs.map((entry) => entry.message).join("\n");
  assert.doesNotMatch(logs, /bridge-token-123|Compare these tabs|First visible text/);

  researchMode = "401";
  const authFailure = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "Compare",
    sources,
    extensionVersion: "0.3.0",
  });
  assert.equal(authFailure.ok, false);
  if (!authFailure.ok) assert.equal(authFailure.code, "JARVIS_AUTHENTICATION_FAILED");

  researchMode = "mismatch";
  const mismatch = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "Compare",
    sources,
    extensionVersion: "0.3.0",
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.equal(mismatch.code, "JARVIS_INVALID_RESPONSE");

  researchMode = "invalid-json";
  const badJson = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "Compare",
    sources,
    extensionVersion: "0.3.0",
  });
  assert.equal(badJson.ok, false);
  if (!badJson.ok) assert.equal(badJson.code, "JARVIS_INVALID_RESPONSE");

  const callsBefore = calls.length;
  const invalidTopic = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "   ",
    sources,
    extensionVersion: "0.3.0",
  });
  assert.equal(invalidTopic.ok, false);
  if (!invalidTopic.ok) assert.equal(invalidTopic.code, "JARVIS_INVALID_REQUEST");
  const invalidSources = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "Compare",
    sources: [],
    extensionVersion: "0.3.0",
  });
  assert.equal(invalidSources.ok, false);
  if (!invalidSources.ok) assert.equal(invalidSources.code, "JARVIS_INVALID_REQUEST");
  assert.equal(calls.length, callsBefore);
});

test("research reports missing configuration and permission without network traffic", async () => {
  const fake = createBackgroundFake();
  let fetchCalls = 0;
  const service = createJarvisService(fake.api, fake.logger, {
    fetchImpl: async () => {
      fetchCalls += 1;
      return healthOk();
    },
  });
  const sources = [
    buildJarvisPageContext(sampleContext()),
  ].filter((source): source is NonNullable<typeof source> => source !== null);
  const notConfigured = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "Compare",
    sources,
    extensionVersion: "0.3.0",
  });
  assert.equal(notConfigured.ok, false);
  if (!notConfigured.ok) assert.equal(notConfigured.code, "JARVIS_NOT_CONFIGURED");

  configureStoredConnection(fake);
  fake.permissionsState.jarvisGranted = false;
  const permission = await service.sendResearch({
    conversationId: "res-test-0001",
    topic: "Compare",
    sources,
    extensionVersion: "0.3.0",
  });
  assert.equal(permission.ok, false);
  if (!permission.ok) assert.equal(permission.code, "JARVIS_PERMISSION_REQUIRED");
  assert.equal(fetchCalls, 0);
});

test("clearing the token removes it from session storage and resets status", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.jarvisGranted = true;
  configureStoredConnection(fake);
  const service = createJarvisService(fake.api, fake.logger, {
    fetchImpl: async () => healthOk(),
  });
  await service.saveConnection({ baseUrl: "http://127.0.0.1:8765", token: "bridge-token-123" });
  assert.equal(fake.session.data.has(STORAGE_KEYS.jarvisToken), true);
  const status = await service.clearToken();
  assert.equal(status.hasToken, false);
  assert.equal(status.status.label, "Not configured");
  assert.equal(fake.session.data.has(STORAGE_KEYS.jarvisToken), false);
  assert.doesNotMatch(JSON.stringify(fake.logs), /bridge-token-123/);
});
