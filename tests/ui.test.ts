import { test } from "node:test";
import assert from "node:assert/strict";
import { initializePopup } from "../src/popup/popup-controller";
import { initializeSidePanel } from "../src/sidepanel/sidepanel-controller";
import {
  buildPopupViewModel,
  buildStatusSnapshot,
  formatHistoryHint,
  formatJarvisAccessStatus,
  formatLifecycleSummary,
  formatPageAccessStatus,
  formatPermissionStatus,
  getSidePanelPage,
  isSidePanelPageId,
  resolveSidePanelPage,
  SIDE_PANEL_PAGES,
} from "../src/shared/ui-model";
import { FakeDocument, element } from "./helpers/fake-dom";
import {
  createPopupFake,
  createSidePanelFake,
  flushAsync,
  sampleContext,
  sampleConversation,
  sampleJarvisStatus,
  sampleLifecycle,
} from "./helpers/fakes";

const CONNECTED_JARVIS = sampleJarvisStatus({
  status: {
    provider: "jarvis",
    state: "connected",
    label: "Connected",
    detail: "Bridge ready (local-model).",
    checkedAt: "2026-12-24T12:00:00.000Z",
  },
  baseUrl: "http://127.0.0.1:8765",
  hasToken: true,
  localAccessGranted: true,
});

test("side panel navigation defines the eight required destinations in order", () => {
  assert.deepEqual(
    SIDE_PANEL_PAGES.map((page) => page.id),
    [
      "home",
      "ask-jarvis",
      "current-page",
      "open-tabs",
      "research",
      "send-to-saarthi",
      "history",
      "settings",
    ],
  );
  assert.deepEqual(
    SIDE_PANEL_PAGES.map((page) => page.label),
    [
      "Home",
      "Ask JARVIS",
      "Current Page",
      "Open Tabs",
      "Research",
      "Send to Saarthi",
      "History",
      "Settings",
    ],
  );
  assert.equal(isSidePanelPageId("research"), true);
  assert.equal(isSidePanelPageId("unknown"), false);
  assert.equal(resolveSidePanelPage("settings"), "settings");
  assert.equal(resolveSidePanelPage("../../etc"), "home");
  assert.equal(resolveSidePanelPage(null), "home");
  assert.equal(getSidePanelPage("history").title, "History");
  assert.equal(getSidePanelPage("invalid" as never).id, "home");
});

test("status view models reflect lifecycle, JARVIS bridge and attached context", () => {
  const starting = buildStatusSnapshot(null, null);
  assert.equal(starting.extension.state, "connecting");
  assert.equal(starting.extension.label, "Starting…");
  assert.equal(starting.jarvis.label, "Not connected");
  assert.equal(starting.monitoring.label, "Off");
  assert.equal(starting.currentPage.label, "Not read");
  assert.match(starting.currentPage.detail, /Read the current page only when you click/i);

  const ready = buildPopupViewModel("1.2.3", sampleLifecycle(), null);
  assert.equal(ready.version, "1.2.3");
  assert.equal(ready.extension.state, "connected");
  assert.equal(ready.extension.label, "Ready");
  assert.match(ready.extension.detail, /Installed/);
  assert.match(ready.extension.detail, /worker starts 2/);
  assert.equal(ready.error, null);

  const withJarvis = buildPopupViewModel("1.2.3", sampleLifecycle(), null, CONNECTED_JARVIS);
  assert.equal(withJarvis.jarvis.state, "connected");
  assert.equal(withJarvis.jarvis.label, "Connected");
  assert.match(withJarvis.jarvis.detail, /Bridge ready/);
  const attached = buildStatusSnapshot(sampleLifecycle(), null, {
    jarvis: CONNECTED_JARVIS,
    contextAttached: true,
  });
  assert.equal(attached.currentPage.state, "connected");
  assert.equal(attached.currentPage.label, "Attached");

  const failed = buildPopupViewModel("1.2.3", null, "Background is asleep");
  assert.equal(failed.extension.state, "service_unavailable");
  assert.equal(failed.extension.label, "Background unavailable");
  assert.equal(failed.extension.detail, "Background is asleep");
  assert.equal(failed.error, "Background is asleep");

  assert.equal(formatLifecycleSummary(null), "Background worker has not reported yet.");
  assert.match(formatLifecycleSummary(sampleLifecycle({ installedAt: null })), /Install time unknown/);
  assert.match(formatPermissionStatus(true), /^Granted to all HTTP and HTTPS websites\.$/);
  assert.match(formatPermissionStatus(false), /^Not granted\./);
  assert.match(formatJarvisAccessStatus(true), /^Granted to local JARVIS bridge addresses\.$/);
  assert.match(formatJarvisAccessStatus(false), /^Not granted\./);
  assert.match(formatPageAccessStatus(true), /^Website access granted\./);
  assert.match(formatPageAccessStatus(false), /^Website access is not granted\./);
  assert.match(formatHistoryHint(true), /Local history is on\./);
  assert.match(formatHistoryHint(false), /Local history is off\./);
});

