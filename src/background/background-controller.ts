import {
  createExtensionErrorResponse,
  EXTENSION_MESSAGE_SOURCE,
  PROTOCOL_VERSION,
  type ExtensionRequest,
  type ExtensionResponse,
} from "../communication/messages";
import {
  validateChatMessage,
  validateJarvisResearchSources,
  validateResearchTopic,
  validateSaarthiHandoffTask,
} from "../communication/jarvis-contract";
import { normalizeSettings, STORAGE_KEYS } from "../shared/settings";
import type { ExtensionSettings } from "../shared/types";
import {
  createConversationStore,
  type ConversationStore,
} from "./conversations";
import {
  createJarvisService,
  JarvisServiceError,
  type JarvisBackgroundChromeLike,
  type JarvisService,
  type JarvisServiceOptions,
} from "./jarvis-service";
import {
  createLifecycleController,
  type LifecycleController,
  type LoggerLike,
} from "./lifecycle";
import { listOpenTabs } from "./open-tabs";
import {
  extractActivePageSnapshot,
  extractTabPageSnapshots,
  type PageContextChromeApi,
} from "./page-context";

export interface BackgroundRuntimeChromeLike
  extends JarvisBackgroundChromeLike,
    PageContextChromeApi {}

export interface BackgroundController extends LifecycleController {
  jarvis: JarvisService;
  conversations: ConversationStore;
}

function okResponse(
  requestId: string,
  type: string,
  data: unknown,
): ExtensionResponse {
  return {
    source: EXTENSION_MESSAGE_SOURCE,
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    ok: true,
    type,
    data,
  } as ExtensionResponse;
}

function safeLogError(error: unknown): string {
  const raw = error instanceof Error ? error.message : "unknown error";
  return raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, " ")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .trim()
    .slice(0, 200);
}

