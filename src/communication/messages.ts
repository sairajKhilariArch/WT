import { isBrowserContextRecord } from "../context/context-record";
import { sanitizeUrl } from "../security/privacy-filter";
import type {
  BrowserContextRecord,
  ConnectionStatus,
  ConversationMessage,
  ConversationRecord,
  ConversationSummary,
  ExtensionSettings,
  JarvisStatusPayload,
  LifecycleState,
  OpenTabSummary,
} from "../shared/types";
import {
  isValidConversationId,
  isValidHandoffId,
  JARVIS_REPLY_MAX_CHARS,
  JARVIS_RESEARCH_MAX_SOURCES,
  JARVIS_TOKEN_MAX_CHARS,
  normalizeJarvisBaseUrl,
  validateChatMessage,
  validateJarvisPageContext,
  validateJarvisResearchSources,
  validateJarvisToken,
  validateResearchTopic,
  validateSaarthiHandoffTask,
  type JarvisPageContext,
} from "./jarvis-contract";

/**
 * Internal extension messages only. The JARVIS bridge client runs in the
 * background service worker; extension pages request actions through this
 * validated message protocol and never receive bridge tokens back.
 */
export const EXTENSION_MESSAGE_SOURCE = "wtjse-extension" as const;
export const PROTOCOL_VERSION = 1 as const;

export interface JarvisConnectionPayload {
  baseUrl: string;
  token?: string;
}

export interface SendJarvisMessagePayload {
  conversationId: string;
  message: string;
  context: JarvisPageContext | null;
}

export interface SendJarvisResearchPayload {
  conversationId: string;
  topic: string;
  sources: JarvisPageContext[];
}

export interface SendJarvisSaarthiHandoffPayload {
  handoffId: string;
  task: string;
}

export interface ConversationPayload {
  conversationId: string;
}

export interface UpdateSettingsPayload {
  storeConversationHistory: boolean;
}

export type NoPayloadRequestType =
  | "PING"
  | "GET_LIFECYCLE_STATUS"
  | "GET_JARVIS_STATUS"
  | "CHECK_JARVIS_CONNECTION"
  | "CLEAR_JARVIS_TOKEN"
  | "EXTRACT_ACTIVE_PAGE"
  | "LIST_OPEN_TABS"
  | "LIST_CONVERSATIONS"
  | "CLEAR_CONVERSATIONS"
  | "GET_SETTINGS";

export type PayloadRequestType =
  | "SAVE_JARVIS_CONNECTION"
  | "SEND_JARVIS_MESSAGE"
  | "SEND_JARVIS_RESEARCH"
  | "SEND_JARVIS_SAARTHI_HANDOFF"
  | "EXTRACT_TAB_PAGES"
  | "GET_CONVERSATION"
  | "DELETE_CONVERSATION"
  | "UPDATE_SETTINGS";

export type ExtensionRequestType = NoPayloadRequestType | PayloadRequestType;

export interface PayloadRequestMap {
  SAVE_JARVIS_CONNECTION: JarvisConnectionPayload;
  SEND_JARVIS_MESSAGE: SendJarvisMessagePayload;
  SEND_JARVIS_RESEARCH: SendJarvisResearchPayload;
  SEND_JARVIS_SAARTHI_HANDOFF: SendJarvisSaarthiHandoffPayload;
  EXTRACT_TAB_PAGES: { tabIds: number[] };
  GET_CONVERSATION: ConversationPayload;
  DELETE_CONVERSATION: ConversationPayload;
  UPDATE_SETTINGS: UpdateSettingsPayload;
}

interface RequestBase<T extends ExtensionRequestType> {
  source: typeof EXTENSION_MESSAGE_SOURCE;
  protocolVersion: typeof PROTOCOL_VERSION;
  type: T;
  requestId: string;
  sentAt: string;
}

type NoPayloadRequest = {
  [T in NoPayloadRequestType]: RequestBase<T>;
}[NoPayloadRequestType];

type PayloadRequest = {
  [T in PayloadRequestType]: RequestBase<T> & { payload: PayloadRequestMap[T] };
}[PayloadRequestType];