test("popup initializes statuses, version and action controls", async () => {
  const doc = new FakeDocument();
  const fake = createPopupFake();
  await initializePopup(doc as unknown as Document, fake.api);

  assert.equal(doc.element("popup-version").textContent, "v1.2.3");
  assert.equal(doc.element("extension-status-label").textContent, "Ready");
  assert.equal(doc.element("extension-status-row").dataset.state, "connected");
  assert.match(doc.element("extension-status-detail").textContent, /worker starts 2/);
  assert.equal(doc.element("jarvis-status-label").textContent, "Not connected");
  assert.equal(doc.element("jarvis-status-row").dataset.state, "disconnected");
  assert.match(doc.element("jarvis-status-detail").textContent, /configure the local bridge/);
  assert.equal(doc.element("monitoring-status-label").textContent, "Off");
  assert.equal(doc.element("current-page-status-label").textContent, "Not read");
  assert.equal(doc.element("current-page-status-row").dataset.state, "not_configured");
  assert.equal(doc.element("popup-error").hidden, true);
  assert.equal(fake.messages.length, 2);
  assert.deepEqual(
    fake.messages.map((message) => (message as { type: string }).type),
    ["GET_LIFECYCLE_STATUS", "GET_JARVIS_STATUS"],
  );

  doc.element("open-sidepanel-button").click();
  await flushAsync();
  assert.equal(fake.sessionWrites.at(-1)?.["wtjse.pendingSidePanelPage.v1"], "home");
  assert.deepEqual(fake.opened.at(-1), { windowId: -2 });

  doc.element("open-settings-button").click();
  await flushAsync();
  assert.equal(fake.sessionWrites.at(-1)?.["wtjse.pendingSidePanelPage.v1"], "settings");

  doc.element("quick-ask-button").click();
  await flushAsync();
  assert.equal(fake.sessionWrites.at(-1)?.["wtjse.pendingSidePanelPage.v1"], "ask-jarvis");

  doc.element("quick-read-page-button").click();
  await flushAsync();
  assert.equal(fake.sessionWrites.at(-1)?.["wtjse.pendingSidePanelPage.v1"], "current-page");
  assert.equal(fake.opened.length, 4);
});

test("popup shows connected JARVIS state and reports errors without throwing", async () => {
  const doc = new FakeDocument();
  const connected = createPopupFake({ jarvisStatus: CONNECTED_JARVIS });
  await initializePopup(doc as unknown as Document, connected.api);
  assert.equal(doc.element("jarvis-status-label").textContent, "Connected");
  assert.equal(doc.element("jarvis-status-row").dataset.state, "connected");
  assert.match(doc.element("jarvis-status-detail").textContent, /Bridge ready/);

  const failingDoc = new FakeDocument();
  const failing = createPopupFake({ sendError: new Error("service worker is asleep") });
  await initializePopup(failingDoc as unknown as Document, failing.api);
  assert.equal(failingDoc.element("extension-status-label").textContent, "Background unavailable");
  assert.equal(failingDoc.element("extension-status-row").dataset.state, "service_unavailable");
  assert.equal(failingDoc.element("popup-error").hidden, false);
  assert.match(failingDoc.element("popup-error").textContent, /service worker is asleep/);

  const openDoc = new FakeDocument();
  const openFailure = createPopupFake({ openError: new Error("side panel is not available") });
  await initializePopup(openDoc as unknown as Document, openFailure.api);
  openDoc.element("open-sidepanel-button").click();
  await flushAsync();
  assert.equal(openDoc.element("popup-error").hidden, false);
  assert.match(openDoc.element("popup-error").textContent, /side panel is not available/);
});

