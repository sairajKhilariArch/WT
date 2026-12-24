import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createConversationStore,
  isHistoryEnabled,
  MAX_CONVERSATIONS,
  MAX_HISTORY_MESSAGE_CHARS,
  MAX_MESSAGES_PER_CONVERSATION,
} from "../src/background/conversations";
import { cloneDefaultSettings, STORAGE_KEYS } from "../src/shared/settings";
import type { ConversationRecord } from "../src/shared/types";
import { MemoryStorageArea } from "./helpers/fakes";

test("conversation store saves exchanges, lists summaries and appends to a conversation", async () => {
  const storage = new MemoryStorageArea();
  const store = createConversationStore(storage);
  assert.equal(await store.list().then((items) => items.length), 0);
  assert.equal(
    await store.saveExchange({
      conversationId: "conv-test-0001",
      userText: "  What does this page explain?\n",
      assistantText: "  It explains the local bridge.\n",
    }),
    true,
  );
  const saved = await store.get("conv-test-0001");
  assert.ok(saved);
  assert.equal(saved?.title, "What does this page explain?");
  assert.equal(saved?.messageCount, 2);
  assert.deepEqual(saved?.messages.map((item) => item.role), ["user", "assistant"]);
  assert.equal(saved?.messages[0]?.text, "What does this page explain?");
  assert.equal(saved?.messages[1]?.text, "It explains the local bridge.");

  await store.saveExchange({
    conversationId: "conv-test-0001",
    userText: "Second question",
    assistantText: "Second answer",
  });
  const appended = await store.get("conv-test-0001");
  assert.equal(appended?.messageCount, 4);
  assert.equal(appended?.title, "What does this page explain?");
  assert.ok(appended?.updatedAt);

  const list = await store.list();
  assert.equal(list.length, 1);
  assert.equal(list[0]?.messageCount, 4);
  assert.equal(list[0]?.id, "conv-test-0001");

  const storedRecord = (storage.data.get(STORAGE_KEYS.conversations) as {
    conversations: ConversationRecord[];
  }).conversations[0];
  assert.deepEqual(
    Object.keys(storedRecord ?? {}).sort(),
    ["createdAt", "id", "messageCount", "messages", "title", "updatedAt"],
  );
  const serialized = JSON.stringify(storage.data.get(STORAGE_KEYS.conversations));
  assert.doesNotMatch(serialized, /pageText|formValues|credentials|cookies|password|token/i);
});

test("conversation store deletes, clears and rejects bad input", async () => {
  const storage = new MemoryStorageArea();
  const store = createConversationStore(storage);
  await store.saveExchange({
    conversationId: "conv-test-0001",
    userText: "One",
    assistantText: "Two",
  });
  await store.saveExchange({
    conversationId: "conv-test-0002",
    userText: "Three",
    assistantText: "Four",
  });
  assert.equal(await store.delete("conv-test-0001"), true);
  assert.equal(await store.delete("conv-test-0001"), false);
  assert.equal(await store.delete("bad id"), false);
  assert.equal((await store.list()).length, 1);
  assert.equal(await store.get("bad id"), null);
  assert.equal(await store.get("conv-missing-0001"), null);
  assert.equal(
    await store.saveExchange({ conversationId: "bad", userText: "x", assistantText: "y" }),
    false,
  );
  assert.equal(
    await store.saveExchange({ conversationId: "conv-test-0003", userText: " ", assistantText: "y" }),
    false,
  );
  assert.equal(
    await store.saveExchange({ conversationId: "conv-test-0003", userText: "x", assistantText: " " }),
    false,
  );
  assert.equal(await store.clear(), 1);
  assert.equal(await store.clear(), 0);
  assert.equal((await store.list()).length, 0);
});

test("conversation store bounds conversations, messages and text length", async () => {
  const storage = new MemoryStorageArea();
  const store = createConversationStore(storage);
  for (let index = 0; index < MAX_CONVERSATIONS + 5; index += 1) {
    await store.saveExchange({
      conversationId: `conv-bound-${String(index).padStart(4, "0")}`,
      userText: `Question ${index}`,
      assistantText: `Answer ${index}`,
    });
  }
  const list = await store.list();
  assert.equal(list.length, MAX_CONVERSATIONS);
  assert.equal(list[0]?.id, `conv-bound-${String(MAX_CONVERSATIONS + 4).padStart(4, "0")}`);
  assert.equal(list.at(-1)?.id, "conv-bound-0005");

  for (let index = 0; index < 60; index += 1) {
    await store.saveExchange({
      conversationId: "conv-big-0001",
      userText: "q".repeat(MAX_HISTORY_MESSAGE_CHARS + 500),
      assistantText: "a".repeat(MAX_HISTORY_MESSAGE_CHARS + 500),
    });
  }
  const big = await store.get("conv-big-0001");
  assert.equal(big?.messageCount, MAX_MESSAGES_PER_CONVERSATION);
  assert.equal(big?.messages.length, MAX_MESSAGES_PER_CONVERSATION);
  for (const message of big?.messages ?? []) {
    assert.ok(message.text.length <= MAX_HISTORY_MESSAGE_CHARS);
  }
});

test("conversation store normalizes corrupt storage and exposes storage failures", async () => {
  const storage = new MemoryStorageArea();
  storage.data.set(STORAGE_KEYS.conversations, {
    schemaVersion: 1,
    conversations: [
      null,
      { id: "bad id", title: "x", messages: [] },
      {
        id: "conv-valid-0001",
        title: "Valid",
        createdAt: "2026-12-24T10:00:00.000Z",
        updatedAt: "2026-12-24T10:00:00.000Z",
        messageCount: 2,
        messages: [
          { id: "m1", role: "user", text: "Hi", createdAt: "2026-12-24T10:00:00.000Z" },
          { id: "m2", role: "assistant", text: "Hello", createdAt: "2026-12-24T10:00:00.000Z" },
          { id: "", role: "assistant", text: "ignored", createdAt: "2026-12-24T10:00:00.000Z" },
        ],
        extra: "ignored",
      },
    ],
  });
  const store = createConversationStore(storage);
  const list = await store.list();
  assert.equal(list.length, 1);
  assert.equal(list[0]?.id, "conv-valid-0001");
  assert.equal(list[0]?.messageCount, 2);
  const normalized = await store.get("conv-valid-0001");
  assert.equal(normalized?.messages.length, 2);
  assert.equal("extra" in (normalized ?? {}), false);

  storage.data.set(STORAGE_KEYS.conversations, { schemaVersion: 2, conversations: [] });
  assert.equal((await store.list()).length, 0);

  storage.failGet = true;
  await assert.rejects(() => store.list(), /storage get failed/);
  storage.failGet = false;
  storage.failSet = true;
  await assert.rejects(
    () =>
      store.saveExchange({
        conversationId: "conv-fail-0001",
        userText: "Hello",
        assistantText: "Reply",
      }),
    /storage set failed/,
  );
});

test("history enabled flag reads the privacy setting with a safe default", async () => {
  const storage = new MemoryStorageArea();
  assert.equal(await isHistoryEnabled(storage), false);
  const settings = cloneDefaultSettings();
  settings.privacy.storeConversationHistory = true;
  storage.data.set(STORAGE_KEYS.settings, settings);
  assert.equal(await isHistoryEnabled(storage), true);
  storage.data.set(STORAGE_KEYS.settings, { schemaVersion: 1, privacy: {} });
  assert.equal(await isHistoryEnabled(storage), false);
});
