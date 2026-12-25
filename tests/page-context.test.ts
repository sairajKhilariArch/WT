import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPageSnapshot } from "../src/content/content-script";
import {
  extractActivePageSnapshot,
  extractTabPageSnapshots,
} from "../src/background/page-context";
import {
  isExtractPageMessage,
  validatePageSnapshot,
  type PageSnapshot,
} from "../src/communication/page-snapshot";
import { createBackgroundFake } from "./helpers/fakes";

function setupExtraction() {
  const fake = createBackgroundFake();
  fake.permissionsState.siteGranted = true;
  fake.tabsState.queryResult = [
    {
      id: 7,
      windowId: 2,
      title: "Raw title",
      url: "https://example.com/docs?q=hello&token=SECRET#frag",
      favIconUrl: "https://example.com/icon.png?key=SECRET_ICON",
      active: true,
      pinned: true,
      incognito: false,
    },
  ];
  const snapshot: PageSnapshot = {
    schemaVersion: 1,
    title: "  Example page  ",
    url: "https://example.com/docs?q=hello&token=SECRET#frag",
    selectionText: "  selected words  ",
    pageText: "  Visible page text\n\nwithout forms.  ",
  };
  fake.tabsState.sendResponse = snapshot;
  return { fake, snapshot };
}

test("active page extraction requires site access and filters page text plus selection", async () => {
  const { fake } = setupExtraction();
  fake.permissionsState.siteGranted = false;
  const denied = await extractActivePageSnapshot(fake.api);
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.code, "SITE_ACCESS_NOT_GRANTED");
    assert.match(denied.error, /Grant website access/);
  }
  assert.equal(fake.tabsState.injectedFiles.length, 0);

  fake.permissionsState.siteGranted = true;
  let sentMessage: unknown = null;
  const originalSend = fake.api.tabs.sendMessage;
  fake.api.tabs.sendMessage = async (tabId, message) => {
    sentMessage = { tabId, message };
    return originalSend(tabId, message);
  };
  const result = await extractActivePageSnapshot(fake.api);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(fake.tabsState.injectedFiles, [["content/content-script.js"]]);
  const sent = sentMessage as { tabId: number; message: unknown };
  assert.equal(sent.tabId, 7);
  assert.equal(isExtractPageMessage(sent.message), true);
  assert.equal(result.record.url, "https://example.com/docs?q=hello");
  assert.equal(result.record.tab.url, "https://example.com/docs?q=hello");
  assert.equal(result.record.tab.favIconUrl, "https://example.com/icon.png");
  assert.equal(result.record.pageTitle, "Example page");
  assert.equal(result.record.pageText, "Visible page text\n\nwithout forms.");
  assert.equal(result.record.selectionText, "selected words");
  assert.equal(result.record.privacy.filtered, true);
  assert.ok(!result.record.privacy.omittedFields.includes("pageText"));
  assert.ok(!result.record.privacy.omittedFields.includes("selectionText"));
  assert.ok(result.record.privacy.omittedFields.includes("formValues"));
  assert.ok(result.record.privacy.omittedFields.includes("credentials"));
  assert.doesNotMatch(JSON.stringify(result.record), /SECRET|SECRET_ICON/);
});

test("active page extraction rejects unsupported tabs, injection errors and invalid snapshots", async () => {
  const { fake } = setupExtraction();
  fake.tabsState.queryResult = [];
  const noTab = await extractActivePageSnapshot(fake.api);
  assert.equal(noTab.ok, false);
  if (!noTab.ok) assert.equal(noTab.code, "PAGE_UNSUPPORTED");

  fake.tabsState.queryResult = [
    { id: 8, windowId: 2, title: "Chrome", url: "chrome://extensions", active: true },
  ];
  const internal = await extractActivePageSnapshot(fake.api);
  assert.equal(internal.ok, false);
  if (!internal.ok) assert.equal(internal.code, "PAGE_UNSUPPORTED");

  fake.tabsState.queryResult = [
    {
      id: 9,
      windowId: 2,
      title: "Private",
      url: "https://example.com/",
      incognito: true,
      active: true,
    },
  ];
  const incognito = await extractActivePageSnapshot(fake.api);
  assert.equal(incognito.ok, false);
  if (!incognito.ok) assert.equal(incognito.code, "PAGE_UNSUPPORTED");

  fake.tabsState.queryResult = [
    { id: 7, windowId: 2, title: "Page", url: "https://example.com/", active: true },
  ];
  fake.tabsState.sendResponse = { schemaVersion: 1, title: "Forged", url: "https://evil.example/", selectionText: null, pageText: "x" };
  const mismatch = await extractActivePageSnapshot(fake.api);
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.equal(mismatch.code, "EXTRACTION_FAILED");

  fake.tabsState.sendResponse = { schemaVersion: 1, title: "Page" };
  const invalid = await extractActivePageSnapshot(fake.api);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, "EXTRACTION_FAILED");

  fake.tabsState.sendError = new Error("Receiving end does not exist");
  const noReceiver = await extractActivePageSnapshot(fake.api);
  assert.equal(noReceiver.ok, false);
  if (!noReceiver.ok) assert.equal(noReceiver.code, "EXTRACTION_FAILED");
  fake.tabsState.sendError = null;

  fake.tabsState.injectError = new Error("Cannot access contents of the page");
  const injectFailed = await extractActivePageSnapshot(fake.api);
  assert.equal(injectFailed.ok, false);
  if (!injectFailed.ok) {
    assert.equal(injectFailed.code, "EXTRACTION_FAILED");
    assert.match(injectFailed.error, /could not access this page/);
  }
});