function createSidePanelDoc(): {
  doc: FakeDocument;
  navItems: ReturnType<typeof element>[];
  pages: ReturnType<typeof element>[];
} {
  const doc = new FakeDocument();
  const navItems = SIDE_PANEL_PAGES.map((page) => {
    const node = element(`nav-${page.id}`);
    node.dataset.page = page.id;
    if (page.id === "home") node.setAttribute("aria-current", "page");
    return node;
  });
  const pages = SIDE_PANEL_PAGES.map((page) => {
    const node = element(`page-${page.id}`);
    node.dataset.page = page.id;
    node.hidden = page.id !== "home";
    return node;
  });
  doc.setQueryResults(".nav-item", navItems);
  doc.setQueryResults(".page", pages);
  return { doc, navItems, pages };
}

test("side panel initializes navigation, pending page, status and permissions", async () => {
  const { doc, navItems, pages } = createSidePanelDoc();
  const fake = createSidePanelFake({ pendingPage: "settings", granted: false, jarvisGranted: false });
  const controller = await initializeSidePanel(doc as unknown as Document, fake.api);

  assert.equal(controller.currentPage(), "settings");
  assert.equal(pages.find((page) => page.dataset.page === "settings")?.hidden, false);
  assert.equal(pages.find((page) => page.dataset.page === "home")?.hidden, true);
  assert.equal(navItems.find((item) => item.dataset.page === "settings")?.getAttribute("aria-current"), "page");
  assert.equal(navItems.find((item) => item.dataset.page === "home")?.getAttribute("aria-current"), null);
  assert.equal(doc.title, "WTJSE — Settings");
  assert.equal(fake.session.data.has("wtjse.pendingSidePanelPage.v1"), false);

  assert.equal(doc.element("side-extension-status-label").textContent, "Ready");
  assert.equal(doc.element("side-jarvis-status-label").textContent, "Not connected");
  assert.equal(doc.element("side-monitoring-status-label").textContent, "Off");
  assert.equal(doc.element("side-current-page-status-label").textContent, "Not read");
  assert.equal(doc.element("footer-extension-state").textContent, "Extension: Ready");
  assert.equal(doc.element("footer-jarvis-state").textContent, "JARVIS: Not connected");
  assert.equal(doc.element("footer-monitoring-state").textContent, "Monitoring: Off");
  assert.equal(doc.element("settings-version").textContent, "v1.2.3");
  assert.match(doc.element("settings-lifecycle").textContent, /worker starts 2/);
  assert.equal(doc.element("site-access-status").textContent, "Not granted. WTJSE has no website access.");
  assert.equal(doc.element("grant-site-access-button").disabled, false);
  assert.equal(doc.element("revoke-site-access-button").disabled, true);
  assert.equal(doc.element("page-context-access-status").textContent, "Website access is not granted. Click Read current page to request it.");
  assert.equal(doc.element("jarvis-local-access-status").textContent, "Not granted. WTJSE cannot reach the local JARVIS bridge.");
  assert.equal(doc.element("grant-jarvis-access-button").disabled, false);
  assert.equal(doc.element("revoke-jarvis-access-button").disabled, true);
  assert.equal(doc.element("jarvis-token-status").textContent, "No bridge token stored for this browser session.");
  assert.equal(doc.element("sidepanel-error").hidden, true);
  assert.equal(doc.element("chat-history-hint").textContent, "Local history is off. Replies are not saved.");

  const researchNav = navItems.find((item) => item.dataset.page === "research");
  assert.ok(researchNav);
  researchNav!.click();
  assert.equal(controller.currentPage(), "research");
  assert.equal(pages.find((page) => page.dataset.page === "research")?.hidden, false);
  assert.equal(pages.find((page) => page.dataset.page === "settings")?.hidden, true);
  assert.equal(researchNav!.getAttribute("aria-current"), "page");
  assert.match(doc.title, /Research/);

  doc.element("grant-site-access-button").click();
  await flushAsync();
  assert.equal(fake.permissionsState.siteRequestCalls, 1);
  assert.equal(fake.permissionsState.siteGranted, true);
  assert.equal(doc.element("site-access-status").textContent, "Granted to all HTTP and HTTPS websites.");
  assert.equal(doc.element("site-access-status").dataset.state, "connected");
  assert.equal(doc.element("grant-site-access-button").disabled, true);
  assert.equal(doc.element("revoke-site-access-button").disabled, false);
  assert.equal(doc.element("settings-message").hidden, false);
  assert.match(doc.element("settings-message").textContent, /Access granted to all HTTP and HTTPS websites\./);
  assert.equal(doc.element("settings-message").dataset.tone, "info");

  doc.element("revoke-site-access-button").click();
  await flushAsync();
  assert.equal(fake.permissionsState.siteRemoveCalls, 1);
  assert.equal(fake.permissionsState.siteGranted, false);
  assert.equal(doc.element("site-access-status").textContent, "Not granted. WTJSE has no website access.");
  assert.equal(doc.element("grant-site-access-button").disabled, false);
  assert.equal(doc.element("revoke-site-access-button").disabled, true);

  doc.element("grant-jarvis-access-button").click();
  await flushAsync();
  assert.equal(fake.permissionsState.jarvisRequestCalls, 1);
  assert.equal(fake.permissionsState.jarvisGranted, true);
  assert.equal(doc.element("jarvis-local-access-status").textContent, "Granted to local JARVIS bridge addresses.");
  assert.equal(doc.element("jarvis-local-access-status").dataset.state, "connected");
  assert.equal(doc.element("grant-jarvis-access-button").disabled, true);
  assert.equal(doc.element("revoke-jarvis-access-button").disabled, false);
  assert.match(doc.element("jarvis-settings-message").textContent, /Local JARVIS access granted\./);
  assert.equal(doc.element("jarvis-settings-message").dataset.tone, "info");

  doc.element("revoke-jarvis-access-button").click();
  await flushAsync();
  assert.equal(fake.permissionsState.jarvisRemoveCalls, 1);
  assert.equal(fake.permissionsState.jarvisGranted, false);
  assert.equal(doc.element("jarvis-local-access-status").textContent, "Not granted. WTJSE cannot reach the local JARVIS bridge.");
  assert.equal(doc.element("grant-jarvis-access-button").disabled, false);
  assert.equal(doc.element("revoke-jarvis-access-button").disabled, true);
});

