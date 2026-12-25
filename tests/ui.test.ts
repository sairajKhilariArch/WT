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
  sampleOpenTab,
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

  doc.element("quick-research-button").click();
  await flushAsync();
  assert.equal(fake.sessionWrites.at(-1)?.["wtjse.pendingSidePanelPage.v1"], "research");

  doc.element("quick-saarthi-button").click();
  await flushAsync();
  assert.equal(fake.sessionWrites.at(-1)?.["wtjse.pendingSidePanelPage.v1"], "send-to-saarthi");
  assert.equal(fake.opened.length, 6);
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

async function flushMany(times = 6): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await flushAsync();
  }
}

function tabCheckbox(
  doc: ReturnType<typeof createSidePanelDoc>["doc"],
  listId: string,
  index: number,
) {
  const article = doc.element(listId).children[index];
  assert.ok(article, `missing tab item ${index}`);
  const label = article.children[0];
  assert.ok(label, `missing tab label ${index}`);
  const checkbox = label.children[0];
  assert.ok(checkbox, `missing tab checkbox ${index}`);
  return checkbox;
}

function tabRecord(
  tabId: number,
  title: string,
  url: string,
  pageText: string,
): ReturnType<typeof sampleContext> {
  return sampleContext({
    recordId: `ctx-test-${tabId}`,
    pageTitle: title,
    url,
    pageText,
    selectionText: null,
    tab: {
      ...sampleContext().tab,
      tabId,
      title,
      url,
      active: tabId === 7,
    },
  });
}

