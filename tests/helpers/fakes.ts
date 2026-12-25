import type { BackgroundRuntimeChromeLike } from "../../src/background/background-controller";
import type { ActiveTabMetadata } from "../../src/background/page-context";
import type {
  LoggerLike,
  StorageAreaLike,
} from "../../src/background/lifecycle";
import type { ExtensionRequest, MessageSenderLike } from "../../src/communication/messages";
import type { PopupChromeApi } from "../../src/popup/popup-controller";
import type {
  SessionStorageChange,
  SidePanelChromeApi,
} from "../../src/sidepanel/sidepanel-controller";
import { JARVIS_HOST_ORIGINS, SITE_ACCESS_ORIGINS } from "../../src/security/permissions";
import { cloneDefaultSettings } from "../../src/shared/settings";
import type {
  BrowserContextRecord,
  ConversationRecord,
  ConversationSummary,
  ExtensionSettings,
  JarvisStatusPayload,
  LifecycleState,
  OpenTabSummary,
} from "../../src/shared/types";

export const RUNTIME_ID = "wtjse-test-runtime";

export class MemoryStorageArea implements StorageAreaLike {
  data = new Map<string, unknown>();
  failSet = false;
  failGet = false;

  async get(keys?: string | string[] | null): Promise<Record<string, unknown>> {
    if (this.failGet) throw new Error("storage get failed");
    if (keys === null || keys === undefined) {
      return Object.fromEntries(this.data);
    }
    const wanted = Array.isArray(keys) ? keys : [keys];
    const out: Record<string, unknown> = {};
    for (const key of wanted) {
      if (this.data.has(key)) out[key] = structuredClone(this.data.get(key));
    }
    return out;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    if (this.failSet) throw new Error("storage set failed");
    for (const [key, value] of Object.entries(items)) {
      this.data.set(key, structuredClone(value));
    }
  }
}

export class MemorySessionArea extends MemoryStorageArea {
  private changeListeners: Array<
    (changes: Record<string, SessionStorageChange>, areaName?: string) => void
  > = [];

  override async set(items: Record<string, unknown>): Promise<void> {
    const changes: Record<string, SessionStorageChange> = {};
    for (const [key, value] of Object.entries(items)) {
      changes[key] = { oldValue: this.data.get(key), newValue: structuredClone(value) };
    }
    await super.set(items);
    this.emit(changes);
  }

  async remove(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    const changes: Record<string, SessionStorageChange> = {};
    for (const key of list) {
      if (this.data.has(key)) {
        changes[key] = { oldValue: this.data.get(key), newValue: undefined };
        this.data.delete(key);
      }
    }
    this.emit(changes);
  }

  onChanged = {
    addListener: (
      listener: (
        changes: Record<string, SessionStorageChange>,
        areaName?: string,
      ) => void,
    ): void => {
      this.changeListeners.push(listener);
    },
  };

  emit(changes: Record<string, SessionStorageChange>): void {
    for (const listener of this.changeListeners) {
      listener(changes, "session");
    }
  }
}

export interface BackgroundPermissionsState {
  siteGranted: boolean;
  jarvisGranted: boolean;
  siteRequestCalls: number;
  jarvisRequestCalls: number;
  siteRemoveCalls: number;
  jarvisRemoveCalls: number;
  requestResult: boolean;
}

export interface BackgroundTabsState {
  queryResult: ActiveTabMetadata[];
  sendResponse: unknown;
  sendByTab: Record<number, unknown> | null;
  sendError: Error | null;
  sendCalls: Array<{ tabId: number; message: unknown }>;
  queryCalls: Array<Record<string, unknown>>;
  injectedFiles: string[][];
  injectError: Error | null;
}

export interface FakeBackground {
  api: BackgroundRuntimeChromeLike;
  local: MemoryStorageArea;
  session: MemorySessionArea;
  logs: Array<{ level: string; message: string }>;
  logger: LoggerLike;
  installedListeners: Array<
    (details: { reason: string; previousVersion?: string }) => void
  >;
  startupListeners: Array<() => void>;
  messageListeners: Array<
    (
      message: unknown,
      sender: MessageSenderLike,
      sendResponse: (response?: unknown) => void,
    ) => boolean | void
  >;
  permissionsState: BackgroundPermissionsState;
  tabsState: BackgroundTabsState;
}

