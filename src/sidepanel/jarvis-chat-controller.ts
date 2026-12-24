import {
  buildJarvisPageContext,
  validateChatMessage,
} from "../communication/jarvis-contract";
import {
  byId,
  onButtonClick,
  safeErrorMessage,
  setStatusState,
  setText,
} from "../shared/dom";
import {
  checkJarvisConnection,
  sendJarvisMessage,
} from "../shared/extension-client";
import type {
  BrowserContextRecord,
  ConversationMessage,
  ConversationRecord,
  JarvisStatusPayload,
  SidePanelPageId,
} from "../shared/types";
import { formatHistoryHint } from "../shared/ui-model";
import type { SidePanelChromeApi } from "./sidepanel-api";

export interface JarvisChatCallbacks {
  onStatus?(status: JarvisStatusPayload): void;
  onContextConsumed?(): void;
  onClearContext?(): void;
  onConversationSaved?(): void;
  navigate?(page: SidePanelPageId): void;
}

export interface JarvisChatController {
  refreshStatus(): Promise<JarvisStatusPayload | null>;
  setHistoryEnabled(enabled: boolean): void;
  setContext(record: BrowserContextRecord | null): void;
  newConversation(): void;
  openConversation(record: ConversationRecord): void;
  handleSend(): Promise<void>;
  currentConversationId(): string;
  attachedContext(): BrowserContextRecord | null;
}

function newConversationId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `conv-${globalThis.crypto.randomUUID()}`;
  }
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function newMessageId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `msg-${globalThis.crypto.randomUUID()}`;
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function setBanner(
  doc: Document,
  id: string,
  text: string,
  tone: "info" | "error" = "info",
): void {
  const element = byId(doc, id);
  if (!element) return;
  element.textContent = text;
  element.hidden = text.length === 0;
  element.dataset.tone = tone;
}

function renderAskStatus(doc: Document, status: JarvisStatusPayload): void {
  setStatusState(byId(doc, "ask-jarvis-status-row"), status.status.state);
  setText(doc, "ask-jarvis-status-label", status.status.label);
  setText(doc, "ask-jarvis-status-detail", status.status.detail);
}

