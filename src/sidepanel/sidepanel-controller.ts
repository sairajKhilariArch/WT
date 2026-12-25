import { isBrowserContextRecord } from "../context/context-record";
import {
  byId,
  onButtonClick,
  safeErrorMessage,
  setStatusState,
  setText,
} from "../shared/dom";
import {
  clearJarvisToken,
  extractActivePage,
  getSettings,
  requestLifecycleStatus,
  saveJarvisConnection,
  updateSettings,
} from "../shared/extension-client";
import { STORAGE_KEYS } from "../shared/settings";
import type {
  BrowserContextRecord,
  ExtensionSettings,
  JarvisStatusPayload,
  LifecycleState,
  SidePanelPageId,
} from "../shared/types";
import {
  buildStatusSnapshot,
  formatJarvisAccessStatus,
  formatLifecycleSummary,
  formatPageAccessStatus,
  formatPermissionStatus,
  getSidePanelPage,
  resolveSidePanelPage,
} from "../shared/ui-model";
import {
  hasJarvisAccess,
  hasSiteAccess,
  requestJarvisAccess,
  requestSiteAccess,
  revokeJarvisAccess,
  revokeSiteAccess,
} from "../security/permissions";
import { createHistoryController, type HistoryController } from "./history-controller";
import {
  createJarvisChatController,
  type JarvisChatController,
} from "./jarvis-chat-controller";
import { createOpenTabsController } from "./open-tabs-controller";
import {
  createResearchController,
  type ResearchController,
} from "./research-controller";
import {
  createSendToSaarthiController,
  type SendToSaarthiController,
} from "./send-to-saarthi-controller";
import type {
  SessionStorageChange,
  SidePanelChromeApi,
} from "./sidepanel-api";

export type { SessionStorageChange, SidePanelChromeApi } from "./sidepanel-api";

export interface SidePanelController {
  navigate(pageId: SidePanelPageId): void;
  currentPage(): SidePanelPageId;
  refreshStatus(): Promise<void>;
  refreshPermissions(): Promise<void>;
}