export type ExtensionRequest = NoPayloadRequest | PayloadRequest;

export const EXTENSION_ERROR_CODES = [
  "INVALID_MESSAGE",
  "UNTRUSTED_SENDER",
  "UNSUPPORTED_MESSAGE",
  "INTERNAL_ERROR",
  "INVALID_REQUEST",
  "JARVIS_NOT_CONFIGURED",
  "JARVIS_PERMISSION_REQUIRED",
  "JARVIS_AUTHENTICATION_FAILED",
  "JARVIS_UNAVAILABLE",
  "JARVIS_MODEL_UNAVAILABLE",
  "JARVIS_INVALID_REQUEST",
  "JARVIS_INVALID_RESPONSE",
  "SITE_ACCESS_NOT_GRANTED",
  "PAGE_UNSUPPORTED",
  "EXTRACTION_FAILED",
  "TAB_LIST_FAILED",
  "STORAGE_ERROR",
  "NOT_FOUND",
] as const;

export type ExtensionErrorCode = (typeof EXTENSION_ERROR_CODES)[number];

export interface JarvisChatPayload {
  conversationId: string;
  reply: string;
  createdAt: string;
  historySaved: boolean;
}

export interface JarvisSaarthiHandoffPayload {
  handoffId: string;
  accepted: boolean;
  reply: string;
  createdAt: string;
  historySaved: boolean;
}

export type ExtensionResponse =
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "LIFECYCLE_STATUS";
      data: LifecycleState;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "PONG";
      data: {
        extensionVersion: string;
        workerStartedAt: string | null;
      };
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "JARVIS_STATUS";
      data: JarvisStatusPayload;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "JARVIS_CHAT";
      data: JarvisChatPayload;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "JARVIS_RESEARCH";
      data: JarvisChatPayload;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "JARVIS_SAARTHI_HANDOFF";
      data: JarvisSaarthiHandoffPayload;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "PAGE_CONTEXT";
      data: BrowserContextRecord;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "OPEN_TABS";
      data: OpenTabSummary[];
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "TAB_PAGES";
      data: BrowserContextRecord[];
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "CONVERSATION_LIST";
      data: ConversationSummary[];
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "CONVERSATION";
      data: ConversationRecord;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "CONVERSATION_DELETED";
      data: { conversationId: string; deleted: boolean };
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "CONVERSATIONS_CLEARED";
      data: { cleared: number };
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: true;
      type: "SETTINGS";
      data: ExtensionSettings;
    }
  | {
      source: typeof EXTENSION_MESSAGE_SOURCE;
      protocolVersion: typeof PROTOCOL_VERSION;
      requestId: string;
      ok: false;
      error: string;
      code: ExtensionErrorCode;
    };

export interface MessageSenderLike {
  id?: string;
  url?: string;
  origin?: string;
  tab?: { id?: number; url?: string } | null;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const BASE_REQUEST_KEYS = ["source", "protocolVersion", "type", "requestId", "sentAt"];
const PAYLOAD_REQUEST_TYPES = new Set<PayloadRequestType>([
  "SAVE_JARVIS_CONNECTION",
  "SEND_JARVIS_MESSAGE",
  "SEND_JARVIS_RESEARCH",
  "SEND_JARVIS_SAARTHI_HANDOFF",
  "EXTRACT_TAB_PAGES",
  "GET_CONVERSATION",
  "DELETE_CONVERSATION",
  "UPDATE_SETTINGS",
]);
const NO_PAYLOAD_REQUEST_TYPES = new Set<NoPayloadRequestType>([
  "PING",
  "GET_LIFECYCLE_STATUS",
  "GET_JARVIS_STATUS",
  "CHECK_JARVIS_CONNECTION",
  "CLEAR_JARVIS_TOKEN",
  "EXTRACT_ACTIVE_PAGE",
  "LIST_OPEN_TABS",
  "LIST_CONVERSATIONS",
  "CLEAR_CONVERSATIONS",
  "GET_SETTINGS",
]);
const CONNECTION_STATES = new Set([
  "connected",
  "connecting",
  "disconnected",
  "not_configured",
  "authentication_failed",
  "service_unavailable",
  "model_unavailable",
]);
const ERROR_CODE_SET = new Set<string>(EXTENSION_ERROR_CODES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 64 &&
    !Number.isNaN(Date.parse(value))
  );
}

function hasExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  required: readonly string[] = allowed,
): boolean {
  const keys = Object.keys(value);
  return (
    keys.every((key) => allowed.includes(key)) &&
    required.every((key) => Object.hasOwn(value, key))
  );
}

export function isValidRequestId(value: unknown): value is string {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value);
}

function isLifecycleState(value: unknown): value is LifecycleState {
  if (!isRecord(value)) return false;
  return (
    value.schemaVersion === 1 &&
    typeof value.installId === "string" &&
    typeof value.workerStarts === "number" &&
    typeof value.version === "string" &&
    Array.isArray(value.recentEvents)
  );
}

function isConnectionStatus(value: unknown): value is ConnectionStatus {
  if (!isRecord(value)) return false;
  return (
    hasExactKeys(value, ["provider", "state", "label", "detail", "checkedAt"]) &&
    value.provider === "jarvis" &&
    typeof value.state === "string" &&
    CONNECTION_STATES.has(value.state) &&
    typeof value.label === "string" &&
    value.label.length <= 120 &&
    typeof value.detail === "string" &&
    value.detail.length <= 300 &&
    (value.checkedAt === null ||
      (typeof value.checkedAt === "string" && !Number.isNaN(Date.parse(value.checkedAt))))
  );
}

function isTabId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 2147483647
  );
}

function isWindowId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= -1 &&
    value <= 2147483647
  );
}

function isOpenTabSummary(value: unknown): value is OpenTabSummary {
  if (!isRecord(value)) return false;
  return (
    hasExactKeys(value, [
      "tabId",
      "windowId",
      "title",
      "url",
      "active",
      "pinned",
    ]) &&
    isTabId(value.tabId) &&
    isWindowId(value.windowId) &&
    typeof value.title === "string" &&
    value.title.length >= 1 &&
    value.title.length <= 300 &&
    typeof value.url === "string" &&
    value.url.length <= 2048 &&
    sanitizeUrl(value.url) === value.url &&
    typeof value.active === "boolean" &&
    typeof value.pinned === "boolean"
  );
}

function isJarvisChatData(value: unknown): value is JarvisChatPayload {
  if (!isRecord(value)) return false;
  return (
    hasExactKeys(value, ["conversationId", "reply", "createdAt", "historySaved"]) &&
    isValidConversationId(value.conversationId) &&
    typeof value.reply === "string" &&
    value.reply.length > 0 &&
    value.reply.length <= JARVIS_REPLY_MAX_CHARS + 1 &&
    typeof value.createdAt === "string" &&
    !Number.isNaN(Date.parse(value.createdAt)) &&
    typeof value.historySaved === "boolean"
  );
}

function isJarvisSaarthiHandoffData(
  value: unknown,
): value is JarvisSaarthiHandoffPayload {
  if (!isRecord(value)) return false;
  return (
    hasExactKeys(value, [
      "handoffId",
      "accepted",
      "reply",
      "createdAt",
      "historySaved",
    ]) &&
    isValidHandoffId(value.handoffId) &&
    typeof value.accepted === "boolean" &&
    typeof value.reply === "string" &&
    value.reply.length > 0 &&
    value.reply.length <= JARVIS_REPLY_MAX_CHARS + 1 &&
    typeof value.createdAt === "string" &&
    !Number.isNaN(Date.parse(value.createdAt)) &&
    typeof value.historySaved === "boolean"
  );
}

export function isJarvisStatusPayload(value: unknown): value is JarvisStatusPayload {
  if (!isRecord(value)) return false;
  return (
    hasExactKeys(value, [
      "status",
      "baseUrl",
      "hasToken",
      "localAccessGranted",
      "autoConnect",
    ]) &&
    isConnectionStatus(value.status) &&
    (value.baseUrl === null ||
      (typeof value.baseUrl === "string" && value.baseUrl.length <= 200)) &&
    typeof value.hasToken === "boolean" &&
    typeof value.localAccessGranted === "boolean" &&
    typeof value.autoConnect === "boolean"
  );
}