export function createBackgroundFake(id = RUNTIME_ID): FakeBackground {
  const local = new MemoryStorageArea();
  const session = new MemorySessionArea();
  const logs: Array<{ level: string; message: string }> = [];
  const installedListeners: FakeBackground["installedListeners"] = [];
  const startupListeners: FakeBackground["startupListeners"] = [];
  const messageListeners: FakeBackground["messageListeners"] = [];
  const permissionsState: BackgroundPermissionsState = {
    siteGranted: false,
    jarvisGranted: true,
    siteRequestCalls: 0,
    jarvisRequestCalls: 0,
    siteRemoveCalls: 0,
    jarvisRemoveCalls: 0,
    requestResult: true,
  };
  const tabsState: BackgroundTabsState = {
    queryResult: [],
    sendResponse: null,
    sendByTab: null,
    sendError: null,
    sendCalls: [],
    queryCalls: [],
    injectedFiles: [],
    injectError: null,
  };
  const logger: LoggerLike = {
    info: (message) => logs.push({ level: "info", message }),
    warn: (message) => logs.push({ level: "warn", message }),
    error: (message) => logs.push({ level: "error", message }),
  };
  const api: BackgroundRuntimeChromeLike = {
    runtime: {
      id,
      getManifest: () => ({ version: "1.2.3" }),
      onInstalled: { addListener: (listener) => installedListeners.push(listener) },
      onStartup: { addListener: (listener) => startupListeners.push(listener) },
      onMessage: { addListener: (listener) => messageListeners.push(listener) },
    },
    storage: { local, session },
    permissions: {
      contains: async ({ origins }) => {
        if (origins.includes("http://*/*")) return permissionsState.siteGranted;
        if (origins.includes("http://127.0.0.1/*")) {
          return permissionsState.jarvisGranted;
        }
        return false;
      },
    },
    tabs: {
      query: async (queryInfo) => {
        tabsState.queryCalls.push(queryInfo ?? {});
        return tabsState.queryResult;
      },
      sendMessage: async (tabId, message) => {
        tabsState.sendCalls.push({ tabId, message });
        if (tabsState.sendError) throw tabsState.sendError;
        if (
          tabsState.sendByTab &&
          Object.prototype.hasOwnProperty.call(tabsState.sendByTab, tabId)
        ) {
          return tabsState.sendByTab[tabId];
        }
        return tabsState.sendResponse;
      },
    },
    scripting: {
      executeScript: async ({ files }) => {
        if (tabsState.injectError) throw tabsState.injectError;
        tabsState.injectedFiles.push([...files]);
        return [];
      },
    },
  };
  return {
    api,
    local,
    session,
    logs,
    logger,
    installedListeners,
    startupListeners,
    messageListeners,
    permissionsState,
    tabsState,
  };
}

export function sampleLifecycle(overrides: Partial<LifecycleState> = {}): LifecycleState {
  return {
    schemaVersion: 1,
    installId: "install-test-0001",
    installedAt: "2026-12-24T10:00:00.000Z",
    updatedAt: null,
    lastInstalledReason: "install",
    lastStartedAt: "2026-12-24T10:01:00.000Z",
    workerStartedAt: "2026-12-24T10:01:05.000Z",
    workerStarts: 2,
    version: "1.2.3",
    lastError: null,
    recentEvents: [
      { at: "2026-12-24T10:00:00.000Z", type: "installed", detail: "Extension installed." },
    ],
    ...overrides,
  };
}

export function sampleJarvisStatus(
  overrides: Partial<JarvisStatusPayload> = {},
): JarvisStatusPayload {
  return {
    status: {
      provider: "jarvis",
      state: "disconnected",
      label: "Not connected",
      detail: "Open Ask JARVIS or Settings to configure the local bridge.",
      checkedAt: null,
    },
    baseUrl: null,
    hasToken: false,
    localAccessGranted: false,
    autoConnect: false,
    ...overrides,
  };
}