test("open tabs list metadata explicitly and pass up to three selected tabs to research", async () => {
  const { doc, pages } = createSidePanelDoc();
  const openTabs = [
    sampleOpenTab({ tabId: 7, title: "First page", url: "https://example.com/first", active: true }),
    sampleOpenTab({ tabId: 8, title: "Second page", url: "https://example.com/second", active: false, pinned: true }),
    sampleOpenTab({ tabId: 9, title: "Third page", url: "https://example.com/third", active: false }),
    sampleOpenTab({ tabId: 10, title: "Fourth page", url: "https://example.com/fourth", active: false }),
  ];
  const tabRecords = [
    tabRecord(7, "First page", "https://example.com/first", "First visible text."),
    tabRecord(8, "Second page", "https://example.com/second", "Second visible text."),
  ];
  const fake = createSidePanelFake({
    granted: false,
    requestResult: true,
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    openTabs,
    tabRecords,
    researchReply: "Research answer from the local bridge.",
  });
  const controller = await initializeSidePanel(doc as unknown as Document, fake.api);

  assert.equal(fake.openTabsCalls, 0, "no tab listing happens on initialization");
  assert.equal(fake.extractTabPagesCalls.length, 0, "no tab text is read automatically");
  assert.equal(fake.researchRequests.length, 0, "no research request is sent automatically");
  assert.equal(doc.element("research-jarvis-status-label").textContent, "Connected");
  controller.navigate("open-tabs");
  assert.equal(pages.find((page) => page.dataset.page === "open-tabs")?.hidden, false);
  assert.equal(doc.element("open-tabs-empty").hidden, false);
  assert.equal(doc.element("research-selected-tabs-button").disabled, true);

  doc.element("refresh-open-tabs-button").click();
  await flushMany(2);
  assert.equal(fake.openTabsCalls, 1);
  const openList = doc.element("open-tabs-list");
  assert.equal(openList.children.length, 4);
  assert.equal(openList.children[0]?.children[0]?.children[1]?.children[0]?.textContent, "First page");
  assert.equal(
    openList.children[0]?.children[0]?.children[1]?.children[1]?.textContent,
    "https://example.com/first",
  );
  assert.equal(openList.children[0]?.children[1]?.children[0]?.textContent, "Active");
  assert.equal(openList.children[1]?.children[1]?.children[0]?.textContent, "Pinned");
  assert.match(doc.element("open-tabs-status").textContent, /Read 4 open tabs/);
  assert.equal(doc.element("open-tabs-empty").hidden, true);
  assert.equal(doc.element("open-tabs-selection-count").textContent, "0 selected · up to 3");
  assert.equal(doc.element("research-selected-tabs-button").disabled, true);

  for (let index = 0; index < 3; index += 1) {
    const checkbox = tabCheckbox(doc, "open-tabs-list", index);
    checkbox.checked = true;
    checkbox.dispatch("change");
  }
  assert.equal(doc.element("open-tabs-selection-count").textContent, "3 selected · up to 3");
  assert.equal(doc.element("research-selected-tabs-button").disabled, false);
  const fourth = tabCheckbox(doc, "open-tabs-list", 3);
  fourth.checked = true;
  fourth.dispatch("change");
  assert.equal(fourth.checked, false);
  assert.match(doc.element("open-tabs-error").textContent, /Select up to 3 tabs for research/);
  assert.equal(doc.element("open-tabs-selection-count").textContent, "3 selected · up to 3");

  const third = tabCheckbox(doc, "open-tabs-list", 2);
  third.checked = false;
  third.dispatch("change");
  assert.equal(doc.element("open-tabs-selection-count").textContent, "2 selected · up to 3");

  doc.element("research-selected-tabs-button").click();
  await flushAsync();
  assert.equal(controller.currentPage(), "research");
  assert.equal(pages.find((page) => page.dataset.page === "research")?.hidden, false);
  assert.equal(doc.element("research-selected-count").textContent, "2 selected · up to 3");
  assert.match(doc.element("research-status").textContent, /Selected 2 tabs from Open Tabs/);
  assert.equal(doc.element("research-tab-list").children.length, 2);
  assert.equal(tabCheckbox(doc, "research-tab-list", 0).checked, true);
  assert.equal(tabCheckbox(doc, "research-tab-list", 1).checked, true);
  assert.equal(doc.element("read-selected-tabs-button").disabled, false);
  assert.equal(doc.element("research-sources-card").hidden, true);
  assert.equal(doc.element("start-research-button").disabled, true);
  assert.equal(fake.extractTabPagesCalls.length, 0);
  assert.equal(fake.researchRequests.length, 0);

  doc.element("read-selected-tabs-button").click();
  await flushMany();
  assert.equal(fake.permissionsState.siteRequestCalls, 1);
  assert.equal(fake.permissionsState.siteGranted, true);
  assert.deepEqual(fake.extractTabPagesCalls, [[7, 8]]);
  assert.equal(doc.element("research-sources-card").hidden, false);
  const sourceItems = doc.element("research-sources-list").children;
  assert.equal(sourceItems.length, 2);
  assert.equal(sourceItems[0]?.children[0]?.textContent, "First page");
  assert.equal(sourceItems[0]?.children[1]?.textContent, "https://example.com/first");
  assert.match(sourceItems[0]?.children[2]?.textContent ?? "", /Filtered/);
  assert.equal(sourceItems[0]?.children[3]?.textContent, "First visible text.");
  assert.equal(sourceItems[1]?.children[3]?.textContent, "Second visible text.");
  assert.match(doc.element("research-sources-summary").textContent, /2 tabs read/);
  assert.match(doc.element("research-status").textContent, /Read 2 selected tabs and filtered the text/);
  assert.equal(doc.element("start-research-button").disabled, false);
  assert.equal(fake.researchRequests.length, 0, "reading sources does not send research");

  doc.element("start-research-button").click();
  await flushAsync();
  assert.equal(fake.researchRequests.length, 0);
  assert.equal(doc.element("research-error").textContent, "Enter a research topic.");

  doc.element("research-topic").value = "  Compare both pages  ";
  doc.element("start-research-button").click();
  await flushMany();
  assert.equal(fake.researchRequests.length, 1);
  const request = fake.researchRequests[0]!;
  assert.match(request.conversationId, /^res-[A-Za-z0-9-]+$/);
  assert.equal(request.topic, "Compare both pages");
  assert.deepEqual(request.sources, [
    {
      pageTitle: "First page",
      url: "https://example.com/first",
      selectionText: null,
      pageText: "First visible text.",
    },
    {
      pageTitle: "Second page",
      url: "https://example.com/second",
      selectionText: null,
      pageText: "Second visible text.",
    },
  ]);
  assert.equal(doc.element("research-result-card").hidden, false);
  assert.equal(doc.element("research-result-text").textContent, "Research answer from the local bridge.");
  assert.match(doc.element("research-result-note").textContent, /Local history is off/);
  assert.match(doc.element("research-status").textContent, /Research reply received\. Local history is off, so it was not saved\./);
  assert.equal(doc.element("research-sources-card").hidden, true);
  assert.equal(doc.element("research-topic").value, "");
  assert.equal(doc.element("start-research-button").disabled, true);
  assert.equal(doc.element("research-error").hidden, true);
  assert.equal(fake.conversations.length, 0);
});

