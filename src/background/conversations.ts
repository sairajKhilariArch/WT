import { isValidConversationId, JARVIS_REPLY_MAX_CHARS } from "../communication/jarvis-contract";
import { normalizeSettings, STORAGE_KEYS } from "../shared/settings";
import type {
  ConversationMessage,
  ConversationRecord,
  ConversationSummary,
} from "../shared/types";
import type { StorageAreaLike } from "./lifecycle";

export const MAX_CONVERSATIONS = 30;
export const MAX_MESSAGES_PER_CONVERSATION = 100;
export const MAX_HISTORY_MESSAGE_CHARS = JARVIS_REPLY_MAX_CHARS;
const MAX_TITLE_CHARS = 60;

interface ConversationState {
  schemaVersion: 1;
  conversations: ConversationRecord[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isMessage(value: unknown): value is ConversationMessage {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    value.id.length <= 128 &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.text === "string" &&
    value.text.length > 0 &&
    value.text.length <= MAX_HISTORY_MESSAGE_CHARS &&
    isIsoDate(value.createdAt)
  );
}

function cleanConversation(value: unknown): ConversationRecord | null {
  if (!isRecord(value) || !isValidConversationId(value.id)) return null;
  if (
    typeof value.title !== "string" ||
    !value.title ||
    value.title.length > MAX_TITLE_CHARS + 1 ||
    !isIsoDate(value.createdAt) ||
    !isIsoDate(value.updatedAt) ||
    !Array.isArray(value.messages)
  ) {
    return null;
  }
  const messages = value.messages.filter(isMessage).slice(-MAX_MESSAGES_PER_CONVERSATION);
  if (messages.length === 0) return null;
  return {
    id: value.id,
    title: cleanText(value.title, MAX_TITLE_CHARS),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    messages,
    messageCount: messages.length,
  };
}

function readState(raw: unknown): ConversationState {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.conversations)) {
    return { schemaVersion: 1, conversations: [] };
  }
  const conversations = raw.conversations
    .map(cleanConversation)
    .filter((item): item is ConversationRecord => item !== null)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_CONVERSATIONS);
  return { schemaVersion: 1, conversations };
}

function summarize(record: ConversationRecord): ConversationSummary {
  return {
    id: record.id,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    messageCount: record.messages.length,
  };
}

function newMessageId(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface ConversationStore {
  list(): Promise<ConversationSummary[]>;
  get(conversationId: string): Promise<ConversationRecord | null>;
  saveExchange(input: {
    conversationId: string;
    userText: string;
    assistantText: string;
  }): Promise<boolean>;
  delete(conversationId: string): Promise<boolean>;
  clear(): Promise<number>;
}

/**
 * Bounded local conversation history. It stores only user and assistant
 * message text and timestamps. Page context, selections, URLs, form values,
 * tokens and credentials are never written here.
 */
export function createConversationStore(
  storage: StorageAreaLike,
): ConversationStore {
  async function read(): Promise<ConversationState> {
    const stored = await storage.get(STORAGE_KEYS.conversations);
    return readState(stored[STORAGE_KEYS.conversations]);
  }

  async function write(state: ConversationState): Promise<void> {
    await storage.set({ [STORAGE_KEYS.conversations]: state });
  }

  return {
    async list() {
      const state = await read();
      return state.conversations.map(summarize);
    },

    async get(conversationId) {
      if (!isValidConversationId(conversationId)) return null;
      const state = await read();
      return state.conversations.find((item) => item.id === conversationId) ?? null;
    },

    async saveExchange(input) {
      if (!isValidConversationId(input.conversationId)) return false;
      const userText = cleanText(input.userText, MAX_HISTORY_MESSAGE_CHARS);
      const assistantText = cleanText(input.assistantText, MAX_HISTORY_MESSAGE_CHARS);
      if (!userText || !assistantText) return false;
      const now = new Date().toISOString();
      const state = await read();
      const existing = state.conversations.find(
        (item) => item.id === input.conversationId,
      );
      let record: ConversationRecord;
      if (existing) {
        const messages = [
          ...existing.messages,
          {
            id: newMessageId("msg"),
            role: "user" as const,
            text: userText,
            createdAt: now,
          },
          {
            id: newMessageId("msg"),
            role: "assistant" as const,
            text: assistantText,
            createdAt: now,
          },
        ].slice(-MAX_MESSAGES_PER_CONVERSATION);
        record = {
          ...existing,
          updatedAt: now,
          messages,
          messageCount: messages.length,
        };
      } else {
        const messages: ConversationMessage[] = [
          {
            id: newMessageId("msg"),
            role: "user",
            text: userText,
            createdAt: now,
          },
          {
            id: newMessageId("msg"),
            role: "assistant",
            text: assistantText,
            createdAt: now,
          },
        ];
        record = {
          id: input.conversationId,
          title: cleanTitle(userText),
          createdAt: now,
          updatedAt: now,
          messages,
          messageCount: messages.length,
        };
      }
      const conversations = [
        record,
        ...state.conversations.filter((item) => item.id !== record.id),
      ]
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .slice(0, MAX_CONVERSATIONS);
      await write({ schemaVersion: 1, conversations });
      return true;
    },

    async delete(conversationId) {
      if (!isValidConversationId(conversationId)) return false;
      const state = await read();
      const next = state.conversations.filter(
        (item) => item.id !== conversationId,
      );
      if (next.length === state.conversations.length) return false;
      await write({ schemaVersion: 1, conversations: next });
      return true;
    },

    async clear() {
      const state = await read();
      const count = state.conversations.length;
      if (count > 0) {
        await write({ schemaVersion: 1, conversations: [] });
      }
      return count;
    },
  };
}

function cleanTitle(userText: string): string {
  const collapsed = userText.replace(/\s+/g, " ").trim();
  return collapsed.length > MAX_TITLE_CHARS
    ? `${collapsed.slice(0, MAX_TITLE_CHARS)}…`
    : collapsed || "Conversation";
}

export async function isHistoryEnabled(storage: StorageAreaLike): Promise<boolean> {
  const stored = await storage.get(STORAGE_KEYS.settings);
  return normalizeSettings(stored[STORAGE_KEYS.settings]).privacy.storeConversationHistory;
}