export function createBackgroundController(
  api: BackgroundRuntimeChromeLike,
  logger: LoggerLike = console,
  options: JarvisServiceOptions = {},
): BackgroundController {
  const jarvis = createJarvisService(api, logger, options);
  const conversations = createConversationStore(api.storage.local);

  async function readSettings(): Promise<ExtensionSettings> {
    const stored = await api.storage.local.get(STORAGE_KEYS.settings);
    return normalizeSettings(stored[STORAGE_KEYS.settings]);
  }

  async function writeSettings(settings: ExtensionSettings): Promise<void> {
    await api.storage.local.set({ [STORAGE_KEYS.settings]: settings });
  }

  async function handleExtraMessage(
    message: ExtensionRequest,
  ): Promise<ExtensionResponse | null> {
    switch (message.type) {
      case "GET_JARVIS_STATUS": {
        const status = await jarvis.getStatus();
        return okResponse(message.requestId, "JARVIS_STATUS", status);
      }
      case "CHECK_JARVIS_CONNECTION": {
        const status = await jarvis.checkConnection();
        return okResponse(message.requestId, "JARVIS_STATUS", status);
      }
      case "SAVE_JARVIS_CONNECTION": {
        try {
          const status = await jarvis.saveConnection(message.payload);
          return okResponse(message.requestId, "JARVIS_STATUS", status);
        } catch (error) {
          if (error instanceof JarvisServiceError) {
            return createExtensionErrorResponse(
              message.requestId,
              error.extensionCode,
              error.message,
            );
          }
          logger.error(
            `[WTJSE] could not save JARVIS bridge settings: ${safeLogError(error)}`,
          );
          return createExtensionErrorResponse(
            message.requestId,
            "STORAGE_ERROR",
            "Could not save the JARVIS bridge settings.",
          );
        }
      }
      case "CLEAR_JARVIS_TOKEN": {
        try {
          const status = await jarvis.clearToken();
          return okResponse(message.requestId, "JARVIS_STATUS", status);
        } catch (error) {
          logger.error(
            `[WTJSE] could not clear the JARVIS bridge token: ${safeLogError(error)}`,
          );
          return createExtensionErrorResponse(
            message.requestId,
            "STORAGE_ERROR",
            "Could not clear the JARVIS bridge token.",
          );
        }
      }
      case "SEND_JARVIS_MESSAGE": {
        const cleaned = validateChatMessage(message.payload.message);
        if (!cleaned.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            "JARVIS_INVALID_REQUEST",
            cleaned.error,
          );
        }
        const result = await jarvis.sendChat({
          conversationId: message.payload.conversationId,
          message: cleaned.message,
          context: message.payload.context,
          extensionVersion: api.runtime.getManifest().version,
        });
        if (!result.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            result.code,
            result.error,
          );
        }
        let historySaved = false;
        try {
          const settings = await readSettings();
          if (settings.privacy.storeConversationHistory) {
            historySaved = await conversations.saveExchange({
              conversationId: message.payload.conversationId,
              userText: cleaned.message,
              assistantText: result.response.reply,
            });
          }
        } catch (error) {
          logger.warn(
            `[WTJSE] JARVIS conversation was not saved to local history: ${safeLogError(error)}`,
          );
        }
        return okResponse(message.requestId, "JARVIS_CHAT", {
          conversationId: result.response.conversationId,
          reply: result.response.reply,
          createdAt: result.response.createdAt,
          historySaved,
        });
      }
      case "SEND_JARVIS_RESEARCH": {
        const cleanedTopic = validateResearchTopic(message.payload.topic);
        if (!cleanedTopic.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            "JARVIS_INVALID_REQUEST",
            cleanedTopic.error,
          );
        }
        if (!validateJarvisResearchSources(message.payload.sources)) {
          return createExtensionErrorResponse(
            message.requestId,
            "JARVIS_INVALID_REQUEST",
            "Research sources are invalid.",
          );
        }
        const result = await jarvis.sendResearch({
          conversationId: message.payload.conversationId,
          topic: cleanedTopic.topic,
          sources: message.payload.sources,
          extensionVersion: api.runtime.getManifest().version,
        });
        if (!result.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            result.code,
            result.error,
          );
        }
        let historySaved = false;
        try {
          const settings = await readSettings();
          if (settings.privacy.storeConversationHistory) {
            historySaved = await conversations.saveExchange({
              conversationId: message.payload.conversationId,
              userText: `Research: ${cleanedTopic.topic}`,
              assistantText: result.response.reply,
            });
          }
        } catch (error) {
          logger.warn(
            `[WTJSE] JARVIS research was not saved to local history: ${safeLogError(error)}`,
          );
        }
        return okResponse(message.requestId, "JARVIS_RESEARCH", {
          conversationId: result.response.conversationId,
          reply: result.response.reply,
          createdAt: result.response.createdAt,
          historySaved,
        });
      }
      case "SEND_JARVIS_SAARTHI_HANDOFF": {
        const cleanedTask = validateSaarthiHandoffTask(message.payload.task);
        if (!cleanedTask.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            "JARVIS_INVALID_REQUEST",
            cleanedTask.error,
          );
        }
        const result = await jarvis.sendSaarthiHandoff({
          handoffId: message.payload.handoffId,
          task: cleanedTask.task,
          extensionVersion: api.runtime.getManifest().version,
        });
        if (!result.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            result.code,
            result.error,
          );
        }
        let historySaved = false;
        try {
          const settings = await readSettings();
          if (settings.privacy.storeConversationHistory) {
            historySaved = await conversations.saveExchange({
              conversationId: message.payload.handoffId,
              userText: `Saarthi handoff: ${cleanedTask.task}`,
              assistantText: result.response.reply,
            });
          }
        } catch (error) {
          logger.warn(
            `[WTJSE] JARVIS Saarthi handoff was not saved to local history: ${safeLogError(error)}`,
          );
        }
        return okResponse(message.requestId, "JARVIS_SAARTHI_HANDOFF", {
          handoffId: result.response.handoffId,
          accepted: result.response.accepted,
          reply: result.response.reply,
          createdAt: result.response.createdAt,
          historySaved,
        });
      }
      case "LIST_OPEN_TABS": {
        const result = await listOpenTabs(api);
        if (!result.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            result.code,
            result.error,
          );
        }
        return okResponse(message.requestId, "OPEN_TABS", result.tabs);
      }
      case "EXTRACT_TAB_PAGES": {
        const result = await extractTabPageSnapshots(
          api,
          message.payload.tabIds,
        );
        if (!result.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            result.code,
            result.error,
          );
        }
        return okResponse(message.requestId, "TAB_PAGES", result.records);
      }
      case "EXTRACT_ACTIVE_PAGE": {
        const result = await extractActivePageSnapshot(api);
        if (!result.ok) {
          return createExtensionErrorResponse(
            message.requestId,
            result.code,
            result.error,
          );
        }
        return okResponse(message.requestId, "PAGE_CONTEXT", result.record);
      }
      case "LIST_CONVERSATIONS": {
        try {
          const list = await conversations.list();
          return okResponse(message.requestId, "CONVERSATION_LIST", list);
        } catch (error) {
          logger.error(
            `[WTJSE] could not read local conversation history: ${safeLogError(error)}`,
          );
          return createExtensionErrorResponse(
            message.requestId,
            "STORAGE_ERROR",
            "Local conversation history is unavailable.",
          );
        }
      }
      case "GET_CONVERSATION": {
        try {
          const record = await conversations.get(message.payload.conversationId);
          if (!record) {
            return createExtensionErrorResponse(
              message.requestId,
              "NOT_FOUND",
              "Conversation was not found.",
            );
          }
          return okResponse(message.requestId, "CONVERSATION", record);
        } catch (error) {
          logger.error(
            `[WTJSE] could not read a local conversation: ${safeLogError(error)}`,
          );
          return createExtensionErrorResponse(
            message.requestId,
            "STORAGE_ERROR",
            "Local conversation history is unavailable.",
          );
        }
      }
      case "DELETE_CONVERSATION": {
        try {
          const deleted = await conversations.delete(
            message.payload.conversationId,
          );
          return okResponse(message.requestId, "CONVERSATION_DELETED", {
            conversationId: message.payload.conversationId,
            deleted,
          });
        } catch (error) {
          logger.error(
            `[WTJSE] could not delete a local conversation: ${safeLogError(error)}`,
          );
          return createExtensionErrorResponse(
            message.requestId,
            "STORAGE_ERROR",
            "Local conversation history is unavailable.",
          );
        }
      }
      case "CLEAR_CONVERSATIONS": {
        try {
          const cleared = await conversations.clear();
          return okResponse(message.requestId, "CONVERSATIONS_CLEARED", {
            cleared,
          });
        } catch (error) {
          logger.error(
            `[WTJSE] could not clear local conversation history: ${safeLogError(error)}`,
          );
          return createExtensionErrorResponse(
            message.requestId,
            "STORAGE_ERROR",
            "Local conversation history is unavailable.",
          );
        }
      }
      case "GET_SETTINGS": {
        const settings = await readSettings();
        return okResponse(message.requestId, "SETTINGS", settings);
      }
      case "UPDATE_SETTINGS": {
        try {
          const settings = await readSettings();
          const next: ExtensionSettings = {
            ...settings,
            privacy: {
              ...settings.privacy,
              storeConversationHistory: message.payload.storeConversationHistory,
            },
          };
          await writeSettings(next);
          logger.info("[WTJSE] local history setting updated.");
          return okResponse(message.requestId, "SETTINGS", next);
        } catch (error) {
          logger.error(
            `[WTJSE] could not update settings: ${safeLogError(error)}`,
          );
          return createExtensionErrorResponse(
            message.requestId,
            "STORAGE_ERROR",
            "Could not update extension settings.",
          );
        }
      }
      default:
        return null;
    }
  }

  const lifecycle = createLifecycleController(api, logger, handleExtraMessage);
  return {
    ...lifecycle,
    jarvis,
    conversations,
  };
}