test("research handles denied access, errors, clearing sources and saved history", async () => {
  const deniedDoc = createSidePanelDoc().doc;
  const deniedFake = createSidePanelFake({
    granted: false,
    requestResult: false,
    openTabs: [sampleOpenTab({ tabId: 7 })],
    tabRecords: [tabRecord(7, "Example page", "https://example.com/docs", "Text.")],
  });
  await initializeSidePanel(deniedDoc as unknown as Document, deniedFake.api);
  deniedDoc.element("nav-research").click();
  deniedDoc.element("load-research-tabs-button").click();
  await flushMany(2);
  assert.equal(deniedFake.openTabsCalls, 1);
  const deniedCheckbox = tabCheckbox(deniedDoc, "research-tab-list", 0);
  deniedCheckbox.checked = true;
  deniedCheckbox.dispatch("change");
  deniedDoc.element("read-selected-tabs-button").click();
  await flushMany();
  assert.equal(deniedFake.permissionsState.siteRequestCalls, 1);
  assert.equal(deniedFake.extractTabPagesCalls.length, 0);
  assert.equal(deniedDoc.element("research-sources-card").hidden, true);
  assert.equal(deniedDoc.element("start-research-button").disabled, true);
  assert.match(deniedDoc.element("research-error").textContent, /Website access was not granted/);
  assert.equal(deniedDoc.element("research-status").hidden, true);

  const errorDoc = createSidePanelDoc().doc;
  const errorFake = createSidePanelFake({
    granted: true,
    jarvisStatus: CONNECTED_JARVIS,
    openTabs: [sampleOpenTab({ tabId: 7 })],
    tabRecords: [tabRecord(7, "Example page", "https://example.com/docs", "Text.")],
    researchError: { code: "JARVIS_UNAVAILABLE", message: "Cannot reach the local JARVIS bridge." },
  });
  await initializeSidePanel(errorDoc as unknown as Document, errorFake.api);
  errorDoc.element("nav-research").click();
  errorDoc.element("load-research-tabs-button").click();
  await flushMany(2);
  const errorCheckbox = tabCheckbox(errorDoc, "research-tab-list", 0);
  errorCheckbox.checked = true;
  errorCheckbox.dispatch("change");
  errorDoc.element("read-selected-tabs-button").click();
  await flushMany();
  assert.equal(errorDoc.element("research-sources-card").hidden, false);
  errorDoc.element("research-topic").value = "Keep this topic";
  errorDoc.element("start-research-button").click();
  await flushMany();
  assert.equal(errorFake.researchRequests.length, 1);
  assert.match(errorDoc.element("research-error").textContent, /Cannot reach the local JARVIS bridge/);
  assert.equal(errorDoc.element("research-topic").value, "Keep this topic");
  assert.equal(errorDoc.element("research-sources-card").hidden, false);
  assert.equal(errorDoc.element("start-research-button").disabled, false);
  assert.equal(errorDoc.element("research-result-card").hidden, true);

  errorDoc.element("clear-research-sources-button").click();
  await flushAsync();
  assert.equal(errorDoc.element("research-sources-card").hidden, true);
  assert.equal(errorDoc.element("start-research-button").disabled, true);
  assert.match(errorDoc.element("research-status").textContent, /Captured sources cleared\./);

  const historyDoc = createSidePanelDoc().doc;
  const historyFake = createSidePanelFake({
    granted: true,
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    settings: { privacy: { ...createSettingsPrivacy(), storeConversationHistory: true } },
    openTabs: [sampleOpenTab({ tabId: 7 })],
    tabRecords: [tabRecord(7, "Example page", "https://example.com/docs", "Saved source text.")],
    researchReply: "Saved research answer.",
  });
  await initializeSidePanel(historyDoc as unknown as Document, historyFake.api);
  historyDoc.element("nav-research").click();
  historyDoc.element("load-research-tabs-button").click();
  await flushMany(2);
  const historyCheckbox = tabCheckbox(historyDoc, "research-tab-list", 0);
  historyCheckbox.checked = true;
  historyCheckbox.dispatch("change");
  historyDoc.element("read-selected-tabs-button").click();
  await flushMany();
  historyDoc.element("research-topic").value = "Saved topic";
  historyDoc.element("start-research-button").click();
  await flushMany();
  assert.equal(historyDoc.element("research-result-text").textContent, "Saved research answer.");
  assert.match(historyDoc.element("research-result-note").textContent, /Saved to local history without page context/);
  assert.match(historyDoc.element("research-status").textContent, /Research reply received and saved to local history/);
  assert.equal(historyFake.conversations.length, 1);
  assert.equal(historyFake.conversations[0]?.title, "Research: Saved topic");
  assert.equal(historyFake.conversations[0]?.messages[0]?.text, "Research: Saved topic");
  assert.equal(historyFake.conversations[0]?.messages[1]?.text, "Saved research answer.");
  assert.doesNotMatch(JSON.stringify(historyFake.conversations), /Saved source text|https:\/\/example\.com/);

  const listErrorDoc = createSidePanelDoc().doc;
  const listErrorFake = createSidePanelFake({
    openTabsError: { code: "TAB_LIST_FAILED", message: "WTJSE could not read the open tabs." },
  });
  await initializeSidePanel(listErrorDoc as unknown as Document, listErrorFake.api);
  listErrorDoc.element("nav-open-tabs").click();
  listErrorDoc.element("refresh-open-tabs-button").click();
  await flushMany(2);
  assert.match(listErrorDoc.element("open-tabs-error").textContent, /could not read the open tabs/);
  assert.equal(listErrorDoc.element("open-tabs-list").children.length, 0);
  assert.equal(listErrorDoc.element("open-tabs-empty").hidden, false);
});

