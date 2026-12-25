import { test } from "node:test";
import assert from "node:assert/strict";
import { listOpenTabs, MAX_OPEN_TABS } from "../src/background/open-tabs";
import type { ActiveTabMetadata } from "../src/background/page-context";
import { createBackgroundFake } from "./helpers/fakes";

function tab(overrides: ActiveTabMetadata = {}): ActiveTabMetadata {
  return {
    id: 7,
    windowId: 2,
    title: "Example page",
    url: "https://example.com/docs",
    active: false,
    pinned: false,
    incognito: false,
    ...overrides,
  };
}

test("open tab listing filters unsupported tabs and sanitizes metadata", async () => {
  const fake = createBackgroundFake();
  fake.tabsState.queryResult = [
    tab({
      id: 7,
      title: "  Docs   page  ",
      url: "https://user:pass@example.com/docs?q=hello&token=SECRET&safe=1#frag",
      active: true,
      pinned: true,
    }),
    tab({ id: 8, url: "chrome://extensions", title: "Extensions" }),
    tab({ id: 9, url: "https://private.example/", incognito: true }),
    tab({ id: 10, url: "file:///etc/passwd" }),
    tab({ id: 11, title: "", url: "http://localhost:3000/path?session=gone&view=1" }),
    { windowId: 2, title: "Missing id", url: "https://example.com/" },
  ];
  const result = await listOpenTabs(fake.api);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tabs.length, 2);
  assert.deepEqual(result.tabs[0], {
    tabId: 7,
    windowId: 2,
    title: "Docs page",
    url: "https://example.com/docs?q=hello&safe=1",
    active: true,
    pinned: true,
  });
  assert.deepEqual(result.tabs[1], {
    tabId: 11,
    windowId: 2,
    title: "Untitled page",
    url: "http://localhost:3000/path?view=1",
    active: false,
    pinned: false,
  });
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /SECRET|session=gone|user:pass|frag|incognito|chrome:\/\/|file:/i);
  assert.equal(fake.local.data.size, 0);
  assert.equal(fake.session.data.size, 0);
  assert.deepEqual(fake.tabsState.queryCalls, [{}]);
});

test("open tab listing bounds the result and reports query failures", async () => {
  const fake = createBackgroundFake();
  fake.tabsState.queryResult = Array.from({ length: 60 }, (_, index) =>
    tab({ id: 100 + index, url: `https://example.com/${index}` }),
  );
  const capped = await listOpenTabs(fake.api);
  assert.equal(capped.ok, true);
  if (capped.ok) {
    assert.equal(capped.tabs.length, MAX_OPEN_TABS);
    assert.equal(capped.tabs[0]?.tabId, 100);
    assert.equal(capped.tabs.at(-1)?.tabId, 149);
  }

  fake.tabsState.queryResult = [];
  fake.api.tabs.query = async () => {
    throw new Error("tabs permission unavailable");
  };
  const failed = await listOpenTabs(fake.api);
  assert.equal(failed.ok, false);
  if (!failed.ok) {
    assert.equal(failed.code, "TAB_LIST_FAILED");
    assert.match(failed.error, /could not read the open tabs/i);
  }
});