test("side panel permission denial and request failures are reported accurately", async () => {
  const { doc } = createSidePanelDoc();
  const fake = createSidePanelFake({
    granted: false,
    requestResult: false,
    jarvisGranted: false,
    jarvisRequestResult: false,
  });
  await initializeSidePanel(doc as unknown as Document, fake.api);

  doc.element("grant-site-access-button").click();
  await flushAsync();
  assert.equal(fake.permissionsState.siteRequestCalls, 1);
  assert.equal(doc.element("site-access-status").textContent, "Not granted. WTJSE has no website access.");
  assert.equal(doc.element("settings-message").hidden, false);
  assert.match(doc.element("settings-message").textContent, /Website access was not granted\./);
  assert.equal(doc.element("settings-message").dataset.tone, "error");

  doc.element("grant-jarvis-access-button").click();
  await flushAsync();
  assert.equal(fake.permissionsState.jarvisRequestCalls, 1);
  assert.equal(doc.element("jarvis-local-access-status").textContent, "Not granted. WTJSE cannot reach the local JARVIS bridge.");
  assert.match(doc.element("jarvis-settings-message").textContent, /Local JARVIS access was not granted\./);
  assert.equal(doc.element("jarvis-settings-message").dataset.tone, "error");
});

test("settings save, test and clear the JARVIS bridge token without exposing it", async () => {
  const { doc } = createSidePanelDoc();
  const fake = createSidePanelFake({
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    settings: { jarvis: { baseUrl: "http://127.0.0.1:8765", autoConnect: false } },
  });
  await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.equal(doc.element("jarvis-base-url").value, "http://127.0.0.1:8765");
  assert.equal(doc.element("jarvis-token").value, "");
  assert.equal(doc.element("jarvis-token-status").textContent, "Bridge token stored for this browser session.");
  assert.equal(doc.element("jarvis-local-access-status").textContent, "Granted to local JARVIS bridge addresses.");

  doc.element("jarvis-token").value = "bridge-token-123";
  doc.element("jarvis-settings-form").dispatch("submit");
  await flushAsync();
  assert.equal(fake.settingsState.current.jarvis.baseUrl, "http://127.0.0.1:8765");
  assert.equal(doc.element("jarvis-token").value, "");
  assert.equal(doc.element("jarvis-token-status").textContent, "Bridge token stored for this browser session.");
  assert.match(doc.element("jarvis-settings-message").textContent, /Connection saved\. Connected:/);
  assert.equal(doc.element("jarvis-settings-message").dataset.tone, "info");
  assert.doesNotMatch(JSON.stringify(fake.settingsState.current), /bridge-token-123|token/i);
  assert.equal(doc.element("ask-jarvis-status-label").textContent, "Connected");

  doc.element("test-jarvis-button").click();
  await flushAsync();
  assert.match(doc.element("jarvis-settings-message").textContent, /^Connected:/);
  assert.equal(doc.element("jarvis-settings-message").dataset.tone, "info");

  doc.element("clear-jarvis-token-button").click();
  await flushAsync();
  assert.equal(doc.element("jarvis-token").value, "");
  assert.equal(doc.element("jarvis-token-status").textContent, "No bridge token stored for this browser session.");
  assert.equal(doc.element("jarvis-settings-message").textContent, "JARVIS bridge token cleared.");
});