export function sampleContext(
  overrides: Partial<BrowserContextRecord> = {},
): BrowserContextRecord {
  return {
    schemaVersion: 1,
    recordId: "ctx-test-0001",
    capturedAt: "2026-12-24T10:05:00.000Z",
    tab: {
      tabId: 7,
      windowId: 2,
      title: "Example page",
      url: "https://example.com/docs?token=hidden",
      favIconUrl: null,
      active: true,
      pinned: false,
      incognito: false,
    },
    pageTitle: "Example page",
    url: "https://example.com/docs",
    selectionText: "selected words",
    pageText: "Visible page text without forms.",
    privacy: {
      filtered: true,
      omittedFields: ["formValues", "credentials", "cookies", "localStorage", "tokens"],
    },
    ...overrides,
  };
}

export function sampleConversation(
  overrides: Partial<ConversationRecord> = {},
): ConversationRecord {
  return {
    id: "conv-test-0001",
    title: "What is in this page?",
    createdAt: "2026-12-24T10:05:00.000Z",
    updatedAt: "2026-12-24T10:06:00.000Z",
    messageCount: 2,
    messages: [
      {
        id: "msg-test-0001",
        role: "user",
        text: "What is in this page?",
        createdAt: "2026-12-24T10:05:00.000Z",
      },
      {
        id: "msg-test-0002",
        role: "assistant",
        text: "It explains the local bridge.",
        createdAt: "2026-12-24T10:06:00.000Z",
      },
    ],
    ...overrides,
  };
}

export function lifecycleResponseFor(
  request: unknown,
  lifecycle: LifecycleState,
): unknown {
  const requestRecord =
    typeof request === "object" && request !== null
      ? (request as Record<string, unknown>)
      : {};
  const requestId =
    typeof requestRecord.requestId === "string" ? requestRecord.requestId : "req-invalid";
  if (requestRecord.type === "PING") {
    return {
      source: "wtjse-extension",
      protocolVersion: 1,
      requestId,
      ok: true,
      type: "PONG",
      data: { extensionVersion: lifecycle.version, workerStartedAt: lifecycle.workerStartedAt },
    };
  }
  return {
    source: "wtjse-extension",
    protocolVersion: 1,
    requestId,
    ok: true,
    type: "LIFECYCLE_STATUS",
    data: lifecycle,
  };
}

export interface FakePopupApi {
  api: PopupChromeApi;
  opened: Array<{ windowId: number }>;
  sessionWrites: Array<Record<string, unknown>>;
  messages: unknown[];
}

export function createPopupFake(
  options: {
    lifecycle?: LifecycleState;
    jarvisStatus?: JarvisStatusPayload;
    sendError?: Error;
    openError?: Error;
  } = {},
): FakePopupApi {
  const lifecycle = options.lifecycle ?? sampleLifecycle();
  const jarvisStatus = options.jarvisStatus ?? sampleJarvisStatus();
  const opened: FakePopupApi["opened"] = [];
  const sessionWrites: FakePopupApi["sessionWrites"] = [];
  const messages: unknown[] = [];
  const api: PopupChromeApi = {
    runtime: {
      getManifest: () => ({ version: "1.2.3" }),
      sendMessage: async (message) => {
        messages.push(message);
        if (options.sendError) throw options.sendError;
        const record = message as { type?: string; requestId?: string };
        if (record.type === "GET_JARVIS_STATUS") {
          return {
            source: "wtjse-extension",
            protocolVersion: 1,
            requestId: record.requestId,
            ok: true,
            type: "JARVIS_STATUS",
            data: jarvisStatus,
          };
        }
        return lifecycleResponseFor(message, lifecycle);
      },
    },
    windows: {
      WINDOW_ID_CURRENT: -2,
    },
    sidePanel: {
      open: async (openOptions) => {
        if (options.openError) throw options.openError;
        opened.push(openOptions);
      },
    },
    storage: {
      session: {
        set: async (items) => {
          sessionWrites.push(items);
        },
      },
    },
  };
  return { api, opened, sessionWrites, messages };
}

