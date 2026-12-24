import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  BrowserContextRecord,
  BrowserEvent,
  BrowserTabMetadata,
  ConnectionStatus,
  ExtensionSettings,
  FutureJarvisMessage,
  LifecycleState,
} from "../src/shared/types";
import { DEFAULT_EXTENSION_SETTINGS } from "../src/shared/settings";

test("shared contracts cover tabs, events, settings, connection, JARVIS and context", () => {
  const tab: BrowserTabMetadata = {
    tabId: 1,
    windowId: 2,
    title: "Example",
    url: "https://example.com/",
    favIconUrl: null,
    active: true,
    pinned: false,
    incognito: false,
  };
  const event: BrowserEvent = {
    schemaVersion: 1,
    eventId: "event-1",
    type: "tab_activated",
    occurredAt: "2026-12-24T10:00:00.000Z",
    tabId: tab.tabId,
    windowId: tab.windowId,
    tab: { title: tab.title },
  };
  const connection: ConnectionStatus = {
    provider: "jarvis",
    state: "disconnected",
    label: "Not connected",
    detail: "Planned for a later phase.",
    checkedAt: null,
  };
  const settings: ExtensionSettings = DEFAULT_EXTENSION_SETTINGS;
  const jarvisMessage: FutureJarvisMessage = {
    protocolVersion: 1,
    direction: "to-jarvis",
    requestId: "future-request-1",
    action: "placeholder-action",
    sentAt: "2026-12-24T10:00:00.000Z",
    payload: { note: "transport is defined in a later phase" },
  };
  const context: BrowserContextRecord = {
    schemaVersion: 1,
    recordId: "record-1",
    capturedAt: "2026-12-24T10:00:00.000Z",
    tab,
    pageTitle: "Example",
    url: "https://example.com/",
    selectionText: null,
    privacy: { filtered: true, omittedFields: ["formValues", "credentials", "selectionText"] },
  };

  assert.equal(event.type, "tab_activated");
  assert.equal(connection.provider, "jarvis");
  assert.equal(settings.schemaVersion, 1);
  assert.equal(jarvisMessage.protocolVersion, 1);
  assert.equal(context.privacy.filtered, true);
  for (const key of ["formValues", "credentials", "password", "token"]) {
    assert.equal(Object.hasOwn(context, key), false);
  }
  assert.doesNotMatch(JSON.stringify(context), /hunter2|secret_/i);

  // These are internal future contracts only; no URL or endpoint is invented.
  assert.doesNotMatch(JSON.stringify(jarvisMessage), /https?:\/\/|127\.0\.0\.1|localhost|8766|31415/i);
});

test("future JARVIS message and browser event contracts stay local and serializable", () => {
  const message: FutureJarvisMessage = {
    protocolVersion: 1,
    direction: "from-jarvis",
    requestId: "future-request-2",
    action: "placeholder-response",
    sentAt: new Date().toISOString(),
    payload: null,
  };
  assert.deepEqual(JSON.parse(JSON.stringify(message)), message);

  const state: LifecycleState = {
    schemaVersion: 1,
    installId: "install-1",
    installedAt: null,
    updatedAt: null,
    lastInstalledReason: null,
    lastStartedAt: null,
    workerStartedAt: null,
    workerStarts: 0,
    version: "0.1.0",
    lastError: null,
    recentEvents: [],
  };
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
});