test("local history setting is opt-in, saved through the background and reflected in the chat hint", async () => {
  const { doc } = createSidePanelDoc();
  const fake = createSidePanelFake({ jarvisStatus: CONNECTED_JARVIS, jarvisGranted: true });
  await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.equal(doc.element("history-enabled-checkbox").checked, false);
  assert.match(doc.element("chat-history-hint").textContent, /Local history is off/);

  doc.element("history-enabled-checkbox").checked = true;
  doc.element("history-enabled-checkbox").dispatch("change");
  await flushAsync();
  assert.equal(fake.settingsState.current.privacy.storeConversationHistory, true);
  assert.equal(doc.element("history-enabled-checkbox").checked, true);
  assert.match(doc.element("chat-history-hint").textContent, /Local history is on/);
  assert.match(doc.element("history-settings-message").textContent, /Local history is on/);
  assert.doesNotMatch(JSON.stringify(fake.settingsState.current), /token|password|secret/i);
});

test("chat sends messages, displays replies, saves opt-in history and opens saved conversations", async () => {
  const { doc, pages } = createSidePanelDoc();
  const fake = createSidePanelFake({
    granted: true,
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    settings: { privacy: { ...createSettingsPrivacy(), storeConversationHistory: true } },
    conversations: [sampleConversation({ id: "conv-old-0001", title: "Older conversation" })],
    chatReply: "Mock bridge reply.",
  });
  const controller = await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.match(doc.element("chat-history-hint").textContent, /Local history is on/);

  doc.element("chat-input").value = "What is in this page?";
  doc.element("chat-form").dispatch("submit");
  await flushAsync();
  await flushAsync();
  assert.equal(fake.chatRequests.length, 1);
  const request = fake.chatRequests[0]!;
  assert.match(request.conversationId, /^conv-[A-Za-z0-9-]+$/);
  assert.equal(request.message, "What is in this page?");
  assert.equal(request.context, null);
  const messages = doc.element("chat-messages").children;
  assert.equal(messages.length, 2);
  assert.equal(messages[0]?.className, "chat-message chat-message-user");
  assert.equal(messages[0]?.children[0]?.textContent, "You");
  assert.equal(messages[0]?.children[1]?.textContent, "What is in this page?");
  assert.equal(messages[1]?.className, "chat-message chat-message-assistant");
  assert.equal(messages[1]?.children[0]?.textContent, "JARVIS");
  assert.equal(messages[1]?.children[1]?.textContent, "Mock bridge reply.");
  assert.equal(doc.element("chat-empty").hidden, true);
  assert.equal(doc.element("chat-input").value, "");
  assert.equal(doc.element("chat-status").hidden, false);
  assert.match(doc.element("chat-status").textContent, /Reply received and saved to local history\./);
  assert.equal(doc.element("chat-error").hidden, true);
  assert.equal(doc.element("chat-send-button").disabled, false);
  assert.equal(fake.conversations.length, 2);

  controller.navigate("history");
  await flushAsync();
  const historyList = doc.element("history-list");
  assert.equal(historyList.children.length, 2);
  assert.equal(doc.element("history-empty").hidden, true);
  const first = historyList.children[0]!;
  assert.equal(first.children[0]?.textContent, "What is in this page?");
  assert.match(first.children[1]?.textContent ?? "", /2 messages/);
  const openButton = first.children[2]?.children[0];
  assert.ok(openButton);
  assert.equal(openButton?.textContent, "Open");
  openButton!.click();
  await flushAsync();
  assert.equal(controller.currentPage(), "ask-jarvis");
  assert.equal(pages.find((page) => page.dataset.page === "ask-jarvis")?.hidden, false);
  assert.equal(doc.element("chat-messages").children.length, 2);
  assert.match(doc.element("chat-status").textContent, /Opened saved conversation\./);

  controller.navigate("history");
  await flushAsync();
  const deleteButton = doc.element("history-list").children[0]?.children[2]?.children[1];
  assert.equal(deleteButton?.textContent, "Delete");
  deleteButton!.click();
  await flushAsync();
  await flushAsync();
  assert.equal(fake.conversations.length, 1);
  assert.match(doc.element("history-message").textContent, /Conversation deleted\./);
  assert.equal(doc.element("history-list").children.length, 1);

  doc.element("clear-history-button").click();
  await flushAsync();
  await flushAsync();
  assert.equal(fake.conversations.length, 0);
  assert.match(doc.element("history-message").textContent, /Cleared 1 saved conversation\./);
  assert.equal(doc.element("history-empty").hidden, false);
});

