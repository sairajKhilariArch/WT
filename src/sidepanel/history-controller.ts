import {
  byId,
  onButtonClick,
  safeErrorMessage,
  setText,
} from "../shared/dom";
import {
  clearConversations,
  deleteConversation,
  getConversation,
  listConversations,
} from "../shared/extension-client";
import type { ConversationRecord, ConversationSummary } from "../shared/types";
import type { SidePanelChromeApi } from "./sidepanel-api";

export interface HistoryControllerCallbacks {
  onOpenConversation(record: ConversationRecord): void;
}

export interface HistoryController {
  refresh(): Promise<void>;
  setHistoryEnabled(enabled: boolean): void;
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

export function createHistoryController(
  doc: Document,
  api: SidePanelChromeApi,
  callbacks: HistoryControllerCallbacks,
): HistoryController {
  let historyEnabled = false;
  let loading = false;

  function renderHistoryNote(): void {
    const note = byId(doc, "history-disabled-note");
    if (!note) return;
    note.hidden = historyEnabled;
  }

  function clearHistoryList(): void {
    const list = byId(doc, "history-list");
    if (list) list.replaceChildren();
    const empty = byId(doc, "history-empty");
    if (empty) empty.hidden = false;
  }

  function renderList(items: ConversationSummary[]): void {
    const list = byId(doc, "history-list");
    const empty = byId(doc, "history-empty");
    if (!list) return;
    list.replaceChildren();
    if (empty) empty.hidden = items.length > 0;
    for (const item of items) {
      const article = doc.createElement("article");
      article.className = "history-item";
      article.dataset.conversationId = item.id;
      const title = doc.createElement("h3");
      title.className = "history-title";
      title.textContent = item.title;
      const meta = doc.createElement("p");
      meta.className = "history-meta";
      meta.textContent = `Updated ${item.updatedAt} · ${item.messageCount} messages`;
      const actions = doc.createElement("div");
      actions.className = "history-actions";
      const open = doc.createElement("button");
      open.type = "button";
      open.className = "btn btn-secondary btn-small";
      open.textContent = "Open";
      open.addEventListener("click", () => {
        void (async () => {
          try {
            setBanner(doc, "history-error", "", "error");
            const record = await getConversation(api.runtime, item.id);
            callbacks.onOpenConversation(record);
          } catch (error) {
            setBanner(doc, "history-error", safeErrorMessage(error), "error");
          }
        })();
      });
      const remove = doc.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-quiet btn-small";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => {
        void (async () => {
          try {
            setBanner(doc, "history-error", "", "error");
            const result = await deleteConversation(api.runtime, item.id);
            setBanner(
              doc,
              "history-message",
              result.deleted
                ? "Conversation deleted."
                : "Conversation was already removed.",
              "info",
            );
            await refresh();
          } catch (error) {
            setBanner(doc, "history-error", safeErrorMessage(error), "error");
          }
        })();
      });
      actions.appendChild(open);
      actions.appendChild(remove);
      article.appendChild(title);
      article.appendChild(meta);
      article.appendChild(actions);
      list.appendChild(article);
    }
  }

  async function refresh(): Promise<void> {
    if (loading) return;
    loading = true;
    try {
      setBanner(doc, "history-error", "", "error");
      renderHistoryNote();
      const items = await listConversations(api.runtime);
      renderList(items);
    } catch (error) {
      clearHistoryList();
      setBanner(doc, "history-error", safeErrorMessage(error), "error");
    } finally {
      loading = false;
    }
  }

  onButtonClick(doc, "history-refresh-button", () => {
    void refresh();
  });

  onButtonClick(doc, "clear-history-button", () => {
    void (async () => {
      try {
        setBanner(doc, "history-error", "", "error");
        const result = await clearConversations(api.runtime);
        setBanner(
          doc,
          "history-message",
          result.cleared > 0
            ? `Cleared ${result.cleared} saved conversation${result.cleared === 1 ? "" : "s"}.`
            : "No saved conversations to clear.",
          "info",
        );
        await refresh();
      } catch (error) {
        setBanner(doc, "history-error", safeErrorMessage(error), "error");
      }
    })();
  });

  setText(doc, "history-list", "");
  renderHistoryNote();
  clearHistoryList();

  return {
    refresh,
    setHistoryEnabled(enabled) {
      historyEnabled = enabled;
      renderHistoryNote();
    },
  };
}
