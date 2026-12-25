import {
  createExtensionRequest,
  validateExtensionResponse,
  type ExtensionErrorCode,
  type ExtensionRequest,
  type ExtensionRequestType,
  type JarvisChatPayload,
  type JarvisSaarthiHandoffPayload,
  type NoPayloadRequestType,
  type PayloadRequestMap,
  type PayloadRequestType,
} from "../communication/messages";
import type { JarvisPageContext } from "../communication/jarvis-contract";
import type {
  BrowserContextRecord,
  ConversationRecord,
  ConversationSummary,
  ExtensionSettings,
  JarvisStatusPayload,
  LifecycleState,
  OpenTabSummary,
} from "./types";

export interface RuntimeClientLike {
  getManifest(): { version: string };
  sendMessage(message: unknown): Promise<unknown>;
}

export class ExtensionRequestError extends Error {
  code: ExtensionErrorCode;
  constructor(code: ExtensionErrorCode, message: string) {
    super(message);
    this.name = "ExtensionRequestError";
    this.code = code;
  }
}

type OkResponse<T extends string> = Extract<
  ReturnType<typeof validateExtensionResponse> extends boolean
    ? {
        source: "wtjse-extension";
        protocolVersion: 1;
        requestId: string;
        ok: true;
        type: string;
        data: unknown;
      }
    : never,
  { ok: true; type: T }
>;

async function sendRequest(
  runtime: RuntimeClientLike,
  request: ExtensionRequest,
): Promise<{ type: string; data: unknown }> {
  const response: unknown = await runtime.sendMessage(request);
  if (!validateExtensionResponse(response)) {
    throw new Error("Background service worker returned an invalid response.");
  }
  if (!response.ok) {
    throw new ExtensionRequestError(
      response.code,
      response.error || "Background service worker rejected the request.",
    );
  }
  return { type: response.type, data: response.data };
}

async function requestData<T extends ExtensionRequestType, D>(
  runtime: RuntimeClientLike,
  type: T,
  expectedResponseType: string,
  payload?: unknown,
): Promise<D> {
  const request =
    payload !== undefined
      ? createExtensionRequest(type as PayloadRequestType, payload as never)
      : createExtensionRequest(type as NoPayloadRequestType);
  const response = await sendRequest(runtime, request);
  if (response.type !== expectedResponseType) {
    throw new Error("Background service worker returned an unexpected response type.");
  }
  return response.data as D;
}

/** Requests lifecycle state from the background service worker. */
export async function requestLifecycleStatus(
  runtime: RuntimeClientLike,
): Promise<LifecycleState> {
  return requestData<"GET_LIFECYCLE_STATUS", LifecycleState>(
    runtime,
    "GET_LIFECYCLE_STATUS",
    "LIFECYCLE_STATUS",
  );
}

export async function requestJarvisStatus(
  runtime: RuntimeClientLike,
): Promise<JarvisStatusPayload> {
  return requestData<"GET_JARVIS_STATUS", JarvisStatusPayload>(
    runtime,
    "GET_JARVIS_STATUS",
    "JARVIS_STATUS",
  );
}

export async function checkJarvisConnection(
  runtime: RuntimeClientLike,
): Promise<JarvisStatusPayload> {
  return requestData<"CHECK_JARVIS_CONNECTION", JarvisStatusPayload>(
    runtime,
    "CHECK_JARVIS_CONNECTION",
    "JARVIS_STATUS",
  );
}

export async function saveJarvisConnection(
  runtime: RuntimeClientLike,
  input: { baseUrl: string; token?: string },
): Promise<JarvisStatusPayload> {
  const payload: PayloadRequestMap["SAVE_JARVIS_CONNECTION"] = {
    baseUrl: input.baseUrl,
  };
  if (input.token !== undefined) payload.token = input.token;
  return requestData<"SAVE_JARVIS_CONNECTION", JarvisStatusPayload>(
    runtime,
    "SAVE_JARVIS_CONNECTION",
    "JARVIS_STATUS",
    payload,
  );
}

export async function clearJarvisToken(
  runtime: RuntimeClientLike,
): Promise<JarvisStatusPayload> {
  return requestData<"CLEAR_JARVIS_TOKEN", JarvisStatusPayload>(
    runtime,
    "CLEAR_JARVIS_TOKEN",
    "JARVIS_STATUS",
  );
}