test("page snapshot and background extraction message validation is strict", () => {
  const valid: PageSnapshot = {
    schemaVersion: 1,
    title: "Example",
    url: "https://example.com/",
    selectionText: null,
    pageText: "Text",
  };
  assert.equal(validatePageSnapshot(valid).ok, true);
  for (const candidate of [
    null,
    {},
    { ...valid, extra: true },
    { ...valid, schemaVersion: 2 },
    { ...valid, url: "file:///etc/passwd" },
    { ...valid, title: 42 },
    { ...valid, selectionText: 12 },
    { ...valid, pageText: null },
    { ...valid, pageText: "x".repeat(9000) },
  ]) {
    assert.equal(validatePageSnapshot(candidate).ok, false);
  }
  const message = {
    source: "wtjse-background",
    protocolVersion: 1,
    type: "WTJSE_EXTRACT_PAGE",
    requestId: "extract-0001",
  };
  assert.equal(isExtractPageMessage(message), true);
  assert.equal(isExtractPageMessage({ ...message, source: "wtjse-extension" }), false);
  assert.equal(isExtractPageMessage({ ...message, extra: true }), false);
  assert.equal(isExtractPageMessage({ ...message, requestId: "short" }), false);
});

test("content script extraction excludes form controls and bounds text", () => {
  let selector = "";
  const clone = {
    innerText: "  Main heading\n\nVisible   body text  ",
    textContent: "",
    querySelectorAll(query: string) {
      selector = query;
      return [];
    },
  };
  const root = {
    cloneNode() {
      return clone;
    },
  };
  const doc = {
    title: "  Example page title  ",
    querySelector: () => null,
    body: root,
  } as unknown as Document;
  const win = {
    location: { href: "https://example.com/article" },
    getSelection: () => ({ toString: () => "  chosen words  " }),
  } as unknown as Window;

  const snapshot = extractPageSnapshot(doc, win);
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.title, "Example page title");
  assert.equal(snapshot.url, "https://example.com/article");
  assert.equal(snapshot.pageText, "Main heading\n\nVisible body text");
  assert.equal(snapshot.selectionText, "chosen words");
  for (const required of [
    "input",
    "textarea",
    "select",
    "form",
    "button",
    "script",
    "style",
    "iframe",
    "contenteditable",
    "role='textbox'",
  ]) {
    assert.ok(selector.includes(required), `selector must remove ${required}`);
  }

  const longClone = {
    innerText: "a".repeat(9000),
    textContent: "",
    querySelectorAll: () => [],
  };
  const longWin = {
    location: { href: "https://example.com/long" },
    getSelection: () => ({ toString: () => "s".repeat(2500) }),
  } as unknown as Window;
  const longDoc = {
    title: "t".repeat(400),
    querySelector: () => null,
    body: { cloneNode: () => longClone },
  } as unknown as Document;
  const bounded = extractPageSnapshot(longDoc, longWin);
  assert.equal(bounded.title.length, 300);
  assert.equal(bounded.pageText.length, 8000);
  assert.equal(bounded.selectionText?.length, 2000);

  const fallbackClone = {
    innerText: "   ",
    textContent: "Fallback text",
    querySelectorAll: () => [],
  };
  const fallbackDoc = {
    title: "",
    querySelector: () => null,
    body: { cloneNode: () => fallbackClone },
  } as unknown as Document;
  const fallbackWin = {
    location: { href: "https://example.com/fallback" },
    getSelection: () => null,
  } as unknown as Window;
  assert.equal(extractPageSnapshot(fallbackDoc, fallbackWin).pageText, "Fallback text");
});

