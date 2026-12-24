import { test } from "node:test";
import assert from "node:assert/strict";
import { isBrowserContextRecord } from "../src/context/context-record";
import {
  defaultPrivacyFilter,
  isSensitiveQueryKey,
  sanitizePageText,
  sanitizeText,
  sanitizeUrl,
  type RawBrowserContextRecord,
} from "../src/security/privacy-filter";
import {
  hasJarvisAccess,
  hasSiteAccess,
  JARVIS_HOST_ORIGINS,
  PERMISSION_EXPLANATIONS,
  requestJarvisAccess,
  requestSiteAccess,
  REQUIRED_PERMISSIONS,
  revokeJarvisAccess,
  revokeSiteAccess,
  SITE_ACCESS_ORIGINS,
  type PermissionsApiLike,
} from "../src/security/permissions";
import { cloneDefaultSettings, DEFAULT_EXTENSION_SETTINGS } from "../src/shared/settings";

function rawRecord(): RawBrowserContextRecord {
  return {
    schemaVersion: 1,
    recordId: "record-1",
    capturedAt: "2026-12-24T10:00:00.000Z",
    tab: {
      tabId: 4,
      windowId: 2,
      title: "Bank account",
      url: "https://user:pass@example.com/account?q=hello&token=SECRET_TOKEN#fragment",
      favIconUrl: "https://example.com/favicon.ico?key=SECRET_ICON",
      active: true,
      pinned: false,
      incognito: false,
    },
    pageTitle: "Bank account form",
    url: "https://user:pass@example.com/account?q=hello&token=SECRET_TOKEN#fragment",
    selectionText: "my selected text",
    pageText: "RAW PAGE TEXT SECRET",
    formValues: { password: "hunter2", email: "person@example.com" },
    credentials: { username: "person", password: "hunter2" },
    cookies: ["sid=SECRET_COOKIE"],
    localStorage: { auth: "SECRET_LOCAL" },
    tokens: { access: "SECRET_ACCESS" },
  };
}

test("privacy filter drops form values, credentials, cookies, storage and page text", () => {
  const filtered = defaultPrivacyFilter.filter(rawRecord());
  const serialized = JSON.stringify(filtered);

  for (const secret of [
    "hunter2",
    "person@example.com",
    "SECRET_TOKEN",
    "SECRET_COOKIE",
    "SECRET_LOCAL",
    "SECRET_ACCESS",
    "RAW PAGE TEXT",
    "my selected text",
    "user:pass",
  ]) {
    assert.ok(!serialized.includes(secret), `filtered record leaked ${secret}`);
  }
  for (const key of [
    "formValues",
    "credentials",
    "cookies",
    "localStorage",
    "tokens",
    "pageText",
    "password",
  ]) {
    assert.equal(Object.hasOwn(filtered, key), false, `top-level ${key} must not exist`);
  }
  assert.equal(filtered.url, "https://example.com/account?q=hello");
  assert.equal(filtered.tab.url, "https://example.com/account?q=hello");
  assert.equal(filtered.selectionText, null);
  assert.equal(filtered.privacy.filtered, true);
  for (const omitted of [
    "formValues",
    "credentials",
    "cookies",
    "localStorage",
    "tokens",
    "pageText",
    "selectionText",
  ]) {
    assert.ok(filtered.privacy.omittedFields.includes(omitted), `missing ${omitted}`);
  }
  assert.equal(isBrowserContextRecord(filtered), true);
});

test("selection is kept only with explicit opt-in and is still bounded", () => {
  const raw = rawRecord();
  raw.selectionText = "x".repeat(3000);
  const filtered = defaultPrivacyFilter.filter(raw, { allowSelection: true });
  assert.ok(filtered.selectionText);
  assert.equal(filtered.selectionText?.length, 2000);
  assert.ok(!filtered.privacy.omittedFields.includes("selectionText"));
  assert.ok(filtered.privacy.omittedFields.includes("formValues"));
  assert.ok(filtered.privacy.omittedFields.includes("pageText"));

  const withoutTitle = defaultPrivacyFilter.filter(raw, { allowPageTitle: false });
  assert.equal(withoutTitle.pageTitle, "");
  assert.ok(withoutTitle.privacy.omittedFields.includes("pageTitle"));
  const serialized = JSON.stringify(filtered);
  assert.doesNotMatch(serialized, /hunter2|SECRET_|RAW PAGE TEXT/);
  assert.equal(Object.hasOwn(filtered, "formValues"), false);
  assert.equal(Object.hasOwn(filtered, "credentials"), false);
});

