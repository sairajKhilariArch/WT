import { test } from "node:test";
import assert from "node:assert/strict";
import { createLifecycleController } from "../src/background/lifecycle";
import {
  createExtensionRequest,
  validateExtensionResponse,
} from "../src/communication/messages";
import {
  DEFAULT_EXTENSION_SETTINGS,
  STORAGE_KEYS,
} from "../src/shared/settings";
import type { ExtensionSettings, LifecycleState } from "../src/shared/types";
import {
  createBackgroundFake,
  RUNTIME_ID,
  sampleLifecycle,
} from "./helpers/fakes";

const TRUSTED_SENDER = {
  id: RUNTIME_ID,
  url: `chrome-extension://${RUNTIME_ID}/popup/popup.html`,
};

test("service worker initialization records lifecycle state in storage", async () => {
  const fake = createBackgroundFake();
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();

  assert.equal(fake.installedListeners.length, 1);
  assert.equal(fake.startupListeners.length, 1);
  assert.equal(fake.messageListeners.length, 1);

  const state = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.equal(state.schemaVersion, 1);
  assert.ok(state.installId.length > 0);
  assert.equal(state.workerStarts, 1);
  assert.ok(state.workerStartedAt);
  assert.equal(state.version, "1.2.3");
  assert.equal(state.recentEvents.at(-1)?.type, "worker_started");
  assert.ok(fake.logs.some((entry) => entry.message.includes("[WTJSE] service worker started")));
});

test("install and update events persist metadata and privacy-first default settings", async () => {
  const fake = createBackgroundFake();
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();
  await controller.handleInstalled({ reason: "install" });

  const installed = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.equal(installed.lastInstalledReason, "install");
  assert.ok(installed.installedAt);
  assert.equal(installed.updatedAt, null);
  assert.equal(installed.recentEvents.at(-1)?.type, "installed");
  assert.equal(installed.lastError, null);

  const settings = fake.local.data.get(STORAGE_KEYS.settings) as ExtensionSettings;
  assert.deepEqual(settings, DEFAULT_EXTENSION_SETTINGS);
  assert.equal(settings.privacy.collectPageText, false);
  assert.equal(settings.privacy.collectSelection, false);
  assert.equal(settings.privacy.collectTabsMetadata, false);
  assert.equal(settings.privacy.sendAutomatically, false);
  assert.equal(settings.monitoring.enabled, false);
  assert.equal(settings.saarthi.enabled, false);
  assert.equal(settings.jarvis.baseUrl, null);
  assert.doesNotMatch(JSON.stringify(settings), /token|password|api_key|secret/i);

  const installId = installed.installId;
  const installedAt = installed.installedAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await controller.handleInstalled({ reason: "update", previousVersion: "1.0.0" });

  const updated = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.equal(updated.installId, installId);
  assert.equal(updated.installedAt, installedAt);
  assert.equal(updated.lastInstalledReason, "update");
  assert.ok(updated.updatedAt);
  assert.equal(updated.recentEvents.at(-1)?.type, "updated");
  assert.ok(fake.logs.some((entry) => entry.message.includes("extension installed")));
});

test("lifecycle state survives service worker suspension and restart", async () => {
  const fake = createBackgroundFake();
  const first = createLifecycleController(fake.api, fake.logger);
  await first.initialize();
  await first.handleInstalled({ reason: "install" });
  const firstState = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;

  const second = createLifecycleController(fake.api, fake.logger);
  await second.initialize();
  const secondState = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.equal(secondState.workerStarts, 2);
  assert.equal(secondState.installId, firstState.installId);
  assert.equal(secondState.installedAt, firstState.installedAt);
  assert.ok(
    secondState.recentEvents.filter((event) => event.type === "worker_started").length >= 2,
  );

  await second.handleStartup();
  const started = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.ok(started.lastStartedAt);
  assert.ok(started.recentEvents.some((event) => event.type === "startup"));
  assert.equal(started.installId, firstState.installId);
});

test("existing settings are not overwritten by install or startup defaults", async () => {
  const fake = createBackgroundFake();
  const custom = {
    ...DEFAULT_EXTENSION_SETTINGS,
    ui: { theme: "dark" as const, lastSidePanelPage: "history" as const },
    privacy: {
      collectPageText: false,
      collectSelection: true,
      collectTabsMetadata: false,
      sendAutomatically: false,
    },
  };
  fake.local.data.set(STORAGE_KEYS.settings, custom);
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();
  await controller.handleInstalled({ reason: "update" });
  await controller.handleStartup();
  assert.deepEqual(fake.local.data.get(STORAGE_KEYS.settings), custom);
});

test("trusted messages return validated PONG and lifecycle responses", async () => {
  const fake = createBackgroundFake();
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();
  await controller.handleInstalled({ reason: "install" });

  const pingRequest = createExtensionRequest("PING", "req-test-ping1");
  const pong = await controller.handleMessage(pingRequest, TRUSTED_SENDER);
  assert.equal(validateExtensionResponse(pong), true);
  assert.equal(pong.ok, true);
  if (pong.ok && pong.type === "PONG") {
    assert.equal(pong.requestId, "req-test-ping1");
    assert.equal(pong.data.extensionVersion, "1.2.3");
    assert.ok(pong.data.workerStartedAt);
  } else {
    assert.fail("expected PONG");
  }

  const statusRequest = createExtensionRequest("GET_LIFECYCLE_STATUS", "req-test-status1");
  const status = await controller.handleMessage(statusRequest, TRUSTED_SENDER);
  assert.equal(validateExtensionResponse(status), true);
  assert.equal(status.ok, true);
  if (status.ok && status.type === "LIFECYCLE_STATUS") {
    assert.equal(status.requestId, "req-test-status1");
    assert.equal(status.data.version, "1.2.3");
    assert.equal(status.data.workerStarts, 1);
    assert.ok(status.data.installedAt);
  } else {
    assert.fail("expected LIFECYCLE_STATUS");
  }
});