function isExtensionSettings(value: unknown): value is ExtensionSettings {
  if (!isRecord(value)) return false;
  if (!hasExactKeys(value, ["schemaVersion", "jarvis", "saarthi", "privacy", "monitoring", "ui"])) {
    return false;
  }
  if (value.schemaVersion !== 1 || !isRecord(value.jarvis) || !isRecord(value.saarthi)) {
    return false;
  }
  if (!isRecord(value.privacy) || !isRecord(value.monitoring) || !isRecord(value.ui)) {
    return false;
  }
  const jarvis = value.jarvis;
  const saarthi = value.saarthi;
  const privacy = value.privacy;
  const monitoring = value.monitoring;
  const ui = value.ui;
  const pages = [
    "home",
    "ask-jarvis",
    "current-page",
    "open-tabs",
    "research",
    "send-to-saarthi",
    "history",
    "settings",
  ];
  return (
    hasExactKeys(jarvis, ["baseUrl", "autoConnect"]) &&
    (jarvis.baseUrl === null ||
      (typeof jarvis.baseUrl === "string" && jarvis.baseUrl.length <= 200)) &&
    typeof jarvis.autoConnect === "boolean" &&
    hasExactKeys(saarthi, ["enabled"]) &&
    typeof saarthi.enabled === "boolean" &&
    hasExactKeys(privacy, [
      "collectPageText",
      "collectSelection",
      "collectTabsMetadata",
      "sendAutomatically",
      "storeConversationHistory",
    ]) &&
    typeof privacy.collectPageText === "boolean" &&
    typeof privacy.collectSelection === "boolean" &&
    typeof privacy.collectTabsMetadata === "boolean" &&
    typeof privacy.sendAutomatically === "boolean" &&
    typeof privacy.storeConversationHistory === "boolean" &&
    hasExactKeys(monitoring, ["enabled", "paused"]) &&
    typeof monitoring.enabled === "boolean" &&
    typeof monitoring.paused === "boolean" &&
    hasExactKeys(ui, ["theme", "lastSidePanelPage"]) &&
    ui.theme === "dark" &&
    typeof ui.lastSidePanelPage === "string" &&
    pages.includes(ui.lastSidePanelPage)
  );
}

function isConversationMessage(value: unknown): value is ConversationMessage {
  if (!isRecord(value)) return false;
  return (
    hasExactKeys(value, ["id", "role", "text", "createdAt"]) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    value.id.length <= 128 &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.text === "string" &&
    value.text.length > 0 &&
    value.text.length <= JARVIS_REPLY_MAX_CHARS + 1 &&
    typeof value.createdAt === "string" &&
    !Number.isNaN(Date.parse(value.createdAt))
  );
}

function isConversationSummary(value: unknown): value is ConversationSummary {
  if (!isRecord(value)) return false;
  return (
    hasExactKeys(value, ["id", "title", "createdAt", "updatedAt", "messageCount"]) &&
    isValidConversationId(value.id) &&
    typeof value.title === "string" &&
    value.title.length > 0 &&
    value.title.length <= 80 &&
    typeof value.createdAt === "string" &&
    !Number.isNaN(Date.parse(value.createdAt)) &&
    typeof value.updatedAt === "string" &&
    !Number.isNaN(Date.parse(value.updatedAt)) &&
    typeof value.messageCount === "number" &&
    Number.isInteger(value.messageCount) &&
    value.messageCount >= 0
  );
}