test("page text is dropped by default and kept only with explicit page-capture opt-in", () => {
  const raw = rawRecord();
  raw.pageText = "  Visible page text\n\nwith   spaces\u0000 and a secret token=abc  ";
  const filtered = defaultPrivacyFilter.filter(raw);
  assert.equal(Object.hasOwn(filtered, "pageText"), false);
  assert.ok(filtered.privacy.omittedFields.includes("pageText"));

  const withPage = defaultPrivacyFilter.filter(raw, {
    allowSelection: true,
    allowPageText: true,
  });
  assert.equal(
    withPage.pageText,
    "Visible page text\n\nwith spaces and a secret token=abc",
  );
  assert.ok(!withPage.privacy.omittedFields.includes("pageText"));
  assert.equal(isBrowserContextRecord(withPage), true);
  assert.doesNotMatch(JSON.stringify(withPage), /hunter2|SECRET_|person@example\.com/);

  const longText = defaultPrivacyFilter.filter(
    { ...raw, pageText: "y".repeat(9000) },
    { allowPageText: true },
  );
  assert.equal(longText.pageText?.length, 8000);
  assert.equal(sanitizePageText("a\u0000b\r\r\nc", 4), "a b");
});

test("context guard validates pageText bounds and omission consistency", () => {
  const raw = rawRecord();
  const filtered = defaultPrivacyFilter.filter(raw, {
    allowSelection: true,
    allowPageText: true,
  });
  assert.equal(isBrowserContextRecord(filtered), true);
  assert.equal(isBrowserContextRecord({ ...filtered, pageText: 42 }), false);
  assert.equal(isBrowserContextRecord({ ...filtered, pageText: "x".repeat(8001) }), false);
  assert.equal(
    isBrowserContextRecord({
      ...filtered,
      privacy: { filtered: true, omittedFields: ["pageText"] },
    }),
    false,
  );
  assert.equal(
    isBrowserContextRecord({
      ...filtered,
      privacy: { filtered: true, omittedFields: ["selectionText"] },
    }),
    false,
  );
  assert.equal(isBrowserContextRecord({ ...filtered, password: "x" }), false);
});

test("URL sanitization rejects unsafe schemes and strips sensitive query values", () => {
  assert.equal(sanitizeUrl("https://example.com/path?q=hello&token=abc&safe=1#hash"), "https://example.com/path?q=hello&safe=1");
  assert.equal(sanitizeUrl("https://alice:secret@example.com/x?password=p&api_key=k"), "https://example.com/x");
  assert.equal(sanitizeUrl("http://example.com/path"), "http://example.com/path");
  assert.equal(sanitizeUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeUrl("data:text/html,hello"), "");
  assert.equal(sanitizeUrl("file:///etc/passwd"), "");
  assert.equal(sanitizeUrl("not a url"), "");
  assert.equal(sanitizeUrl(""), "");
  assert.equal(isSensitiveQueryKey("access_token"), true);
  assert.equal(isSensitiveQueryKey("session_id"), true);
  assert.equal(isSensitiveQueryKey("q"), false);
  assert.equal(isSensitiveQueryKey("page"), false);
  assert.equal(sanitizeText("  hello\u0000world\nnext  ", 300), "hello world next");
  assert.equal(sanitizeText("abcdef", 3), "abc");
});

test("context record guard rejects raw sensitive fields and unfiltered records", () => {
  const filtered = defaultPrivacyFilter.filter(rawRecord());
  assert.equal(isBrowserContextRecord(filtered), true);
  assert.equal(isBrowserContextRecord({ ...filtered, formValues: { password: "x" } }), false);
  assert.equal(isBrowserContextRecord({ ...filtered, credentials: { token: "x" } }), false);
  assert.equal(isBrowserContextRecord({ ...filtered, cookies: [] }), false);
  assert.equal(isBrowserContextRecord({ ...filtered, privacy: { filtered: false, omittedFields: [] } }), false);
  assert.equal(isBrowserContextRecord({ ...filtered, schemaVersion: 2 }), false);
  assert.equal(isBrowserContextRecord(null), false);
  assert.equal(isBrowserContextRecord([]), false);
  assert.equal(isBrowserContextRecord({ ...filtered, recordId: "" }), false);
  assert.equal(isBrowserContextRecord({ ...filtered, capturedAt: 12 }), false);
  assert.equal(isBrowserContextRecord({ ...filtered, selectionText: 12 }), false);
});