export async function sendJarvisMessage(
  runtime: RuntimeClientLike,
  input: {
    conversationId: string;
    message: string;
    context: JarvisPageContext | null;
  },
): Promise<JarvisChatPayload> {
  return requestData<"SEND_JARVIS_MESSAGE", JarvisChatPayload>(
    runtime,
    "SEND_JARVIS_MESSAGE",
    "JARVIS_CHAT",
    input,
  );
}

export async function extractActivePage(
  runtime: RuntimeClientLike,
): Promise<BrowserContextRecord> {
  return requestData<"EXTRACT_ACTIVE_PAGE", BrowserContextRecord>(
    runtime,
    "EXTRACT_ACTIVE_PAGE",
    "PAGE_CONTEXT",
  );
}

export async function listOpenTabs(
  runtime: RuntimeClientLike,
): Promise<OpenTabSummary[]> {
  return requestData<"LIST_OPEN_TABS", OpenTabSummary[]>(
    runtime,
    "LIST_OPEN_TABS",
    "OPEN_TABS",
  );
}

export async function extractTabPages(
  runtime: RuntimeClientLike,
  tabIds: number[],
): Promise<BrowserContextRecord[]> {
  return requestData<"EXTRACT_TAB_PAGES", BrowserContextRecord[]>(
    runtime,
    "EXTRACT_TAB_PAGES",
    "TAB_PAGES",
    { tabIds },
  );
}

export async function sendJarvisResearch(
  runtime: RuntimeClientLike,
  input: {
    conversationId: string;
    topic: string;
    sources: JarvisPageContext[];
  },
): Promise<JarvisChatPayload> {
  return requestData<"SEND_JARVIS_RESEARCH", JarvisChatPayload>(
    runtime,
    "SEND_JARVIS_RESEARCH",
    "JARVIS_RESEARCH",
    input,
  );
}

export async function sendJarvisSaarthiHandoff(
  runtime: RuntimeClientLike,
  input: {
    handoffId: string;
    task: string;
  },
): Promise<JarvisSaarthiHandoffPayload> {
  return requestData<"SEND_JARVIS_SAARTHI_HANDOFF", JarvisSaarthiHandoffPayload>(
    runtime,
    "SEND_JARVIS_SAARTHI_HANDOFF",
    "JARVIS_SAARTHI_HANDOFF",
    input,
  );
}

export async function listConversations(
  runtime: RuntimeClientLike,
): Promise<ConversationSummary[]> {
  return requestData<"LIST_CONVERSATIONS", ConversationSummary[]>(
    runtime,
    "LIST_CONVERSATIONS",
    "CONVERSATION_LIST",
  );
}

export async function getConversation(
  runtime: RuntimeClientLike,
  conversationId: string,
): Promise<ConversationRecord> {
  return requestData<"GET_CONVERSATION", ConversationRecord>(
    runtime,
    "GET_CONVERSATION",
    "CONVERSATION",
    { conversationId },
  );
}

export async function deleteConversation(
  runtime: RuntimeClientLike,
  conversationId: string,
): Promise<{ conversationId: string; deleted: boolean }> {
  return requestData<
    "DELETE_CONVERSATION",
    { conversationId: string; deleted: boolean }
  >(runtime, "DELETE_CONVERSATION", "CONVERSATION_DELETED", {
    conversationId,
  });
}

export async function clearConversations(
  runtime: RuntimeClientLike,
): Promise<{ cleared: number }> {
  return requestData<"CLEAR_CONVERSATIONS", { cleared: number }>(
    runtime,
    "CLEAR_CONVERSATIONS",
    "CONVERSATIONS_CLEARED",
  );
}

export async function getSettings(
  runtime: RuntimeClientLike,
): Promise<ExtensionSettings> {
  return requestData<"GET_SETTINGS", ExtensionSettings>(
    runtime,
    "GET_SETTINGS",
    "SETTINGS",
  );
}

export async function updateSettings(
  runtime: RuntimeClientLike,
  patch: PayloadRequestMap["UPDATE_SETTINGS"],
): Promise<ExtensionSettings> {
  return requestData<"UPDATE_SETTINGS", ExtensionSettings>(
    runtime,
    "UPDATE_SETTINGS",
    "SETTINGS",
    patch,
  );
}

export type { OkResponse };
