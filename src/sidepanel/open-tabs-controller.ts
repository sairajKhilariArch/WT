import {
  byId,
  onButtonClick,
  safeErrorMessage,
  setText,
} from "../shared/dom";
import { listOpenTabs } from "../shared/extension-client";
import type { OpenTabSummary } from "../shared/types";
import type { SidePanelChromeApi } from "./sidepanel-api";

export const MAX_SELECTED_RESEARCH_TABS = 3;

export interface OpenTabsCallbacks {
  onUseInResearch?(tabs: OpenTabSummary[], selectedTabIds: number[]): void;
}

export interface OpenTabsController {
  loadTabs(): Promise<void>;
  selectedTabIds(): number[];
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

export function createOpenTabsController(
  doc: Document,
  api: SidePanelChromeApi,
  callbacks: OpenTabsCallbacks = {},
): OpenTabsController {
  let tabs: OpenTabSummary[] = [];
  let selected = new Set<number>();
  let loading = false;

  function updateSelectionUi(): void {
    const count = selected.size;
    setText(
      doc,
      "open-tabs-selection-count",
      `${count} selected · up to ${MAX_SELECTED_RESEARCH_TABS}`,
    );
    const button = byId<HTMLButtonElement>(doc, "research-selected-tabs-button");
    if (button) button.disabled = count === 0 || loading;
  }

  function renderTabs(): void {
    const list = byId(doc, "open-tabs-list");
    const empty = byId(doc, "open-tabs-empty");
    if (empty) {
      empty.hidden = tabs.length > 0;
      empty.textContent = loading
        ? "Reading open tab metadata…"
        : "No HTTP or HTTPS tabs are open. Only readable HTTP and HTTPS tabs are listed.";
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
      checkbox.setAttribute("aria-label", `Select ${tab.title}`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          if (selected.size >= MAX_SELECTED_RESEARCH_TABS) {
            checkbox.checked = false;
            setBanner(
              doc,
              "open-tabs-error",
              `Select up to ${MAX_SELECTED_RESEARCH_TABS} tabs for research.`,
              "error",
            );
            return;
          }
          selected.add(tab.tabId);
          setBanner(doc, "open-tabs-error", "", "error");
        } else {
          selected.delete(tab.tabId);
          setBanner(doc, "open-tabs-error", "", "error");
        }
        updateSelectionUi();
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

  async function loadTabs(): Promise<void> {
    if (loading) return;
    loading = true;
    setBanner(doc, "open-tabs-error", "", "error");
    setBanner(doc, "open-tabs-status", "Reading open tab metadata…", "info");
    renderTabs();
    updateSelectionUi();
    try {
      const nextTabs = await listOpenTabs(api.runtime);
      tabs = nextTabs;
      const available = new Set(tabs.map((tab) => tab.tabId));
      selected = new Set([...selected].filter((id) => available.has(id)));
      loading = false;
      renderTabs();
      updateSelectionUi();
      setBanner(
        doc,
        "open-tabs-status",
        tabs.length > 0
          ? `Read ${tabs.length} open tab${tabs.length === 1 ? "" : "s"}. Select up to ${MAX_SELECTED_RESEARCH_TABS} for research. No page text was read.`
          : "No HTTP or HTTPS tabs were found. No page text was read.",
        "info",
      );
    } catch (error) {
      loading = false;
      tabs = [];
      selected = new Set();
      renderTabs();
      updateSelectionUi();
      setBanner(doc, "open-tabs-status", "", "info");
      setBanner(doc, "open-tabs-error", safeErrorMessage(error), "error");
    }
  }

  function selectedTabIds(): number[] {
    return tabs.filter((tab) => selected.has(tab.tabId)).map((tab) => tab.tabId);
  }

  onButtonClick(doc, "refresh-open-tabs-button", () => {
    void loadTabs();
  });

  onButtonClick(doc, "research-selected-tabs-button", () => {
    const ids = selectedTabIds();
    if (ids.length === 0 || loading) {
      setBanner(
        doc,
        "open-tabs-error",
        "Select at least one tab first.",
        "error",
      );
      return;
    }
    setBanner(doc, "open-tabs-error", "", "error");
    const selectedTabs = tabs.filter((tab) => selected.has(tab.tabId));
    callbacks.onUseInResearch?.(selectedTabs, ids);
  });

  renderTabs();
  updateSelectionUi();

  return {
    loadTabs,
    selectedTabIds,
  };
}