test("chat keeps local history off by default and handles errors without losing the message", async () => {
  const { doc } = createSidePanelDoc();
  const fake = createSidePanelFake({
    granted: true,
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    chatReply: "Ephemeral reply.",
  });
  await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.equal(doc.element("history-disabled-note").hidden, false);

  doc.element("chat-input").value = "Hello JARVIS";
  doc.element("chat-form").dispatch("submit");
  await flushAsync();
  assert.equal(fake.conversations.length, 0);
  assert.match(doc.element("chat-status").textContent, /Local history is off, so it was not saved\./);
  assert.equal(doc.element("chat-messages").children.length, 2);

  doc.element("chat-new-button").click();
  await flushAsync();
  assert.equal(doc.element("chat-messages").children.length, 0);
  assert.equal(doc.element("chat-empty").hidden, false);
  assert.match(doc.element("chat-status").textContent, /Started a new conversation\./);

  fake.setChatError("JARVIS_UNAVAILABLE", "Cannot reach the local JARVIS bridge.");
  doc.element("chat-input").value = "Keep this question";
  doc.element("chat-form").dispatch("submit");
  await flushAsync();
  assert.equal(doc.element("chat-error").hidden, false);
  assert.match(doc.element("chat-error").textContent, /Cannot reach the local JARVIS bridge\./);
  assert.equal(doc.element("chat-error").dataset.tone, "error");
  assert.equal(doc.element("chat-status").hidden, true);
  assert.equal(doc.element("chat-input").value, "Keep this question");
  assert.equal(doc.element("chat-messages").children.length, 0);
  assert.equal(doc.element("chat-send-button").disabled, false);
  assert.equal(doc.element("chat-send-button").textContent, "Send");

  doc.element("chat-input").value = "";
  doc.element("chat-form").dispatch("submit");
  await flushAsync();
  assert.match(doc.element("chat-error").textContent, /Enter a message for JARVIS\./);
  assert.equal(fake.chatRequests.length, 2);
});