function isConversationRecord(value: unknown): value is ConversationRecord {
  if (!isRecord(value)) return false;
  if (
    !hasExactKeys(value, [
      "id",
      "title",
      "createdAt",
      "updatedAt",
      "messageCount",
      "messages",
    ])
  ) {
    return false;
  }
  if (
    !isValidConversationId(value.id) ||
    typeof value.title !== "string" ||
    !value.title ||
    value.title.length > 80 ||
    typeof value.createdAt !== "string" ||
    Number.isNaN(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== "string" ||
    Number.isNaN(Date.parse(value.updatedAt)) ||
    typeof value.messageCount !== "number" ||
    !Number.isInteger(value.messageCount) ||
    value.messageCount < 0
  ) {
    return false;
  }
  if (!Array.isArray(value.messages) || !value.messages.every(isConversationMessage)) {
    return false;
  }
  return value.messageCount === value.messages.length;
}

function validateRequestPayload(
  type: PayloadRequestType,
  payload: unknown,
): { ok: true } | { ok: false; error: string } {
  if (!isRecord(payload)) {
    return { ok: false, error: "Message payload must be an object." };
  }
  switch (type) {
    case "SAVE_JARVIS_CONNECTION": {
      if (!hasExactKeys(payload, ["baseUrl", "token"], ["baseUrl"])) {
        return { ok: false, error: "Save connection payload has an invalid shape." };
      }
      if (!normalizeJarvisBaseUrl(payload.baseUrl).ok) {
        return { ok: false, error: "The JARVIS bridge address is invalid." };
      }
      if (Object.hasOwn(payload, "token")) {
        if (
          typeof payload.token !== "string" ||
          payload.token.length > JARVIS_TOKEN_MAX_CHARS ||
          !validateJarvisToken(payload.token).ok
        ) {
          return { ok: false, error: "The JARVIS bridge token is invalid." };
        }
      }
      return { ok: true };
    }
    case "SEND_JARVIS_MESSAGE": {
      if (
        !hasExactKeys(payload, ["conversationId", "message", "context"])
      ) {
        return { ok: false, error: "Send message payload has an invalid shape." };
      }
      if (!isValidConversationId(payload.conversationId)) {
        return { ok: false, error: "Invalid conversation id." };
      }
      if (!validateChatMessage(payload.message).ok) {
        return { ok: false, error: "Invalid chat message." };
      }
      if (payload.context !== null && !validateJarvisPageContext(payload.context)) {
        return { ok: false, error: "Invalid page context payload." };
      }
      return { ok: true };
    }
    case "SEND_JARVIS_RESEARCH": {
      if (!hasExactKeys(payload, ["conversationId", "topic", "sources"])) {
        return { ok: false, error: "Send research payload has an invalid shape." };
      }
      if (!isValidConversationId(payload.conversationId)) {
        return { ok: false, error: "Invalid conversation id." };
      }
      if (!validateResearchTopic(payload.topic).ok) {
        return { ok: false, error: "Invalid research topic." };
      }
      if (!validateJarvisResearchSources(payload.sources)) {
        return { ok: false, error: "Invalid research sources." };
      }
      return { ok: true };
    }
    case "SEND_JARVIS_SAARTHI_HANDOFF": {
      if (!hasExactKeys(payload, ["handoffId", "task"])) {
        return { ok: false, error: "Send handoff payload has an invalid shape." };
      }
      if (!isValidHandoffId(payload.handoffId)) {
        return { ok: false, error: "Invalid handoff id." };
      }
      if (!validateSaarthiHandoffTask(payload.task).ok) {
        return { ok: false, error: "Invalid development task." };
      }
      return { ok: true };
    }
    case "EXTRACT_TAB_PAGES": {
      if (!hasExactKeys(payload, ["tabIds"]) || !Array.isArray(payload.tabIds)) {
        return { ok: false, error: "Extract tabs payload has an invalid shape." };
      }
      const ids = payload.tabIds;
      if (
        ids.length < 1 ||
        ids.length > JARVIS_RESEARCH_MAX_SOURCES ||
        !ids.every(isTabId) ||
        new Set(ids).size !== ids.length
      ) {
        return {
          ok: false,
          error: `Select between 1 and ${JARVIS_RESEARCH_MAX_SOURCES} unique tabs.`,
        };
      }
      return { ok: true };
    }
    case "GET_CONVERSATION":
    case "DELETE_CONVERSATION": {
      if (!hasExactKeys(payload, ["conversationId"])) {
        return { ok: false, error: "Conversation payload has an invalid shape." };
      }
      if (!isValidConversationId(payload.conversationId)) {
        return { ok: false, error: "Invalid conversation id." };
      }
      return { ok: true };
    }
    case "UPDATE_SETTINGS": {
      if (!hasExactKeys(payload, ["storeConversationHistory"])) {
        return { ok: false, error: "Settings payload has an invalid shape." };
      }
      if (typeof payload.storeConversationHistory !== "boolean") {
        return { ok: false, error: "Invalid settings value." };
      }
      return { ok: true };
    }
  }
}

export function validateExtensionMessage(
  value: unknown,
): { ok: true; message: ExtensionRequest } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: "Message must be an object." };
  }
  if (value.source !== EXTENSION_MESSAGE_SOURCE) {
    return { ok: false, error: "Unknown message source." };
  }
  if (value.protocolVersion !== PROTOCOL_VERSION) {
    return { ok: false, error: "Unsupported protocol version." };
  }
  if (typeof value.type !== "string") {
    return { ok: false, error: "Unsupported message type." };
  }
  if (!isValidRequestId(value.requestId)) {
    return { ok: false, error: "Invalid request id." };
  }
  if (!isTimestamp(value.sentAt)) {
    return { ok: false, error: "Invalid message timestamp." };
  }
  if (PAYLOAD_REQUEST_TYPES.has(value.type as PayloadRequestType)) {
    const type = value.type as PayloadRequestType;
    if (!hasExactKeys(value, [...BASE_REQUEST_KEYS, "payload"])) {
      return { ok: false, error: "Unexpected message field or missing payload." };
    }
    const payloadValidation = validateRequestPayload(type, value.payload);
    if (!payloadValidation.ok) {
      return { ok: false, error: payloadValidation.error };
    }
    return { ok: true, message: value as unknown as ExtensionRequest };
  }
  if (NO_PAYLOAD_REQUEST_TYPES.has(value.type as NoPayloadRequestType)) {
    if (!hasExactKeys(value, BASE_REQUEST_KEYS)) {
      return { ok: false, error: "Unexpected message field." };
    }
    return { ok: true, message: value as unknown as ExtensionRequest };
  }
  return { ok: false, error: "Unsupported message type." };
}