export interface FakeSidePanelPermissionsState {
  siteGranted: boolean;
  jarvisGranted: boolean;
  requestCalls: number;
  removeCalls: number;
  siteRequestCalls: number;
  jarvisRequestCalls: number;
  siteRemoveCalls: number;
  jarvisRemoveCalls: number;
  requestResult: boolean;
  jarvisRequestResult: boolean;
}

export interface FakeChatRequest {
  conversationId: string;
  message: string;
  context: unknown;
}

export interface FakeResearchRequest {
  conversationId: string;
  topic: string;
  sources: unknown[];
}

export interface FakeSaarthiHandoffRequest {
  handoffId: string;
  task: string;
}

export interface FakeSidePanelApi {
  api: SidePanelChromeApi;
  session: MemorySessionArea;
  permissionsState: FakeSidePanelPermissionsState;
  messages: ExtensionRequest[];
  settingsState: { current: ExtensionSettings };
  conversations: ConversationRecord[];
  chatRequests: FakeChatRequest[];
  researchRequests: FakeResearchRequest[];
  saarthiHandoffRequests: FakeSaarthiHandoffRequest[];
  extractionCalls: number;
  openTabsCalls: number;
  extractTabPagesCalls: number[][];
  setLifecycle(lifecycle: LifecycleState): void;
  setSendError(error: Error | null): void;
  setJarvisStatus(status: JarvisStatusPayload): void;
  setChatError(code: string, message: string): void;
  setResearchError(code: string, message: string): void;
  setSaarthiHandoffError(code: string, message: string): void;
}

function summaryOf(record: ConversationRecord): ConversationSummary {
  const { messages, ...summary } = record;
  return { ...summary, messageCount: messages.length };
}