interface SidePanelControllerInternal extends SidePanelController {
  initialize(): Promise<void>;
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

function renderStatusRow(
  doc: Document,
  prefix: string,
  status: { state: string; label: string; detail: string },
): void {
  setStatusState(byId(doc, `${prefix}-status-row`), status.state);
  setText(doc, `${prefix}-status-label`, status.label);
  setText(doc, `${prefix}-status-detail`, status.detail);
}

function renderPagePreview(
  doc: Document,
  record: BrowserContextRecord | null,
): void {
  const card = byId(doc, "page-preview-card");
  if (!record) {
    if (card) card.hidden = true;
    setText(doc, "page-preview-title", "");
    setText(doc, "page-preview-url", "");
    setText(doc, "page-preview-stats", "");
    setText(doc, "page-preview-privacy", "");
    setText(doc, "page-preview-text", "");
    setText(doc, "page-preview-selection-note", "");
    return;
  }
  const pageText = typeof record.pageText === "string" ? record.pageText : "";
  const selection =
    typeof record.selectionText === "string" ? record.selectionText : "";
  if (card) card.hidden = false;
  setText(doc, "page-preview-title", record.pageTitle || "Untitled page");
  setText(doc, "page-preview-url", record.url);
  setText(
    doc,
    "page-preview-stats",
    `${pageText.length} page characters · ${selection.length} selected characters`,
  );
  setText(
    doc,
    "page-preview-privacy",
    `Filtered. Omitted: ${record.privacy.omittedFields.join(", ") || "none"}.`,
  );
  const previewText = pageText
    ? `${pageText.slice(0, 800)}${pageText.length > 800 ? "…" : ""}`
    : "No readable page text found; only page metadata is included.";
  setText(doc, "page-preview-text", previewText);
  setText(
    doc,
    "page-preview-selection-note",
    selection
      ? `Selection included (${selection.length} characters).`
      : "No selection text included.",
  );
}

function formatTokenStatus(hasToken: boolean): string {
  return hasToken
    ? "Bridge token stored for this browser session."
    : "No bridge token stored for this browser session.";
}

export function createSidePanelController(
  doc: Document,
  api: SidePanelChromeApi,
): SidePanelControllerInternal {
  const version = api.runtime.getManifest().version;
  const navButtons = Array.from(
    doc.querySelectorAll<HTMLButtonElement>(".nav-item"),
  );
  const pages = Array.from(doc.querySelectorAll<HTMLElement>(".page"));
  let active: SidePanelPageId = "home";
  let latestLifecycle: LifecycleState | null = null;
  let latestLifecycleError: string | null = null;
  let latestJarvisStatus: JarvisStatusPayload | null = null;
  let historyEnabled = false;
  let pendingContext: BrowserContextRecord | null = null;
  let currentPreview: BrowserContextRecord | null = null;

  let chatController: JarvisChatController;
  let historyController: HistoryController;
  let researchController: ResearchController;
  let sendToSaarthiController: SendToSaarthiController;

  function renderStatuses(): void {
    const snapshot = buildStatusSnapshot(latestLifecycle, latestLifecycleError, {
      jarvis: latestJarvisStatus,
      contextAttached: pendingContext !== null,
    });
    renderStatusRow(doc, "side-extension", snapshot.extension);
    renderStatusRow(doc, "side-jarvis", snapshot.jarvis);
    renderStatusRow(doc, "side-monitoring", snapshot.monitoring);
    renderStatusRow(doc, "side-current-page", snapshot.currentPage);
    if (latestJarvisStatus) {
      renderStatusRow(doc, "ask-jarvis", snapshot.jarvis);
      setText(doc, "ask-jarvis-status-detail", snapshot.jarvis.detail);
    }
    renderStatusRow(doc, "research-jarvis", snapshot.jarvis);
    renderStatusRow(doc, "saarthi-jarvis", snapshot.jarvis);
    setText(doc, "footer-jarvis-state", `JARVIS: ${snapshot.jarvis.label}`);
    setText(doc, "footer-monitoring-state", `Monitoring: ${snapshot.monitoring.label}`);
    setText(doc, "footer-extension-state", `Extension: ${snapshot.extension.label}`);
    setText(doc, "settings-version", `v${version}`);
    setText(
      doc,
      "settings-lifecycle",
      latestLifecycle
        ? formatLifecycleSummary(latestLifecycle)
        : latestLifecycleError
          ? `Background unavailable: ${latestLifecycleError}`
          : "Waiting for background service worker.",
    );
    if (latestLifecycleError) {
      setBanner(
        doc,
        "sidepanel-error",
        `Background status unavailable: ${latestLifecycleError}`,
        "error",
      );
    } else {
      setBanner(doc, "sidepanel-error", "", "error");
    }
  }

  function renderTokenStatus(): void {
    setText(
      doc,
      "jarvis-token-status",
      formatTokenStatus(latestJarvisStatus?.hasToken === true),
    );
  }

  function updatePendingContext(
    record: BrowserContextRecord | null,
    options: { clearPreview: boolean },
  ): void {
    pendingContext = record;
    if (options.clearPreview || record) {
      currentPreview = record;
      renderPagePreview(doc, record);
    }
    chatController.setContext(record);
    renderStatuses();
  }

  function clearPendingContext(clearPreview = true): void {
    updatePendingContext(null, { clearPreview });
    void api.storage.session
      .remove(STORAGE_KEYS.pendingPageContext)
      .catch(() => undefined);
  }

  async function loadSettings(): Promise<ExtensionSettings | null> {
    try {
      const settings = await getSettings(api.runtime);
      historyEnabled = settings.privacy.storeConversationHistory;
      chatController.setHistoryEnabled(historyEnabled);
      historyController.setHistoryEnabled(historyEnabled);
      researchController.setHistoryEnabled(historyEnabled);
      sendToSaarthiController.setHistoryEnabled(historyEnabled);
      const checkbox = byId<HTMLInputElement>(doc, "history-enabled-checkbox");
      if (checkbox) checkbox.checked = historyEnabled;
      const baseInput = byId<HTMLInputElement>(doc, "jarvis-base-url");
      if (baseInput && !baseInput.value) {
        baseInput.value = settings.jarvis.baseUrl ?? "";
      }
      return settings;
    } catch (error) {
      setBanner(
        doc,
        "jarvis-settings-message",
        `Could not load settings: ${safeErrorMessage(error)}`,
        "error",
      );
      return null;
    }
  }

  function navigate(pageId: SidePanelPageId): void {
    const resolved = resolveSidePanelPage(pageId);
    active = resolved;
    for (const button of navButtons) {
      if (button.dataset.page === resolved) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    }
    for (const page of pages) {
      page.hidden = page.dataset.page !== resolved;
    }
    doc.title = `WTJSE — ${getSidePanelPage(resolved).title}`;
    if (resolved === "history") {
      void historyController.refresh();
    }
  }

  for (const button of navButtons) {
    button.addEventListener("click", () => {
      navigate(resolveSidePanelPage(button.dataset.page));
    });
  }

  async function refreshPermissions(): Promise<void> {
    const siteGranted = await hasSiteAccess(api.permissions);
    const siteStatus = byId(doc, "site-access-status");
    setText(doc, "site-access-status", formatPermissionStatus(siteGranted));
    setStatusState(siteStatus, siteGranted ? "connected" : "disconnected");
    const grantButton = byId<HTMLButtonElement>(doc, "grant-site-access-button");
    const revokeButton = byId<HTMLButtonElement>(doc, "revoke-site-access-button");
    if (grantButton) grantButton.disabled = siteGranted;
    if (revokeButton) revokeButton.disabled = !siteGranted;
    setText(doc, "page-context-access-status", formatPageAccessStatus(siteGranted));
    setStatusState(
      byId(doc, "page-context-access-status"),
      siteGranted ? "connected" : "disconnected",
    );

    const jarvisGranted = await hasJarvisAccess(api.permissions);
    const jarvisStatus = byId(doc, "jarvis-local-access-status");
    setText(
      doc,
      "jarvis-local-access-status",
      formatJarvisAccessStatus(jarvisGranted),
    );
    setStatusState(jarvisStatus, jarvisGranted ? "connected" : "disconnected");
    const grantJarvis = byId<HTMLButtonElement>(doc, "grant-jarvis-access-button");
    const revokeJarvis = byId<HTMLButtonElement>(doc, "revoke-jarvis-access-button");
    if (grantJarvis) grantJarvis.disabled = jarvisGranted;
    if (revokeJarvis) revokeJarvis.disabled = !jarvisGranted;
  }

  async function refreshLifecycle(): Promise<void> {
    try {
      latestLifecycle = await requestLifecycleStatus(api.runtime);
      latestLifecycleError = null;
    } catch (error) {
      latestLifecycle = null;
      latestLifecycleError = safeErrorMessage(error);
    }
    renderStatuses();
  }

  async function refreshStatus(): Promise<void> {
    await refreshPermissions();
    await refreshLifecycle();
    const status = await chatController.refreshStatus();
    if (status) {
      latestJarvisStatus = status;
      renderTokenStatus();
      renderStatuses();
    }
    if (active === "history") {
      await historyController.refresh();
    }
  }

  chatController = createJarvisChatController(doc, api, {
    onStatus(status) {
      latestJarvisStatus = status;
      renderTokenStatus();
      renderStatuses();
    },
    onContextConsumed() {
      clearPendingContext(true);
    },
    onClearContext() {
      clearPendingContext(true);
    },
    onConversationSaved() {
      if (historyEnabled) {
        void historyController.refresh();
      }
    },
    navigate(page) {
      navigate(page);
    },
  });

  historyController = createHistoryController(doc, api, {
    onOpenConversation(record) {
      chatController.openConversation(record);
    },
  });

  researchController = createResearchController(doc, api, {
    onConversationSaved() {
      if (historyEnabled) {
        void historyController.refresh();
      }
    },
    onPermissionsChanged() {
      void refreshPermissions();
    },
  });

  sendToSaarthiController = createSendToSaarthiController(doc, api, {
    onConversationSaved() {
      if (historyEnabled) {
        void historyController.refresh();
      }
    },
  });

  createOpenTabsController(doc, api, {
    onUseInResearch(tabs, selectedTabIds) {
      researchController.setSelection(tabs, selectedTabIds);
      navigate("research");
    },
  });

  onButtonClick(doc, "refresh-status-button", () => {
    void refreshStatus();
  });

  onButtonClick(doc, "grant-site-access-button", () => {
    void (async () => {
      setBanner(doc, "settings-message", "Requesting website access…", "info");
      const granted = await requestSiteAccess(api.permissions);
      await refreshPermissions();
      setBanner(
        doc,
        "settings-message",
        granted
          ? "Access granted to all HTTP and HTTPS websites."
          : "Website access was not granted.",
        granted ? "info" : "error",
      );
    })();
  });

  onButtonClick(doc, "revoke-site-access-button", () => {
    void (async () => {
      const removed = await revokeSiteAccess(api.permissions);
      await refreshPermissions();
      setBanner(
        doc,
        "settings-message",
        removed
          ? "Website access revoked. WTJSE has no website access."
          : "Website access could not be revoked.",
        removed ? "info" : "error",
      );
    })();
  });

  onButtonClick(doc, "grant-jarvis-access-button", () => {
    void (async () => {
      setBanner(doc, "jarvis-settings-message", "Requesting local JARVIS access…", "info");
      const granted = await requestJarvisAccess(api.permissions);
      await refreshPermissions();
      setBanner(
        doc,
        "jarvis-settings-message",
        granted
          ? "Local JARVIS access granted."
          : "Local JARVIS access was not granted.",
        granted ? "info" : "error",
      );
    })();
  });

  onButtonClick(doc, "revoke-jarvis-access-button", () => {
    void (async () => {
      const removed = await revokeJarvisAccess(api.permissions);
      await refreshPermissions();
      setBanner(
        doc,
        "jarvis-settings-message",
        removed
          ? "Local JARVIS access revoked."
          : "Local JARVIS access could not be revoked.",
        removed ? "info" : "error",
      );
    })();
  });

  const jarvisForm = byId<HTMLFormElement>(doc, "jarvis-settings-form");
  jarvisForm?.addEventListener("submit", (event) => {
    event?.preventDefault?.();
    void (async () => {
      const baseInput = byId<HTMLInputElement>(doc, "jarvis-base-url");
      const tokenInput = byId<HTMLInputElement>(doc, "jarvis-token");
      const baseUrl = baseInput?.value.trim() ?? "";
      const token = tokenInput?.value.trim() ?? "";
      try {
        setBanner(doc, "jarvis-settings-message", "Saving and checking connection…", "info");
        const status = await saveJarvisConnection(api.runtime, {
          baseUrl,
          ...(token ? { token } : {}),
        });
        latestJarvisStatus = status;
        if (baseInput && status.baseUrl) baseInput.value = status.baseUrl;
        if (tokenInput) tokenInput.value = "";
        renderTokenStatus();
        renderStatuses();
        setBanner(
          doc,
          "jarvis-settings-message",
          `Connection saved. ${status.status.label}: ${status.status.detail}`,
          status.status.state === "connected" ? "info" : "error",
        );
      } catch (error) {
        setBanner(doc, "jarvis-settings-message", safeErrorMessage(error), "error");
      }
    })();
  });

  onButtonClick(doc, "test-jarvis-button", () => {
    void (async () => {
      setBanner(doc, "jarvis-settings-message", "Checking JARVIS connection…", "info");
      const status = await chatController.refreshStatus();
      if (!status) {
        setBanner(
          doc,
          "jarvis-settings-message",
          "Could not check the JARVIS connection.",
          "error",
        );
        return;
      }
      latestJarvisStatus = status;
      renderTokenStatus();
      renderStatuses();
      setBanner(
        doc,
        "jarvis-settings-message",
        `${status.status.label}: ${status.status.detail}`,
        status.status.state === "connected" ? "info" : "error",
      );
    })();
  });

  onButtonClick(doc, "clear-jarvis-token-button", () => {
    void (async () => {
      try {
        const status = await clearJarvisToken(api.runtime);
        latestJarvisStatus = status;
        const tokenInput = byId<HTMLInputElement>(doc, "jarvis-token");
        if (tokenInput) tokenInput.value = "";
        renderTokenStatus();
        renderStatuses();
        setBanner(doc, "jarvis-settings-message", "JARVIS bridge token cleared.", "info");
      } catch (error) {
        setBanner(doc, "jarvis-settings-message", safeErrorMessage(error), "error");
      }
    })();
  });

  const historyCheckbox = byId<HTMLInputElement>(doc, "history-enabled-checkbox");
  historyCheckbox?.addEventListener("change", () => {
    void (async () => {
      const nextEnabled = historyCheckbox.checked === true;
      setBanner(doc, "history-settings-message", "Saving history setting…", "info");
      try {
        const settings = await updateSettings(api.runtime, {
          storeConversationHistory: nextEnabled,
        });
        historyEnabled = settings.privacy.storeConversationHistory;
        historyCheckbox.checked = historyEnabled;
        chatController.setHistoryEnabled(historyEnabled);
        historyController.setHistoryEnabled(historyEnabled);
        researchController.setHistoryEnabled(historyEnabled);
        sendToSaarthiController.setHistoryEnabled(historyEnabled);
        setBanner(
          doc,
          "history-settings-message",
          historyEnabled
            ? "Local history is on. Future replies are saved locally without page context."
            : "Local history is off. Existing saved conversations remain until you clear them.",
          "info",
        );
        await historyController.refresh();
      } catch (error) {
        historyCheckbox.checked = historyEnabled;
        setBanner(
          doc,
          "history-settings-message",
          safeErrorMessage(error),
          "error",
        );
      }
    })();
  });

  onButtonClick(doc, "read-current-page-button", () => {
    void (async () => {
      setBanner(doc, "current-page-error", "", "error");
      setBanner(doc, "current-page-status", "Checking website access…", "info");
      try {
        let granted = await hasSiteAccess(api.permissions);
        if (!granted) {
          setBanner(doc, "current-page-status", "Requesting website access…", "info");
          granted = await requestSiteAccess(api.permissions);
          await refreshPermissions();
          if (!granted) {
            setBanner(
              doc,
              "current-page-error",
              "Website access was not granted. WTJSE cannot read this page.",
              "error",
            );
            setBanner(doc, "current-page-status", "", "info");
            return;
          }
        }
        setBanner(doc, "current-page-status", "Reading current page…", "info");
        const record = await extractActivePage(api.runtime);
        if (!isBrowserContextRecord(record)) {
          throw new Error("The background worker returned an invalid page record.");
        }
        currentPreview = record;
        renderPagePreview(doc, record);
        setBanner(
          doc,
          "current-page-status",
          "Page read and filtered. Review it, then attach it to Ask JARVIS.",
          "info",
        );
      } catch (error) {
        setBanner(doc, "current-page-status", "", "info");
        setBanner(doc, "current-page-error", safeErrorMessage(error), "error");
      }
    })();
  });

  onButtonClick(doc, "clear-page-preview-button", () => {
    clearPendingContext(true);
    setBanner(doc, "current-page-error", "", "error");
    setBanner(doc, "current-page-status", "Page preview cleared.", "info");
  });

  onButtonClick(doc, "attach-page-context-button", () => {
    if (!currentPreview) {
      setBanner(
        doc,
        "current-page-error",
        "Read the current page first.",
        "error",
      );
      return;
    }
    updatePendingContext(currentPreview, { clearPreview: false });
    void api.storage.session
      .set({ [STORAGE_KEYS.pendingPageContext]: currentPreview })
      .catch(() => undefined);
    setBanner(doc, "current-page-error", "", "error");
    setBanner(
      doc,
      "current-page-status",
      "Page context attached to Ask JARVIS. Nothing is sent until you click Send.",
      "info",
    );
    navigate("ask-jarvis");
  });

  api.storage.session.onChanged?.addListener((changes) => {
    const pageChange = changes[STORAGE_KEYS.pendingSidePanelPage];
    if (pageChange && typeof pageChange.newValue === "string") {
      navigate(resolveSidePanelPage(pageChange.newValue));
      void api.storage.session
        .remove(STORAGE_KEYS.pendingSidePanelPage)
        .catch(() => undefined);
    }
    const contextChange = changes[STORAGE_KEYS.pendingPageContext];
    if (contextChange) {
      if (isBrowserContextRecord(contextChange.newValue)) {
        updatePendingContext(contextChange.newValue, { clearPreview: false });
      } else if (contextChange.newValue === undefined || contextChange.newValue === null) {
        updatePendingContext(null, { clearPreview: true });
      }
    }
  });

  renderPagePreview(doc, null);
  renderStatuses();

  async function initialize(): Promise<void> {
    navigate("home");
    try {
      const stored = await api.storage.session.get([
        STORAGE_KEYS.pendingSidePanelPage,
        STORAGE_KEYS.pendingPageContext,
      ]);
      const pendingPage = stored[STORAGE_KEYS.pendingSidePanelPage];
      if (typeof pendingPage === "string") {
        navigate(resolveSidePanelPage(pendingPage));
        await api.storage.session
          .remove(STORAGE_KEYS.pendingSidePanelPage)
          .catch(() => undefined);
      }
      const context = stored[STORAGE_KEYS.pendingPageContext];
      if (context !== undefined) {
        if (isBrowserContextRecord(context)) {
          updatePendingContext(context, { clearPreview: false });
        } else {
          await api.storage.session
            .remove(STORAGE_KEYS.pendingPageContext)
            .catch(() => undefined);
        }
      }
    } catch {
      navigate("home");
    }

    await refreshPermissions();
    await loadSettings();
    await refreshLifecycle();
    const status = await chatController.refreshStatus();
    if (status) {
      latestJarvisStatus = status;
      renderTokenStatus();
      renderStatuses();
    }
    if (active === "history") {
      await historyController.refresh();
    }
  }

  return {
    navigate,
    currentPage: () => active,
    refreshStatus,
    refreshPermissions,
    initialize,
  };
}

export async function initializeSidePanel(
  doc: Document,
  api: SidePanelChromeApi,
): Promise<SidePanelController> {
  const controller = createSidePanelController(doc, api);
  await controller.initialize();
  return controller;
}