export function validateExtensionResponse(
  value: unknown,
): value is ExtensionResponse {
  if (!isRecord(value)) return false;
  if (
    value.source !== EXTENSION_MESSAGE_SOURCE ||
    value.protocolVersion !== PROTOCOL_VERSION ||
    !isValidRequestId(value.requestId) ||
    typeof value.ok !== "boolean"
  ) {
    return false;
  }
  if (!value.ok) {
    return (
      typeof value.error === "string" &&
      value.error.length <= 300 &&
      typeof value.code === "string" &&
      ERROR_CODE_SET.has(value.code)
    );
  }
  switch (value.type) {
    case "LIFECYCLE_STATUS":
      return isLifecycleState(value.data);
    case "PONG":
      return (
        isRecord(value.data) &&
        hasExactKeys(value.data, ["extensionVersion", "workerStartedAt"]) &&
        typeof value.data.extensionVersion === "string" &&
        (value.data.workerStartedAt === null ||
          typeof value.data.workerStartedAt === "string")
      );
    case "JARVIS_STATUS":
      return isJarvisStatusPayload(value.data);
    case "JARVIS_CHAT":
    case "JARVIS_RESEARCH":
      return isJarvisChatData(value.data);
    case "JARVIS_SAARTHI_HANDOFF":
      return isJarvisSaarthiHandoffData(value.data);
    case "PAGE_CONTEXT":
      return isBrowserContextRecord(value.data);
    case "OPEN_TABS":
      return (
        Array.isArray(value.data) &&
        value.data.length <= 50 &&
        value.data.every(isOpenTabSummary)
      );
    case "TAB_PAGES": {
      if (!Array.isArray(value.data)) return false;
      if (
        value.data.length < 1 ||
        value.data.length > JARVIS_RESEARCH_MAX_SOURCES ||
        !value.data.every(isBrowserContextRecord)
      ) {
        return false;
      }
      const records = value.data as BrowserContextRecord[];
      return (
        records.every(
          (record) =>
            !record.tab.incognito && sanitizeUrl(record.url) === record.url,
        ) &&
        new Set(records.map((record) => record.tab.tabId)).size === records.length
      );
    }
    case "CONVERSATION_LIST":
      return Array.isArray(value.data) && value.data.every(isConversationSummary);
    case "CONVERSATION":
      return isConversationRecord(value.data);
    case "CONVERSATION_DELETED": {
      if (!isRecord(value.data)) return false;
      return (
        hasExactKeys(value.data, ["conversationId", "deleted"]) &&
        isValidConversationId(value.data.conversationId) &&
        typeof value.data.deleted === "boolean"
      );
    }
    case "CONVERSATIONS_CLEARED":
      return (
        isRecord(value.data) &&
        hasExactKeys(value.data, ["cleared"]) &&
        typeof value.data.cleared === "number" &&
        Number.isInteger(value.data.cleared) &&
        value.data.cleared >= 0
      );
    case "SETTINGS":
      return isExtensionSettings(value.data);
    default:
      return false;
  }
}