export function createSidePanelFake(
  options: {
    lifecycle?: LifecycleState;
    pendingPage?: string;
    pendingContext?: BrowserContextRecord;
    granted?: boolean;
    jarvisGranted?: boolean;
    requestResult?: boolean;
    jarvisRequestResult?: boolean;
    jarvisStatus?: JarvisStatusPayload;
    settings?: Partial<ExtensionSettings>;
    conversations?: ConversationRecord[];
    pageRecord?: BrowserContextRecord;
    pageError?: { code: string; message: string };
    chatReply?: string;
    chatError?: { code: string; message: string };
    openTabs?: OpenTabSummary[];
    openTabsError?: { code: string; message: string };
    tabRecords?: BrowserContextRecord[];
    tabPagesError?: { code: string; message: string };
    researchReply?: string;
    researchError?: { code: string; message: string };
    saarthiHandoffReply?: string;
    saarthiHandoffAccepted?: boolean;
    saarthiHandoffError?: { code: string; message: string };
  } = {},
): FakeSidePanelApi {
  let lifecycle = options.lifecycle ?? sampleLifecycle();
  let sendError: Error | null = null;
  let jarvisStatus = options.jarvisStatus ?? sampleJarvisStatus();
  let chatError = options.chatError ?? null;
  let researchError = options.researchError ?? null;
  let saarthiHandoffError = options.saarthiHandoffError ?? null;
  const session = new MemorySessionArea();
  if (typeof options.pendingPage === "string") {
    session.data.set("wtjse.pendingSidePanelPage.v1", options.pendingPage);
  }
  if (options.pendingContext) {
    session.data.set("wtjse.pendingPageContext.v1", options.pendingContext);
  }
  const defaults = cloneDefaultSettings();
  const settingsState: { current: ExtensionSettings } = {
    current: {
      ...defaults,
      ...options.settings,
      privacy: { ...defaults.privacy, ...(options.settings?.privacy ?? {}) },
      jarvis: { ...defaults.jarvis, ...(options.settings?.jarvis ?? {}) },
    },
  };
  const permissionsState: FakeSidePanelPermissionsState = {
    siteGranted: options.granted === true,
    jarvisGranted: options.jarvisGranted === true,
    requestCalls: 0,
    removeCalls: 0,
    siteRequestCalls: 0,
    jarvisRequestCalls: 0,
    siteRemoveCalls: 0,
    jarvisRemoveCalls: 0,
    requestResult: options.requestResult !== false,
    jarvisRequestResult: options.jarvisRequestResult !== false,
  };
  const messages: ExtensionRequest[] = [];
  const conversations: ConversationRecord[] = options.conversations ?? [];
  const chatRequests: FakeChatRequest[] = [];
  const researchRequests: FakeResearchRequest[] = [];
  const saarthiHandoffRequests: FakeSaarthiHandoffRequest[] = [];
  const extractTabPagesCalls: number[][] = [];
  let openTabsCalls = 0;
  let extractionCalls = 0;
  const pageRecord = options.pageRecord ?? sampleContext();

  const api: SidePanelChromeApi = {
    runtime: {
      getManifest: () => ({ version: "1.2.3" }),
      sendMessage: async (message) => {
        messages.push(message as ExtensionRequest);
        if (sendError) throw sendError;
        const request = message as ExtensionRequest;
        const base = {
          source: "wtjse-extension",
          protocolVersion: 1,
          requestId: request.requestId,
        };
        const ok = (type: string, data: unknown) => ({ ...base, ok: true, type, data });
        const fail = (code: string, error: string) => ({ ...base, ok: false, code, error });
        switch (request.type) {
          case "PING":
          case "GET_LIFECYCLE_STATUS":
            return lifecycleResponseFor(message, lifecycle);
          case "GET_JARVIS_STATUS":
          case "CHECK_JARVIS_CONNECTION":
            return ok("JARVIS_STATUS", jarvisStatus);
          case "SAVE_JARVIS_CONNECTION": {
            const payload = request.payload;
            const hasToken = payload.token !== undefined;
            settingsState.current = {
              ...settingsState.current,
              jarvis: { ...settingsState.current.jarvis, baseUrl: payload.baseUrl },
            };
            jarvisStatus = {
              ...jarvisStatus,
              baseUrl: payload.baseUrl,
              hasToken: hasToken || jarvisStatus.hasToken,
            };
            return ok("JARVIS_STATUS", jarvisStatus);
          }
          case "CLEAR_JARVIS_TOKEN":
            jarvisStatus = { ...jarvisStatus, hasToken: false };
            return ok("JARVIS_STATUS", jarvisStatus);
          case "SEND_JARVIS_MESSAGE": {
            const payload = request.payload;
            chatRequests.push({
              conversationId: payload.conversationId,
              message: payload.message,
              context: payload.context,
            });
            if (chatError) return fail(chatError.code, chatError.message);
            const reply = options.chatReply ?? "JARVIS reply from the local bridge.";
            let historySaved = false;
            if (settingsState.current.privacy.storeConversationHistory) {
              historySaved = true;
              const now = new Date().toISOString();
              const existing = conversations.find(
                (item) => item.id === payload.conversationId,
              );
              const newMessages = [
                ...(existing?.messages ?? []),
                {
                  id: `msg-user-${conversations.length}-${Date.now()}`,
                  role: "user" as const,
                  text: payload.message,
                  createdAt: now,
                },
                {
                  id: `msg-assistant-${conversations.length}-${Date.now()}`,
                  role: "assistant" as const,
                  text: reply,
                  createdAt: now,
                },
              ];
              const record: ConversationRecord = {
                id: payload.conversationId,
                title: payload.message.slice(0, 60),
                createdAt: existing?.createdAt ?? now,
                updatedAt: now,
                messages: newMessages,
                messageCount: newMessages.length,
              };
              const index = conversations.findIndex((item) => item.id === record.id);
              if (index >= 0) conversations[index] = record;
              else conversations.unshift(record);
            }
            return ok("JARVIS_CHAT", {
              conversationId: payload.conversationId,
              reply,
              createdAt: new Date().toISOString(),
              historySaved,
            });
          }
          case "SEND_JARVIS_RESEARCH": {
            const payload = request.payload;
            researchRequests.push({
              conversationId: payload.conversationId,
              topic: payload.topic,
              sources: payload.sources,
            });
            if (researchError) return fail(researchError.code, researchError.message);
            const reply =
              options.researchReply ??
              `Mock JARVIS research reply from ${payload.sources.length} source${payload.sources.length === 1 ? "" : "s"}.`;
            let historySaved = false;
            if (settingsState.current.privacy.storeConversationHistory) {
              historySaved = true;
              const now = new Date().toISOString();
              const userText = `Research: ${payload.topic}`;
              const newMessages = [
                {
                  id: `msg-user-${conversations.length}-${Date.now()}`,
                  role: "user" as const,
                  text: userText,
                  createdAt: now,
                },
                {
                  id: `msg-assistant-${conversations.length}-${Date.now()}`,
                  role: "assistant" as const,
                  text: reply,
                  createdAt: now,
                },
              ];
              const record: ConversationRecord = {
                id: payload.conversationId,
                title: userText.slice(0, 60),
                createdAt: now,
                updatedAt: now,
                messages: newMessages,
                messageCount: newMessages.length,
              };
              conversations.unshift(record);
            }
            return ok("JARVIS_RESEARCH", {
              conversationId: payload.conversationId,
              reply,
              createdAt: new Date().toISOString(),
              historySaved,
            });
          }
          case "SEND_JARVIS_SAARTHI_HANDOFF": {
            const payload = request.payload;
            saarthiHandoffRequests.push({
              handoffId: payload.handoffId,
              task: payload.task,
            });
            if (saarthiHandoffError) {
              return fail(saarthiHandoffError.code, saarthiHandoffError.message);
            }
            const accepted = options.saarthiHandoffAccepted !== false;
            const reply =
              options.saarthiHandoffReply ??
              "Mock JARVIS handoff prepared for Saarthi Studio. No Saarthi task was submitted.";
            let historySaved = false;
            if (settingsState.current.privacy.storeConversationHistory) {
              historySaved = true;
              const now = new Date().toISOString();
              const userText = `Saarthi handoff: ${payload.task}`;
              const newMessages = [
                {
                  id: `msg-user-${conversations.length}-${Date.now()}`,
                  role: "user" as const,
                  text: userText,
                  createdAt: now,
                },
                {
                  id: `msg-assistant-${conversations.length}-${Date.now()}`,
                  role: "assistant" as const,
                  text: reply,
                  createdAt: now,
                },
              ];
              const record: ConversationRecord = {
                id: payload.handoffId,
                title: userText.slice(0, 60),
                createdAt: now,
                updatedAt: now,
                messages: newMessages,
                messageCount: newMessages.length,
              };
              conversations.unshift(record);
            }
            return ok("JARVIS_SAARTHI_HANDOFF", {
              handoffId: payload.handoffId,
              accepted,
              reply,
              createdAt: new Date().toISOString(),
              historySaved,
            });
          }
          case "LIST_OPEN_TABS":
            openTabsCalls += 1;
            if (options.openTabsError) return fail(options.openTabsError.code, options.openTabsError.message);
            return ok("OPEN_TABS", options.openTabs ?? []);
          case "EXTRACT_TAB_PAGES":
            extractTabPagesCalls.push([...request.payload.tabIds]);
            if (options.tabPagesError) return fail(options.tabPagesError.code, options.tabPagesError.message);
            return ok("TAB_PAGES", options.tabRecords ?? []);
          case "EXTRACT_ACTIVE_PAGE":
            extractionCalls += 1;
            if (options.pageError) return fail(options.pageError.code, options.pageError.message);
            return ok("PAGE_CONTEXT", pageRecord);
          case "LIST_CONVERSATIONS":
            return ok("CONVERSATION_LIST", conversations.map(summaryOf));
          case "GET_CONVERSATION": {
            const found = conversations.find(
              (item) => item.id === request.payload.conversationId,
            );
            return found
              ? ok("CONVERSATION", found)
              : fail("NOT_FOUND", "Conversation was not found.");
          }
          case "DELETE_CONVERSATION": {
            const index = conversations.findIndex(
              (item) => item.id === request.payload.conversationId,
            );
            const deleted = index >= 0;
            if (deleted) conversations.splice(index, 1);
            return ok("CONVERSATION_DELETED", {
              conversationId: request.payload.conversationId,
              deleted,
            });
          }
          case "CLEAR_CONVERSATIONS": {
            const cleared = conversations.length;
            conversations.length = 0;
            return ok("CONVERSATIONS_CLEARED", { cleared });
          }
          case "GET_SETTINGS":
            return ok("SETTINGS", settingsState.current);
          case "UPDATE_SETTINGS":
            settingsState.current = {
              ...settingsState.current,
              privacy: {
                ...settingsState.current.privacy,
                storeConversationHistory: request.payload.storeConversationHistory,
              },
            };
            return ok("SETTINGS", settingsState.current);
          default:
            return fail("UNSUPPORTED_MESSAGE", "Unsupported extension message type.");
        }
      },
    },
    storage: {
      session: {
        get: (keys) => session.get(keys),
        set: (items) => session.set(items),
        remove: (keys) => session.remove(keys),
        onChanged: session.onChanged,
      },
    },
    permissions: {
      contains: async ({ origins }) => {
        if (origins.includes("http://*/*")) return permissionsState.siteGranted;
        if (origins.includes("http://127.0.0.1/*")) {
          return permissionsState.jarvisGranted;
        }
        return false;
      },
      request: async ({ origins }) => {
        permissionsState.requestCalls += 1;
        if (origins.includes("http://*/*")) {
          permissionsState.siteRequestCalls += 1;
          if (permissionsState.requestResult) permissionsState.siteGranted = true;
          return permissionsState.requestResult;
        }
        if (origins.includes("http://127.0.0.1/*")) {
          permissionsState.jarvisRequestCalls += 1;
          if (permissionsState.jarvisRequestResult) permissionsState.jarvisGranted = true;
          return permissionsState.jarvisRequestResult;
        }
        return false;
      },
      remove: async ({ origins }) => {
        permissionsState.removeCalls += 1;
        if (origins.includes("http://*/*")) {
          permissionsState.siteRemoveCalls += 1;
          permissionsState.siteGranted = false;
          return true;
        }
        if (origins.includes("http://127.0.0.1/*")) {
          permissionsState.jarvisRemoveCalls += 1;
          permissionsState.jarvisGranted = false;
          return true;
        }
        return false;
      },
    },
  };
  return {
    api,
    session,
    permissionsState,
    messages,
    settingsState,
    conversations,
    chatRequests,
    researchRequests,
    saarthiHandoffRequests,
    extractTabPagesCalls,
    get extractionCalls() {
      return extractionCalls;
    },
    get openTabsCalls() {
      return openTabsCalls;
    },
    setLifecycle(next) {
      lifecycle = next;
    },
    setSendError(error) {
      sendError = error;
    },
    setJarvisStatus(status) {
      jarvisStatus = status;
    },
    setChatError(code, message) {
      chatError = { code, message };
    },
    setResearchError(code, message) {
      researchError = { code, message };
    },
    setSaarthiHandoffError(code, message) {
      saarthiHandoffError = { code, message };
    },
  };
}

export function sampleOpenTab(
  overrides: Partial<OpenTabSummary> = {},
): OpenTabSummary {
  return {
    tabId: 7,
    windowId: 2,
    title: "Example page",
    url: "https://example.com/docs",
    active: true,
    pinned: false,
    ...overrides,
  };
}

export const TEST_SITE_ORIGINS = [...SITE_ACCESS_ORIGINS];
export const TEST_JARVIS_ORIGINS = [...JARVIS_HOST_ORIGINS];

export async function flushAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