test("Send to Saarthi sends an explicit handoff only to JARVIS and validates input", async () => {
  const { doc, pages } = createSidePanelDoc();
  const fake = createSidePanelFake({
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
  });
  const controller = await initializeSidePanel(doc as unknown as Document, fake.api);
  assert.equal(doc.element("saarthi-jarvis-status-label").textContent, "Connected");
  assert.equal(doc.element("saarthi-handoff-result-card").hidden, true);
  assert.equal(fake.saarthiHandoffRequests.length, 0, "no handoff is sent automatically");
  assert.equal(doc.element("send-saarthi-handoff-button").disabled, false);
  assert.equal(doc.element("send-saarthi-handoff-button").textContent, "Send handoff to JARVIS");

  controller.navigate("send-to-saarthi");
  assert.equal(pages.find((page) => page.dataset.page === "send-to-saarthi")?.hidden, false);
  assert.equal(fake.saarthiHandoffRequests.length, 0);

  doc.element("send-saarthi-handoff-button").click();
  await flushMany(2);
  assert.equal(fake.saarthiHandoffRequests.length, 0);
  assert.match(doc.element("saarthi-handoff-error").textContent, /Enter a development task for JARVIS\./);
  assert.equal(doc.element("saarthi-handoff-error").hidden, false);

  doc.element("saarthi-handoff-task").value = "  Add a health check endpoint.\r\n";
  doc.element("send-saarthi-handoff-button").click();
  await flushMany();
  assert.equal(fake.saarthiHandoffRequests.length, 1);
  const request = fake.saarthiHandoffRequests[0]!;
  assert.match(request.handoffId, /^handoff-[A-Za-z0-9-]+$/);
  assert.equal(request.task, "Add a health check endpoint.");
  assert.equal(doc.element("saarthi-handoff-result-card").hidden, false);
  assert.equal(
    doc.element("saarthi-handoff-result-text").textContent,
    "Mock JARVIS handoff prepared for Saarthi Studio. No Saarthi task was submitted.",
  );
  assert.match(
    doc.element("saarthi-handoff-result-note").textContent,
    /JARVIS prepared the handoff\. Review and confirm it in JARVIS\. WTJSE did not submit a Saarthi task\./,
  );
  assert.match(doc.element("saarthi-handoff-result-note").textContent, /Local history is off/);
  assert.match(
    doc.element("saarthi-handoff-status").textContent,
    /Handoff reply received\. Local history is off, so it was not saved\./,
  );
  assert.equal(doc.element("saarthi-handoff-error").hidden, true);
  assert.equal(doc.element("saarthi-handoff-task").value, "");
  assert.equal(doc.element("send-saarthi-handoff-button").disabled, false);
  assert.equal(doc.element("send-saarthi-handoff-button").textContent, "Send handoff to JARVIS");
  assert.equal(fake.conversations.length, 0);
});

