import { isBrowserContextRecord } from "../context/context-record";
import {
  buildJarvisPageContext,
  validateResearchTopic,
} from "../communication/jarvis-contract";
import { hasSiteAccess, requestSiteAccess } from "../security/permissions";
import {
  byId,
  onButtonClick,
  safeErrorMessage,
  setText,
} from "../shared/dom";
import {
  extractTabPages,
  listOpenTabs,
  sendJarvisResearch,
} from "../shared/extension-client";
import type {
  BrowserContextRecord,
  OpenTabSummary,
} from "../shared/types";
import { MAX_SELECTED_RESEARCH_TABS } from "./open-tabs-controller";
import type { SidePanelChromeApi } from "./sidepanel-api";

export interface ResearchCallbacks {
  onConversationSaved?(): void;
  onPermissionsChanged?(): void;
}

export interface ResearchController {
  loadTabs(): Promise<void>;
  setSelection(tabs: OpenTabSummary[], selectedTabIds: number[]): void;
  selectedTabIds(): number[];
  capturedCount(): number;
  setHistoryEnabled(enabled: boolean): void;
}

function newResearchConversationId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `res-${globalThis.crypto.randomUUID()}`;
  }
  return `res-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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

function createBadge(doc: Document, label: string): HTMLElement {
  const badge = doc.createElement("span");
  badge.className = "badge badge-accent";
  badge.textContent = label;
  return badge;
}

export function createResearchController(
  doc: Document,
  api: SidePanelChromeApi,
  callbacks: ResearchCallbacks = {},
): ResearchController {
  let tabs: OpenTabSummary[] = [];
  let selected = new Set<number>();
  let captured: BrowserContextRecord[] = [];
  let loadingTabs = false;
  let reading = false;
  let sending = false;
  let historyEnabled = false;

  function busy(): boolean {
    return reading || sending;
  }

  function updateControls(): void {
    const count = selected.size;
    setText(
      doc,
      "research-selected-count",
      `${count} selected · up to ${MAX_SELECTED_RESEARCH_TABS}`,
    );
    const loadButton = byId<HTMLButtonElement>(doc, "load-research-tabs-button");
    if (loadButton) loadButton.disabled = loadingTabs || busy();
    const readButton = byId<HTMLButtonElement>(doc, "read-selected-tabs-button");
    if (readButton) {
      readButton.disabled = count === 0 || busy();
      readButton.textContent = reading ? "Reading…" : "Read selected tabs";
    }
    const clearButton = byId<HTMLButtonElement>(
      doc,
      "clear-research-sources-button",
    );
    if (clearButton) clearButton.disabled = captured.length === 0 || busy();
    const startButton = byId<HTMLButtonElement>(doc, "start-research-button");
    if (startButton) {
      startButton.disabled = captured.length === 0 || busy();
      startButton.textContent = sending ? "Researching…" : "Start research";
    }
    const topic = byId<HTMLTextAreaElement>(doc, "research-topic");
    if (topic) topic.readOnly = sending;
  }

  function renderTabs(): void {
    const list = byId(doc, "research-tab-list");
    const empty = byId(doc, "research-tabs-empty");
    if (empty) {
      empty.hidden = tabs.length > 0;
      empty.textContent = loadingTabs
        ? "Reading open tab metadata…"
        : "Click Load open tabs, then select up to three tabs to read.";
    }
    if (!list) return;
    list.replaceChildren();
    for (const tab of tabs) {
      const article = doc.createElement("article");
      article.className = "tab-item";
      article.dataset.tabId = String(tab.tabId);

      const label = doc.createElement("label");
      label.className = "tab-main";
      const checkbox = doc.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "tab-checkbox";
      checkbox.checked = selected.has(tab.tabId);
      checkbox.dataset.tabId = String(tab.tabId);
      checkbox.setAttribute("aria-label", `Use ${tab.title} as a research source`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          if (selected.size >= MAX_SELECTED_RESEARCH_TABS) {
            checkbox.checked = false;
            setBanner(
              doc,
              "research-error",
              `Select up to ${MAX_SELECTED_RESEARCH_TABS} tabs for research.`,
              "error",
            );
            return;
          }
          selected.add(tab.tabId);
        } else {
          selected.delete(tab.tabId);
        }
        setBanner(doc, "research-error", "", "error");
        if (captured.length > 0) {
          captured = [];
          renderSources();
          setBanner(
            doc,
            "research-status",
            "Selection changed. Read the selected tabs again before starting research.",
            "info",
          );
        }
        updateControls();
      });

      const copy = doc.createElement("div");
      copy.className = "tab-copy";
      const title = doc.createElement("p");
      title.className = "tab-title";
      title.textContent = tab.title;
      const url = doc.createElement("p");
      url.className = "tab-url";
      url.textContent = tab.url;
      copy.appendChild(title);
      copy.appendChild(url);
      label.appendChild(checkbox);
      label.appendChild(copy);

      const badges = doc.createElement("div");
      badges.className = "tab-badges";
      if (tab.active) badges.appendChild(createBadge(doc, "Active"));
      if (tab.pinned) badges.appendChild(createBadge(doc, "Pinned"));

      article.appendChild(label);
      if (badges.children.length > 0) article.appendChild(badges);
      list.appendChild(article);
    }
  }

  function renderSources(): void {
    const card = byId(doc, "research-sources-card");
    const list = byId(doc, "research-sources-list");
    const clearButton = byId<HTMLButtonElement>(
      doc,
      "clear-research-sources-button",
    );
    if (clearButton) clearButton.disabled = captured.length === 0 || busy();
    if (card) card.hidden = captured.length === 0;
    setText(
      doc,
      "research-sources-summary",
      captured.length > 0
        ? `${captured.length} tab${captured.length === 1 ? "" : "s"} read. Filtered page text is held in memory only until you start research or clear it.`
        : "",
    );
    if (!list) return;
    list.replaceChildren();
    for (const record of captured) {
      const item = doc.createElement("article");
      item.className = "research-source-item";
      item.dataset.tabId = String(record.tab.tabId);
      const title = doc.createElement("p");
      title.className = "research-source-title";
      title.textContent = record.pageTitle || "Untitled page";
      const url = doc.createElement("p");
      url.className = "research-source-url";
      url.textContent = record.url;
      const pageText = typeof record.pageText === "string" ? record.pageText : "";
      const selection =
        typeof record.selectionText === "string" ? record.selectionText : "";
      const meta = doc.createElement("p");
      meta.className = "research-source-meta";
      meta.textContent = `${pageText.length} page characters · ${selection.length} selected characters · Filtered`;
      const preview = doc.createElement("p");
      preview.className = "research-source-preview";
      preview.textContent = pageText
        ? `${pageText.slice(0, 300)}${pageText.length > 300 ? "…" : ""}`
        : "No readable page text found; only page metadata is included.";
      item.appendChild(title);
      item.appendChild(url);
      item.appendChild(meta);
      item.appendChild(preview);
      list.appendChild(item);
    }
  }

  function renderResult(reply: string, note: string): void {
    const card = byId(doc, "research-result-card");
    if (card) card.hidden = false;
    setText(doc, "research-result-text", reply);
    setText(doc, "research-result-note", note);
  }

  function applyTabList(nextTabs: OpenTabSummary[]): void {
    tabs = nextTabs;
    const available = new Set(tabs.map((tab) => tab.tabId));
    selected = new Set([...selected].filter((id) => available.has(id)));
    renderTabs();
  }

  async function loadTabs(): Promise<void> {
    if (loadingTabs || busy()) return;
    loadingTabs = true;
    setBanner(doc, "research-error", "", "error");
    setBanner(doc, "research-status", "Reading open tab metadata…", "info");
    captured = [];
    renderSources();
    updateControls();
    renderTabs();
    try {
      const nextTabs = await listOpenTabs(api.runtime);
      applyTabList(nextTabs);
      loadingTabs = false;
      renderTabs();
      updateControls();
      setBanner(
        doc,
        "research-status",
        nextTabs.length > 0
          ? `Read ${nextTabs.length} open tab${nextTabs.length === 1 ? "" : "s"}. Select up to ${MAX_SELECTED_RESEARCH_TABS}, then click Read selected tabs.`
          : "No HTTP or HTTPS tabs were found. No page text was read.",
        "info",
      );
    } catch (error) {
      loadingTabs = false;
      tabs = [];
      selected = new Set();
      renderTabs();
      updateControls();
      setBanner(doc, "research-status", "", "info");
      setBanner(doc, "research-error", safeErrorMessage(error), "error");
    }
  }

  function setSelection(
    nextTabs: OpenTabSummary[],
    selectedTabIds: number[],
  ): void {
    if (busy()) return;
    const allowed = new Set(nextTabs.slice(0, 50).map((tab) => tab.tabId));
    tabs = nextTabs.filter((tab) => allowed.has(tab.tabId));
    selected = new Set(
      selectedTabIds
        .filter((id) => allowed.has(id))
        .slice(0, MAX_SELECTED_RESEARCH_TABS),
    );
    captured = [];
    renderTabs();
    renderSources();
    updateControls();
    setBanner(doc, "research-error", "", "error");
    setBanner(
      doc,
      "research-status",
      selected.size > 0
        ? `Selected ${selected.size} tab${selected.size === 1 ? "" : "s"} from Open Tabs. Click Read selected tabs to capture filtered text. Nothing is sent yet.`
        : "Select up to three tabs, then click Read selected tabs.",
      "info",
    );
  }

  async function readSelectedTabs(): Promise<void> {
    if (busy()) return;
    const ids = selectedTabIds();
    if (ids.length === 0) {
      setBanner(
        doc,
        "research-error",
        "Select at least one open tab first.",
        "error",
      );
      return;
    }
    reading = true;
    captured = [];
    renderSources();
    updateControls();
    setBanner(doc, "research-error", "", "error");
    setBanner(doc, "research-status", "Checking website access…", "info");
    try {
      let granted = await hasSiteAccess(api.permissions);
      if (!granted) {
        setBanner(doc, "research-status", "Requesting website access…", "info");
        granted = await requestSiteAccess(api.permissions);
        callbacks.onPermissionsChanged?.();
        if (!granted) {
          setBanner(doc, "research-status", "", "info");
          setBanner(
            doc,
            "research-error",
            "Website access was not granted. WTJSE cannot read the selected tabs.",
            "error",
          );
          return;
        }
      }
      setBanner(
        doc,
        "research-status",
        "Reading selected tabs and filtering text…",
        "info",
      );
      const records = await extractTabPages(api.runtime, ids);
      if (
        !Array.isArray(records) ||
        records.length !== ids.length ||
        !records.every(isBrowserContextRecord)
      ) {
        throw new Error("The background worker returned invalid source records.");
      }
      captured = records;
      renderSources();
      setBanner(
        doc,
        "research-status",
        `Read ${captured.length} selected tab${captured.length === 1 ? "" : "s"} and filtered the text. Review it, then start research.`,
        "info",
      );
    } catch (error) {
      captured = [];
      renderSources();
      setBanner(doc, "research-status", "", "info");
      setBanner(doc, "research-error", safeErrorMessage(error), "error");
    } finally {
      reading = false;
      renderSources();
      updateControls();
    }
  }

  async function startResearch(): Promise<void> {
    if (busy()) return;
    const topicInput = byId<HTMLTextAreaElement>(doc, "research-topic");
    const validatedTopic = validateResearchTopic(topicInput?.value ?? "");
    if (!validatedTopic.ok) {
      setBanner(doc, "research-error", validatedTopic.error, "error");
      setBanner(doc, "research-status", "", "info");
      return;
    }
    if (captured.length === 0) {
      setBanner(
        doc,
        "research-error",
        "Read at least one selected tab before starting research.",
        "error",
      );
      setBanner(doc, "research-status", "", "info");
      return;
    }
    const sources = captured
      .map((record) => buildJarvisPageContext(record))
      .filter((source): source is NonNullable<typeof source> => source !== null);
    if (sources.length !== captured.length) {
      setBanner(
        doc,
        "research-error",
        "The captured source context is invalid. Read the selected tabs again.",
        "error",
      );
      return;
    }
    sending = true;
    updateControls();
    setBanner(doc, "research-error", "", "error");
    setBanner(
      doc,
      "research-status",
      "Sending selected sources to JARVIS for research…",
      "info",
    );
    try {
      const result = await sendJarvisResearch(api.runtime, {
        conversationId: newResearchConversationId(),
        topic: validatedTopic.topic,
        sources,
      });
      renderResult(
        result.reply,
        result.historySaved
          ? "Saved to local history without page context."
          : historyEnabled
            ? "Reply received, but it could not be saved to local history."
            : "Local history is off. Page context and replies were not saved.",
      );
      if (topicInput) topicInput.value = "";
      captured = [];
      renderSources();
      if (result.historySaved) {
        setBanner(
          doc,
          "research-status",
          "Research reply received and saved to local history.",
          "info",
        );
        callbacks.onConversationSaved?.();
      } else if (historyEnabled) {
        setBanner(
          doc,
          "research-status",
          "Research reply received, but it could not be saved to local history.",
          "info",
        );
      } else {
        setBanner(
          doc,
          "research-status",
          "Research reply received. Local history is off, so it was not saved.",
          "info",
        );
      }
    } catch (error) {
      setBanner(doc, "research-status", "", "info");
      setBanner(doc, "research-error", safeErrorMessage(error), "error");
    } finally {
      sending = false;
      renderSources();
      updateControls();
    }
  }

  function selectedTabIds(): number[] {
    return tabs.filter((tab) => selected.has(tab.tabId)).map((tab) => tab.tabId);
  }

  onButtonClick(doc, "load-research-tabs-button", () => {
    void loadTabs();
  });

  onButtonClick(doc, "read-selected-tabs-button", () => {
    void readSelectedTabs();
  });

  onButtonClick(doc, "clear-research-sources-button", () => {
    if (busy()) return;
    captured = [];
    renderSources();
    updateControls();
    setBanner(doc, "research-error", "", "error");
    setBanner(doc, "research-status", "Captured sources cleared.", "info");
  });

  onButtonClick(doc, "start-research-button", () => {
    void startResearch();
  });

  const initialResultCard = byId(doc, "research-result-card");
  if (initialResultCard) initialResultCard.hidden = true;
  setText(doc, "research-result-text", "");
  setText(doc, "research-result-note", "");
  renderTabs();
  renderSources();
  updateControls();

  return {
    loadTabs,
    setSelection,
    selectedTabIds,
    capturedCount: () => captured.length,
    setHistoryEnabled(enabled) {
      historyEnabled = enabled;
    },
  };
}