test("selected tab extraction reads only chosen tabs, filters each and reports failures", async () => {
  const fake = createBackgroundFake();
  fake.permissionsState.siteGranted = true;
  fake.tabsState.queryResult = [
    {
      id: 7,
      windowId: 2,
      title: "First tab",
      url: "https://example.com/first?token=SECRET_A#frag",
      active: true,
      pinned: false,
      incognito: false,
    },
    {
      id: 8,
      windowId: 2,
      title: "Second tab",
      url: "https://example.com/second?keep=1&session=SECRET_B",
      active: false,
      pinned: true,
      incognito: false,
    },
    { id: 9, windowId: 2, title: "Internal", url: "chrome://extensions", active: false },
    { id: 10, windowId: 2, title: "Private", url: "https://private.example/", active: false, incognito: true },
  ];
  fake.tabsState.sendByTab = {
    7: {
      schemaVersion: 1,
      title: "  First tab  ",
      url: "https://example.com/first?token=SECRET_A#frag",
      selectionText: "  chosen words  ",
      pageText: "  First visible text.  ",
    },
    8: {
      schemaVersion: 1,
      title: "Second tab",
      url: "https://example.com/second?keep=1&session=SECRET_B",
      selectionText: "",
      pageText: "Second visible text.",
    },
  };

  const result = await extractTabPageSnapshots(fake.api, [7, 8]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0]?.tab.tabId, 7);
  assert.equal(result.records[0]?.tab.active, true);
  assert.equal(result.records[0]?.url, "https://example.com/first");
  assert.equal(result.records[0]?.pageTitle, "First tab");
  assert.equal(result.records[0]?.pageText, "First visible text.");
  assert.equal(result.records[0]?.selectionText, "chosen words");
  assert.equal(result.records[1]?.tab.tabId, 8);
  assert.equal(result.records[1]?.tab.active, false);
  assert.equal(result.records[1]?.tab.pinned, true);
  assert.equal(result.records[1]?.url, "https://example.com/second?keep=1");
  assert.equal(result.records[1]?.selectionText, null);
  assert.equal(result.records[1]?.pageText, "Second visible text.");
  assert.equal(result.records[1]?.privacy.filtered, true);
  assert.deepEqual(
    fake.tabsState.sendCalls.map((call) => call.tabId),
    [7, 8],
  );
  assert.deepEqual(fake.tabsState.injectedFiles, [
    ["content/content-script.js"],
    ["content/content-script.js"],
  ]);
  assert.deepEqual(fake.tabsState.queryCalls.at(-1), {});
  assert.doesNotMatch(JSON.stringify(result.records), /SECRET_A|SECRET_B|frag/);

  fake.permissionsState.siteGranted = false;
  const denied = await extractTabPageSnapshots(fake.api, [7]);
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.code, "SITE_ACCESS_NOT_GRANTED");
  fake.permissionsState.siteGranted = true;

  for (const bad of [[], [7, 7], [7, 8, 9, 10], [7.5], [-1]]) {
    const invalid = await extractTabPageSnapshots(fake.api, bad);
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.code, "INVALID_REQUEST");
  }

  const missing = await extractTabPageSnapshots(fake.api, [99]);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.code, "PAGE_UNSUPPORTED");
    assert.match(missing.error, /no longer open/);
  }
  const internal = await extractTabPageSnapshots(fake.api, [9]);
  assert.equal(internal.ok, false);
  if (!internal.ok) assert.equal(internal.code, "PAGE_UNSUPPORTED");
  const incognito = await extractTabPageSnapshots(fake.api, [10]);
  assert.equal(incognito.ok, false);
  if (!incognito.ok) assert.equal(incognito.code, "PAGE_UNSUPPORTED");

  fake.tabsState.sendByTab = {
    7: {
      schemaVersion: 1,
      title: "First tab",
      url: "https://example.com/first",
      selectionText: null,
      pageText: "First visible text.",
    },
    8: {
      schemaVersion: 1,
      title: "Forged",
      url: "https://evil.example/",
      selectionText: null,
      pageText: "x",
    },
  };
  const mismatch = await extractTabPageSnapshots(fake.api, [7, 8]);
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.equal(mismatch.code, "EXTRACTION_FAILED");

  fake.tabsState.injectError = new Error("blocked");
  const injectFailed = await extractTabPageSnapshots(fake.api, [7]);
  assert.equal(injectFailed.ok, false);
  if (!injectFailed.ok) assert.equal(injectFailed.code, "EXTRACTION_FAILED");
});

test("content script removal handles form controls without reading their values", () => {
  const removed: string[] = [];
  const elements = [
    { name: "input", remove: () => removed.push("input") },
    { name: "textarea", remove: () => removed.push("textarea") },
    { name: "form", remove: () => removed.push("form") },
  ];
  const clone = {
    innerText: "Safe visible text",
    textContent: "",
    querySelectorAll: () => elements,
  };
  const doc = {
    title: "Page",
    querySelector: () => null,
    body: { cloneNode: () => clone },
  } as unknown as Document;
  const win = {
    location: { href: "https://example.com/" },
    getSelection: () => ({ toString: () => "" }),
  } as unknown as Window;
  const snapshot = extractPageSnapshot(doc, win);
  assert.deepEqual(removed, ["input", "textarea", "form"]);
  assert.equal(snapshot.pageText, "Safe visible text");
  assert.equal(snapshot.selectionText, null);
});