export function createJarvisChatController(
  doc: Document,
  api: SidePanelChromeApi,
  callbacks: JarvisChatCallbacks = {},
): JarvisChatController {
  let attached: BrowserContextRecord | null = null;
  let historyEnabled = false;
  let sending = false;
  let conversationId = newConversationId();
  let messages: ConversationMessage[] = [];

  function renderContextAttachment(): void {
    const panel = byId(doc, "chat-context-panel");
    if (panel) panel.hidden = attached === null;
    if (!attached) {
      setText(doc, "chat-context-summary", "");
      return;
    }
    const textLength =
      typeof attached.pageText === "string" ? attached.pageText.length : 0;
    const selectionLength =
      typeof attached.selectionText === "string" ? attached.selectionText.length : 0;
    setText(
      doc,
      "chat-context-summary",
      `${attached.pageTitle || "Untitled page"} · ${textLength} page characters · ${selectionLength} selected characters`,
    );
    const checkbox = byId<HTMLInputElement>(doc, "chat-include-context");
    if (checkbox) checkbox.checked = true;
  }

  function renderMessages(): void {
    const list = byId(doc, "chat-messages");
    const empty = byId(doc, "chat-empty");
    if (empty) empty.hidden = messages.length > 0;
    if (!list) return;
    list.replaceChildren();
    for (const message of messages) {
      const article = doc.createElement("article");
      article.className = `chat-message chat-message-${message.role}`;
      article.dataset.role = message.role;
      article.dataset.messageId = message.id;
      const role = doc.createElement("p");
      role.className = "chat-role";
      role.textContent = message.role === "user" ? "You" : "JARVIS";
      const text = doc.createElement("p");
      text.className = "chat-text";
      text.textContent = message.text;
      article.appendChild(role);
      article.appendChild(text);
      list.appendChild(article);
    }
  }

  function setSendingState(value: boolean): void {
    sending = value;
    const button = byId<HTMLButtonElement>(doc, "chat-send-button");
    if (button) {
      button.disabled = value;
      button.textContent = value ? "Sending…" : "Send";
    }
    const input = byId<HTMLTextAreaElement>(doc, "chat-input");
    if (input) input.readOnly = value;
    const newButton = byId<HTMLButtonElement>(doc, "chat-new-button");
    if (newButton) newButton.disabled = value;
  }

  async function refreshStatus(): Promise<JarvisStatusPayload | null> {
    try {
      const status = await checkJarvisConnection(api.runtime);
      renderAskStatus(doc, status);
      callbacks.onStatus?.(status);
      return status;
    } catch (error) {
      const row = byId(doc, "ask-jarvis-status-row");
      setStatusState(row, "service_unavailable");
      setText(doc, "ask-jarvis-status-label", "Status unavailable");
      setText(doc, "ask-jarvis-status-detail", safeErrorMessage(error));
      return null;
    }
  }

  function clearConversationState(): void {
    conversationId = newConversationId();
    messages = [];
    renderMessages();
    const input = byId<HTMLTextAreaElement>(doc, "chat-input");
    if (input) input.value = "";
    setBanner(doc, "chat-error", "", "error");
  }

  function newConversation(): void {
    if (sending) return;
    clearConversationState();
    callbacks.onClearContext?.();
    setBanner(doc, "chat-status", "Started a new conversation.", "info");
  }

  function openConversation(record: ConversationRecord): void {
    if (sending) return;
    conversationId = record.id;
    messages = record.messages.map((message) => ({ ...message }));
    renderMessages();
    const input = byId<HTMLTextAreaElement>(doc, "chat-input");
    if (input) input.value = "";
    setBanner(doc, "chat-error", "", "error");
    setBanner(doc, "chat-status", "Opened saved conversation.", "info");
    callbacks.onClearContext?.();
    callbacks.navigate?.("ask-jarvis");
  }

  async function handleSend(): Promise<void> {
    if (sending) return;
    const input = byId<HTMLTextAreaElement>(doc, "chat-input");
    const rawMessage = input?.value ?? "";
    const validated = validateChatMessage(rawMessage);
    if (!validated.ok) {
      setBanner(doc, "chat-error", validated.error, "error");
      setBanner(doc, "chat-status", "", "info");
      return;
    }
    let contextPayload = null;
    if (attached) {
      const checkbox = byId<HTMLInputElement>(doc, "chat-include-context");
      if (!checkbox || checkbox.checked) {
        contextPayload = buildJarvisPageContext(attached);
        if (!contextPayload) {
          setBanner(
            doc,
            "chat-error",
            "The attached page context is invalid. Read the page again.",
            "error",
          );
          return;
        }
      }
    }
    setSendingState(true);
    setBanner(doc, "chat-error", "", "error");
    setBanner(doc, "chat-status", "Waiting for JARVIS…", "info");
    const requestConversationId = conversationId;
    try {
      const result = await sendJarvisMessage(api.runtime, {
        conversationId: requestConversationId,
        message: validated.message,
        context: contextPayload,
      });
      conversationId = result.conversationId;
      const now = new Date().toISOString();
      messages = [
        ...messages,
        {
          id: newMessageId(),
          role: "user" as const,
          text: validated.message,
          createdAt: now,
        },
        {
          id: newMessageId(),
          role: "assistant" as const,
          text: result.reply,
          createdAt: result.createdAt,
        },
      ];
      renderMessages();
      if (input) input.value = "";
      if (contextPayload) {
        callbacks.onContextConsumed?.();
      }
      if (result.historySaved) {
        setBanner(doc, "chat-status", "Reply received and saved to local history.", "info");
        callbacks.onConversationSaved?.();
      } else if (historyEnabled) {
        setBanner(
          doc,
          "chat-status",
          "Reply received, but it could not be saved to local history.",
          "info",
        );
      } else {
        setBanner(
          doc,
          "chat-status",
          "Reply received. Local history is off, so it was not saved.",
          "info",
        );
      }
    } catch (error) {
      const message = safeErrorMessage(error);
      setBanner(doc, "chat-status", "", "info");
      setBanner(doc, "chat-error", message, "error");
    } finally {
      setSendingState(false);
    }
  }

  function initialize(): void {
    renderMessages();
    renderContextAttachment();
    setText(doc, "chat-history-hint", formatHistoryHint(false));
    const form = byId<HTMLFormElement>(doc, "chat-form");
    form?.addEventListener("submit", (event) => {
      event?.preventDefault?.();
      void handleSend();
    });
    onButtonClick(doc, "chat-new-button", () => {
      newConversation();
    });
    onButtonClick(doc, "ask-check-connection-button", () => {
      void refreshStatus();
    });
    onButtonClick(doc, "chat-remove-context-button", () => {
      callbacks.onClearContext?.();
    });
  }

  initialize();

  return {
    refreshStatus,
    setHistoryEnabled(enabled) {
      historyEnabled = enabled;
      setText(doc, "chat-history-hint", formatHistoryHint(enabled));
    },
    setContext(record) {
      attached = record;
      renderContextAttachment();
    },
    newConversation,
    openConversation,
    handleSend,
    currentConversationId: () => conversationId,
    attachedContext: () => attached,
  };
}