test("explicit page capture reads, previews and attaches filtered context without auto-send", async () => {
  const { doc, pages } = createSidePanelDoc();
  const record = sampleContext({
    pageText: "Visible page text without forms.",
    selectionText: "selected words",
  });
  const fake = createSidePanelFake({
    granted: false,
    requestResult: true,
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    pageRecord: record,
  });
  const controller = await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.equal(doc.element("page-preview-card").hidden, true);
  controller.navigate("current-page");
  assert.equal(pages.find((page) => page.dataset.page === "current-page")?.hidden, false);

  doc.element("read-current-page-button").click();
  await flushAsync();
  await flushAsync();
  assert.equal(fake.permissionsState.siteRequestCalls, 1);
  assert.equal(fake.permissionsState.siteGranted, true);
  assert.equal(fake.extractionCalls, 1);
  assert.equal(doc.element("page-preview-card").hidden, false);
  assert.equal(doc.element("page-preview-title").textContent, "Example page");
  assert.equal(doc.element("page-preview-url").textContent, "https://example.com/docs");
  assert.match(doc.element("page-preview-stats").textContent, /page characters/);
  assert.match(doc.element("page-preview-privacy").textContent, /^Filtered\. Omitted:/);
  assert.equal(doc.element("page-preview-text").textContent, "Visible page text without forms.");
  assert.match(doc.element("page-preview-selection-note").textContent, /Selection included \(14 characters\)\./);
  assert.match(doc.element("current-page-status").textContent, /Page read and filtered\./);
  assert.equal(doc.element("current-page-error").hidden, true);
  assert.equal(doc.element("page-context-access-status").textContent, "Website access granted. Read current page is available.");
  assert.equal(fake.chatRequests.length, 0);

  doc.element("attach-page-context-button").click();
  await flushAsync();
  assert.equal(controller.currentPage(), "ask-jarvis");
  assert.equal(pages.find((page) => page.dataset.page === "ask-jarvis")?.hidden, false);
  assert.ok(fake.session.data.has("wtjse.pendingPageContext.v1"));
  assert.equal(doc.element("chat-context-panel").hidden, false);
  assert.match(doc.element("chat-context-summary").textContent, /Example page · 32 page characters · 14 selected characters/);
  assert.equal(doc.element("chat-include-context").checked, true);
  assert.equal(doc.element("side-current-page-status-label").textContent, "Attached");
  assert.equal(fake.chatRequests.length, 0);

  doc.element("chat-input").value = "Explain this page";
  doc.element("chat-form").dispatch("submit");
  await flushAsync();
  await flushAsync();
  assert.equal(fake.chatRequests.length, 1);
  assert.deepEqual(fake.chatRequests[0]?.context, {
    pageTitle: "Example page",
    url: "https://example.com/docs",
    selectionText: "selected words",
    pageText: "Visible page text without forms.",
  });
  assert.equal(fake.session.data.has("wtjse.pendingPageContext.v1"), false);
  assert.equal(doc.element("chat-context-panel").hidden, true);
  assert.equal(doc.element("side-current-page-status-label").textContent, "Not read");
});

test("page capture handles denied access, extraction errors and clearing a preview", async () => {
  const deniedDoc = createSidePanelDoc().doc;
  const deniedFake = createSidePanelFake({
    granted: false,
    requestResult: false,
    pageRecord: sampleContext(),
  });
  await initializeSidePanel(deniedDoc as unknown as Document, deniedFake.api);
  deniedDoc.element("read-current-page-button").click();
  await flushAsync();
  assert.equal(deniedFake.permissionsState.siteRequestCalls, 1);
  assert.equal(deniedFake.extractionCalls, 0);
  assert.equal(deniedDoc.element("page-preview-card").hidden, true);
  assert.match(deniedDoc.element("current-page-error").textContent, /Website access was not granted/);
  assert.equal(deniedDoc.element("current-page-status").hidden, true);

  const errorDoc = createSidePanelDoc().doc;
  const errorFake = createSidePanelFake({
    granted: true,
    pageError: { code: "EXTRACTION_FAILED", message: "The page did not respond. Reload the page and try again." },
  });
  await initializeSidePanel(errorDoc as unknown as Document, errorFake.api);
  errorDoc.element("read-current-page-button").click();
  await flushAsync();
  await flushAsync();
  assert.equal(errorFake.extractionCalls, 1);
  assert.equal(errorDoc.element("page-preview-card").hidden, true);
  assert.match(errorDoc.element("current-page-error").textContent, /The page did not respond/);

  const clearDoc = createSidePanelDoc().doc;
  const clearFake = createSidePanelFake({
    granted: true,
    pageRecord: sampleContext(),
  });
  await initializeSidePanel(clearDoc as unknown as Document, clearFake.api);
  clearDoc.element("read-current-page-button").click();
  await flushAsync();
  await flushAsync();
  assert.equal(clearDoc.element("page-preview-card").hidden, false);
  clearDoc.element("clear-page-preview-button").click();
  await flushAsync();
  assert.equal(clearDoc.element("page-preview-card").hidden, true);
  assert.equal(clearDoc.element("side-current-page-status-label").textContent, "Not read");
  assert.match(clearDoc.element("current-page-status").textContent, /Page preview cleared\./);
});