test("permission architecture covers required permissions and explicit optional access", () => {
  assert.deepEqual([...REQUIRED_PERMISSIONS], [
    "tabs",
    "storage",
    "sidePanel",
    "scripting",
    "activeTab",
  ]);
  assert.deepEqual([...SITE_ACCESS_ORIGINS], ["http://*/*", "https://*/*"]);
  assert.deepEqual([...JARVIS_HOST_ORIGINS], ["http://127.0.0.1/*", "http://localhost/*"]);
  for (const permission of REQUIRED_PERMISSIONS) {
    const entry = PERMISSION_EXPLANATIONS.find((item) => item.id === permission);
    assert.ok(entry, `missing explanation for ${permission}`);
    assert.equal(entry?.kind, "required");
    assert.ok((entry?.why.length ?? 0) > 20);
    assert.ok((entry?.browserPrompt.length ?? 0) > 10);
  }
  const optional = PERMISSION_EXPLANATIONS.find((item) => item.id === "optional_host_permissions");
  assert.equal(optional?.kind, "optional_host");
  assert.match(optional?.why ?? "", /not requested at install/i);
  assert.match(optional?.browserPrompt ?? "", /all websites/i);
  assert.ok(optional?.why.includes("Read current page"));
  const localJarvis = PERMISSION_EXPLANATIONS.find((item) => item.id === "optional_local_jarvis");
  assert.equal(localJarvis?.kind, "optional_host");
  assert.match(localJarvis?.why ?? "", /127\.0\.0\.1/);
  assert.match(localJarvis?.why ?? "", /not requested at install/i);
});

test("site access helpers call the permissions API and fail closed on errors", async () => {
  const calls: Array<{ method: string; origins: string[] }> = [];
  let granted = false;
  const api: PermissionsApiLike = {
    contains: async (permissions) => {
      calls.push({ method: "contains", origins: permissions.origins });
      return granted;
    },
    request: async (permissions) => {
      calls.push({ method: "request", origins: permissions.origins });
      granted = true;
      return true;
    },
    remove: async (permissions) => {
      calls.push({ method: "remove", origins: permissions.origins });
      granted = false;
      return true;
    },
  };
  assert.equal(await hasSiteAccess(api), false);
  assert.equal(await requestSiteAccess(api), true);
  assert.equal(await hasSiteAccess(api), true);
  assert.equal(await revokeSiteAccess(api), true);
  assert.equal(await hasSiteAccess(api), false);
  assert.deepEqual(calls.map((call) => call.method), ["contains", "request", "contains", "remove", "contains"]);
  for (const call of calls) {
    assert.deepEqual(call.origins, ["http://*/*", "https://*/*"]);
  }

  const broken: PermissionsApiLike = {
    contains: async () => {
      throw new Error("permission API failed");
    },
    request: async () => {
      throw new Error("permission API failed");
    },
    remove: async () => {
      throw new Error("permission API failed");
    },
  };
  assert.equal(await hasSiteAccess(broken), false);
  assert.equal(await requestSiteAccess(broken), false);
  assert.equal(await revokeSiteAccess(broken), false);
});

test("local JARVIS access helpers use loopback origins and fail closed", async () => {
  const calls: Array<{ method: string; origins: string[] }> = [];
  let granted = false;
  const api: PermissionsApiLike = {
    contains: async (permissions) => {
      calls.push({ method: "contains", origins: permissions.origins });
      return granted;
    },
    request: async (permissions) => {
      calls.push({ method: "request", origins: permissions.origins });
      granted = true;
      return true;
    },
    remove: async (permissions) => {
      calls.push({ method: "remove", origins: permissions.origins });
      granted = false;
      return true;
    },
  };
  assert.equal(await hasJarvisAccess(api), false);
  assert.equal(await requestJarvisAccess(api), true);
  assert.equal(await hasJarvisAccess(api), true);
  assert.equal(await revokeJarvisAccess(api), true);
  assert.equal(await hasJarvisAccess(api), false);
  assert.deepEqual(calls.map((call) => call.method), ["contains", "request", "contains", "remove", "contains"]);
  for (const call of calls) {
    assert.deepEqual(call.origins, ["http://127.0.0.1/*", "http://localhost/*"]);
  }
  const broken: PermissionsApiLike = {
    contains: async () => { throw new Error("permission API failed"); },
    request: async () => { throw new Error("permission API failed"); },
    remove: async () => { throw new Error("permission API failed"); },
  };
  assert.equal(await hasJarvisAccess(broken), false);
  assert.equal(await requestJarvisAccess(broken), false);
  assert.equal(await revokeJarvisAccess(broken), false);
});

test("default settings are privacy-first and clones are independent", () => {
  assert.equal(DEFAULT_EXTENSION_SETTINGS.jarvis.baseUrl, null);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.jarvis.autoConnect, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.saarthi.enabled, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.monitoring.enabled, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.monitoring.paused, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.privacy.collectPageText, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.privacy.collectSelection, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.privacy.collectTabsMetadata, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.privacy.sendAutomatically, false);
  assert.equal(DEFAULT_EXTENSION_SETTINGS.privacy.storeConversationHistory, false);
  assert.deepEqual(DEFAULT_EXTENSION_SETTINGS.ui, { theme: "dark", lastSidePanelPage: "home" });
  const clone = cloneDefaultSettings();
  clone.privacy.collectPageText = true;
  assert.equal(DEFAULT_EXTENSION_SETTINGS.privacy.collectPageText, false);
  assert.doesNotMatch(JSON.stringify(DEFAULT_EXTENSION_SETTINGS), /token|password|secret|apikey|api_key/i);
});