test("invalid messages and untrusted senders are rejected without state changes", async () => {
  const fake = createBackgroundFake();
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();
  await controller.handleInstalled({ reason: "install" });
  const before = JSON.stringify(fake.local.data.get(STORAGE_KEYS.lifecycle));

  const untrusted = await controller.handleMessage(
    createExtensionRequest("PING", "req-test-untrust1"),
    { id: RUNTIME_ID, url: "https://example.com/evil" },
  );
  assert.equal(untrusted.ok, false);
  if (!untrusted.ok) {
    assert.equal(untrusted.code, "UNTRUSTED_SENDER");
    assert.equal(untrusted.requestId, "req-test-untrust1");
  }

  const contentScript = await controller.handleMessage(
    createExtensionRequest("PING", "req-test-untrust2"),
    { id: RUNTIME_ID, tab: { id: 9 }, url: "https://example.com/page" },
  );
  assert.equal(contentScript.ok, false);
  if (!contentScript.ok) assert.equal(contentScript.code, "UNTRUSTED_SENDER");

  const otherExtension = await controller.handleMessage(
    createExtensionRequest("PING", "req-test-untrust3"),
    { id: "other-extension-id" },
  );
  assert.equal(otherExtension.ok, false);
  if (!otherExtension.ok) assert.equal(otherExtension.code, "UNTRUSTED_SENDER");

  const invalid = await controller.handleMessage(
    { ...createExtensionRequest("PING", "req-test-invalid1"), extra: true },
    TRUSTED_SENDER,
  );
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, "INVALID_MESSAGE");

  const nonObject = await controller.handleMessage("hello", TRUSTED_SENDER);
  assert.equal(nonObject.ok, false);
  if (!nonObject.ok) assert.equal(nonObject.code, "INVALID_MESSAGE");

  assert.equal(JSON.stringify(fake.local.data.get(STORAGE_KEYS.lifecycle)), before);
  assert.ok(fake.logs.some((entry) => entry.message.includes("untrusted sender")));
  assert.ok(fake.logs.some((entry) => entry.message.includes("invalid extension message")));
});

test("the registered onMessage listener replies asynchronously and returns true", async () => {
  const fake = createBackgroundFake();
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();
  const listener = fake.messageListeners[0];
  assert.ok(listener);

  const response = await new Promise<unknown>((resolve) => {
    const keepOpen = listener!(
      createExtensionRequest("GET_LIFECYCLE_STATUS", "req-test-listener1"),
      TRUSTED_SENDER,
      resolve,
    );
    assert.equal(keepOpen, true);
  });
  assert.equal(validateExtensionResponse(response), true);
  assert.equal((response as { ok: boolean }).ok, true);
});

test("error recording is bounded, redacts secrets and survives storage failure", async () => {
  const fake = createBackgroundFake();
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();
  await controller.recordError(
    new Error("Bearer super-secret-token-123 password=hunter2\nnext line"),
  );

  const state = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.ok(state.lastError);
  assert.doesNotMatch(state.lastError, /super-secret-token-123|hunter2/);
  assert.match(state.lastError, /Bearer \[redacted\]/);
  assert.match(state.lastError, /password=\[redacted\]/);
  const errorLogs = fake.logs.filter((entry) => entry.level === "error");
  assert.ok(errorLogs.length > 0);
  for (const entry of errorLogs) {
    assert.doesNotMatch(entry.message, /super-secret-token-123|hunter2/);
  }

  for (let index = 0; index < 25; index += 1) {
    await controller.recordError(`bounded error ${index}`);
  }
  const bounded = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.equal(bounded.recentEvents.length, 20);
  assert.equal(bounded.recentEvents.at(-1)?.detail, "bounded error 24");

  fake.local.failSet = true;
  await controller.recordError("storage is unavailable");
  assert.ok(
    fake.logs.some((entry) => entry.message.includes("could not persist lifecycle error state")),
  );
  fake.local.failSet = false;
});

test("an existing partial lifecycle object is normalized instead of crashing", async () => {
  const fake = createBackgroundFake();
  fake.local.data.set(STORAGE_KEYS.lifecycle, {
    schemaVersion: 1,
    installId: "existing-install",
    workerStarts: 4,
    recentEvents: "not-an-array",
  });
  const controller = createLifecycleController(fake.api, fake.logger);
  await controller.initialize();
  const state = fake.local.data.get(STORAGE_KEYS.lifecycle) as LifecycleState;
  assert.equal(state.installId, "existing-install");
  assert.equal(state.workerStarts, 5);
  assert.deepEqual(state.recentEvents.map((event) => event.type), ["worker_started"]);
  assert.equal(state.version, "1.2.3");
  assert.equal(sampleLifecycle().schemaVersion, 1);
});