test("a pending page context from session is restored for Ask JARVIS and can be removed", async () => {
  const { doc, navItems } = createSidePanelDoc();
  const pending = sampleContext({
    pageText: "Restored page text.",
    selectionText: null,
    privacy: {
      filtered: true,
      omittedFields: ["formValues", "credentials", "cookies", "localStorage", "tokens"],
    },
  });
  const fake = createSidePanelFake({ pendingContext: pending, granted: true });
  await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.equal(doc.element("chat-context-panel").hidden, false);
  assert.match(doc.element("chat-context-summary").textContent, /Example page · 19 page characters · 0 selected characters/);
  assert.equal(doc.element("page-preview-card").hidden, false);
  assert.equal(doc.element("side-current-page-status-label").textContent, "Attached");

  navItems.find((item) => item.dataset.page === "ask-jarvis")?.click();
  assert.equal(doc.element("page-ask-jarvis").hidden, false);
  doc.element("chat-remove-context-button").click();
  await flushAsync();
  assert.equal(doc.element("chat-context-panel").hidden, true);
  assert.equal(fake.session.data.has("wtjse.pendingPageContext.v1"), false);
  assert.equal(doc.element("side-current-page-status-label").textContent, "Not read");
});

test("side panel follows popup page requests while open and refreshes status", async () => {
  const { doc, navItems } = createSidePanelDoc();
  const fake = createSidePanelFake({ pendingPage: "home", granted: true });
  const controller = await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.equal(controller.currentPage(), "home");
  assert.equal(doc.element("site-access-status").textContent, "Granted to all HTTP and HTTPS websites.");

  fake.session.emit({
    "wtjse.pendingSidePanelPage.v1": { oldValue: "home", newValue: "history" },
  });
  await flushAsync();
  assert.equal(controller.currentPage(), "history");
  assert.equal(doc.element("page-history").hidden, false);
  assert.equal(fake.session.data.has("wtjse.pendingSidePanelPage.v1"), false);

  navItems.find((item) => item.dataset.page === "ask-jarvis")?.click();
  fake.setSendError(new Error("background service worker is offline"));
  await controller.refreshStatus();
  assert.equal(doc.element("side-extension-status-label").textContent, "Background unavailable");
  assert.equal(doc.element("sidepanel-error").hidden, false);
  assert.match(doc.element("sidepanel-error").textContent, /background service worker is offline/);
  assert.match(doc.element("footer-extension-state").textContent, /Background unavailable/);

  fake.setSendError(null);
  fake.setLifecycle(sampleLifecycle({ workerStarts: 5 }));
  fake.setJarvisStatus(CONNECTED_JARVIS);
  await controller.refreshStatus();
  assert.equal(doc.element("side-extension-status-label").textContent, "Ready");
  assert.equal(doc.element("sidepanel-error").hidden, true);
  assert.match(doc.element("settings-lifecycle").textContent, /worker starts 5/);
  assert.equal(doc.element("side-jarvis-status-label").textContent, "Connected");
  assert.equal(doc.element("footer-jarvis-state").textContent, "JARVIS: Connected");
  assert.equal(doc.element("ask-jarvis-status-label").textContent, "Connected");
});

function createSettingsPrivacy() {
  return {
    collectPageText: false,
    collectSelection: false,
    collectTabsMetadata: false,
    sendAutomatically: false,
    storeConversationHistory: false,
  };
}