type NoPayloadRequestInput = RequestBase<NoPayloadRequestType>;

export function createExtensionRequest(
  type: NoPayloadRequestType,
  requestId?: string,
): ExtensionRequest;
export function createExtensionRequest<T extends PayloadRequestType>(
  type: T,
  payload: PayloadRequestMap[T],
  requestId?: string,
): ExtensionRequest;
export function createExtensionRequest(
  type: ExtensionRequestType,
  payloadOrId?: unknown,
  maybeId?: string,
): ExtensionRequest {
  const hasPayload = PAYLOAD_REQUEST_TYPES.has(type as PayloadRequestType);
  const candidateId = hasPayload
    ? (maybeId ?? `req-${crypto.randomUUID()}`)
    : typeof payloadOrId === "string"
      ? payloadOrId
      : `req-${crypto.randomUUID()}`;
  if (!isValidRequestId(candidateId)) {
    throw new Error("Invalid request id.");
  }
  const base = {
    source: EXTENSION_MESSAGE_SOURCE,
    protocolVersion: PROTOCOL_VERSION,
    type,
    requestId: candidateId,
    sentAt: new Date().toISOString(),
  };
  const request = hasPayload
    ? { ...base, payload: payloadOrId }
    : (base as NoPayloadRequestInput);
  const validated = validateExtensionMessage(request);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  return validated.message;
}

export function createExtensionErrorResponse(
  requestId: string,
  code: ExtensionErrorCode,
  error: string,
): ExtensionResponse {
  return {
    source: EXTENSION_MESSAGE_SOURCE,
    protocolVersion: PROTOCOL_VERSION,
    requestId: isValidRequestId(requestId) ? requestId : "",
    ok: false,
    error: error.length > 200 ? `${error.slice(0, 200)}…` : error,
    code,
  };
}

/**
 * Accepts messages only from WTJSE extension pages. Messages from web pages,
 * content scripts or other extensions are rejected.
 */
export function isTrustedExtensionSender(
  sender: MessageSenderLike | undefined,
  runtimeId: string | undefined,
): boolean {
  if (!runtimeId || !sender || sender.id !== runtimeId) {
    return false;
  }
  const chromePrefix = `chrome-extension://${runtimeId}/`;
  const edgePrefix = `edge-extension://${runtimeId}/`;
  const hasUrl = typeof sender.url === "string" && sender.url.length > 0;
  const isExtensionUrl =
    hasUrl && (sender.url!.startsWith(chromePrefix) || sender.url!.startsWith(edgePrefix));
  if (sender.tab && !isExtensionUrl) {
    return false;
  }
  if (hasUrl && !isExtensionUrl) {
    return false;
  }
  if (
    typeof sender.origin === "string" &&
    sender.origin.length > 0 &&
    sender.origin !== `chrome-extension://${runtimeId}` &&
    sender.origin !== `edge-extension://${runtimeId}`
  ) {
    return false;
  }
  return true;
}