test("Send to Saarthi handles not-prepared replies, errors and opt-in history", async () => {
  const historyDoc = createSidePanelDoc().doc;
  const historyFake = createSidePanelFake({
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    settings: { privacy: { ...createSettingsPrivacy(), storeConversationHistory: true } },
    saarthiHandoffReply: "Draft ready in JARVIS.",
  });
  await initializeSidePanel(historyDoc as unknown as Document, historyFake.api);
  historyDoc.element("saarthi-handoff-task").value = "Add a settings page";
  historyDoc.element("send-saarthi-handoff-button").click();
  await flushMany();
  assert.equal(historyFake.saarthiHandoffRequests.length, 1);
  assert.equal(historyFake.conversations.length, 1);
  assert.equal(historyFake.conversations[0]?.title, "Saarthi handoff: Add a settings page");
  assert.equal(historyFake.conversations[0]?.messages[0]?.text, "Saarthi handoff: Add a settings page");
  assert.equal(historyFake.conversations[0]?.messages[1]?.text, "Draft ready in JARVIS.");
  assert.match(historyDoc.element("saarthi-handoff-result-note").textContent, /Saved to local history\./);
  assert.match(
    historyDoc.element("saarthi-handoff-status").textContent,
    /Handoff reply received and saved to local history\./,
  );
  assert.doesNotMatch(
    JSON.stringify(historyFake.conversations),
    /bridge-token|password|SAARTHI_HOST_TOKEN|allowWrites|permissions/i,
  );

  const errorDoc = createSidePanelDoc().doc;
  const errorFake = createSidePanelFake({
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    saarthiHandoffError: {
      code: "JARVIS_UNAVAILABLE",
      message: "Cannot reach the local JARVIS bridge.",
    },
  });
  await initializeSidePanel(errorDoc as unknown as Document, errorFake.api);
  errorDoc.element("saarthi-handoff-task").value = "Keep this task";
  errorDoc.element("send-saarthi-handoff-button").click();
  await flushMany();
  assert.equal(errorFake.saarthiHandoffRequests.length, 1);
  assert.match(errorDoc.element("saarthi-handoff-error").textContent, /Cannot reach the local JARVIS bridge\./);
  assert.equal(errorDoc.element("saarthi-handoff-error").dataset.tone, "error");
  assert.equal(errorDoc.element("saarthi-handoff-status").hidden, true);
  assert.equal(errorDoc.element("saarthi-handoff-result-card").hidden, true);
  assert.equal(errorDoc.element("saarthi-handoff-task").value, "Keep this task");
  assert.equal(errorDoc.element("send-saarthi-handoff-button").disabled, false);
  assert.equal(errorDoc.element("send-saarthi-handoff-button").textContent, "Send handoff to JARVIS");

  const noDoc = createSidePanelDoc().doc;
  const noFake = createSidePanelFake({
    jarvisGranted: true,
    jarvisStatus: CONNECTED_JARVIS,
    saarthiHandoffAccepted: false,
    saarthiHandoffReply: "No Saarthi project is available. Nothing was submitted.",
  });
  await initializeSidePanel(noDoc as unknown as Document, noFake.api);
  noDoc.element("saarthi-handoff-task").value = "Add tests";
  noDoc.element("send-saarthi-handoff-button").click();
  await flushMany();
  assert.equal(noDoc.element("saarthi-handoff-result-card").hidden, false);
  assert.equal(
    noDoc.element("saarthi-handoff-result-text").textContent,
    "No Saarthi project is available. Nothing was submitted.",
  );
  assert.match(noDoc.element("saarthi-handoff-result-note").textContent, /JARVIS did not prepare the handoff/);
  assert.match(noDoc.element("saarthi-handoff-result-note").textContent, /WTJSE did not submit a Saarthi task/);

  const longDoc = createSidePanelDoc().doc;
  const longFake = createSidePanelFake({ jarvisGranted: true, jarvisStatus: CONNECTED_JARVIS });
  await initializeSidePanel(longDoc as unknown as Document, longFake.api);
  longDoc.element("saarthi-handoff-task").value = "x".repeat(5001);
  longDoc.element("send-saarthi-handoff-button").click();
  await flushMany(2);
  assert.equal(longFake.saarthiHandoffRequests.length, 0);
  assert.match(longDoc.element("saarthi-handoff-error").textContent, /limited to 5000 characters/);
});
