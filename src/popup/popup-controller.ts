import {
  byId,
  onButtonClick,
  safeErrorMessage,
  setHidden,
  setStatusState,
  setText,
} from "../shared/dom";
import {
  requestJarvisStatus,
  requestLifecycleStatus,
} from "../shared/extension-client";
import { STORAGE_KEYS } from "../shared/settings";
import type { JarvisStatusPayload, SidePanelPageId } from "../shared/types";
import {
  buildPopupViewModel,
  type PopupViewModel,
  type StatusViewModel,
} from "../shared/ui-model";

export interface PopupChromeApi {
  runtime: {
    getManifest(): { version: string };
    sendMessage(message: unknown): Promise<unknown>;
  };
  windows: {
    readonly WINDOW_ID_CURRENT: number;
  };
  sidePanel: {
    open(options: { windowId: number }): Promise<void>;
  };
  storage: {
    session: {
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
}

function renderStatusRow(
  doc: Document,
  prefix: string,
  status: StatusViewModel,
): void {
  setStatusState(byId(doc, `${prefix}-status-row`), status.state);
  setText(doc, `${prefix}-status-label`, status.label);
  setText(doc, `${prefix}-status-detail`, status.detail);
}

function renderPopup(doc: Document, view: PopupViewModel): void {
  setText(doc, "popup-version", `v${view.version}`);
  renderStatusRow(doc, "extension", view.extension);
  renderStatusRow(doc, "jarvis", view.jarvis);
  renderStatusRow(doc, "monitoring", view.monitoring);
  renderStatusRow(doc, "current-page", view.currentPage);
  if (view.error) {
    setText(doc, "popup-error", `Background status unavailable: ${view.error}`);
    setHidden(doc, "popup-error", false);
  } else {
    setText(doc, "popup-error", "");
    setHidden(doc, "popup-error", true);
  }
}

async function openSidePanelPage(
  doc: Document,
  api: PopupChromeApi,
  page: SidePanelPageId,
): Promise<void> {
  try {
    setHidden(doc, "popup-error", true);
    // Call sidePanel.open and the session write in the click gesture turn.
    // Chrome requires windowId or tabId; WINDOW_ID_CURRENT resolves to the
    // window that owns this popup without an extra async lookup.
    const write = api.storage.session.set({
      [STORAGE_KEYS.pendingSidePanelPage]: page,
    });
    const open = api.sidePanel.open({
      windowId: api.windows.WINDOW_ID_CURRENT,
    });
    await Promise.all([write, open]);
  } catch (error) {
    setText(doc, "popup-error", safeErrorMessage(error));
    setHidden(doc, "popup-error", false);
  }
}

export async function initializePopup(
  doc: Document,
  api: PopupChromeApi,
): Promise<void> {
  const version = api.runtime.getManifest().version;
  renderPopup(doc, buildPopupViewModel(version, null, null, null));

  onButtonClick(doc, "open-sidepanel-button", () => {
    void openSidePanelPage(doc, api, "home");
  });
  onButtonClick(doc, "open-settings-button", () => {
    void openSidePanelPage(doc, api, "settings");
  });
  onButtonClick(doc, "quick-ask-button", () => {
    void openSidePanelPage(doc, api, "ask-jarvis");
  });
  onButtonClick(doc, "quick-read-page-button", () => {
    void openSidePanelPage(doc, api, "current-page");
  });
  onButtonClick(doc, "quick-research-button", () => {
    void openSidePanelPage(doc, api, "research");
  });
  onButtonClick(doc, "quick-saarthi-button", () => {
    void openSidePanelPage(doc, api, "send-to-saarthi");
  });

  const [lifecycleResult, jarvisResult] = await Promise.allSettled([
    requestLifecycleStatus(api.runtime),
    requestJarvisStatus(api.runtime),
  ]);
  const jarvis: JarvisStatusPayload | null =
    jarvisResult.status === "fulfilled" ? jarvisResult.value : null;
  if (lifecycleResult.status === "rejected") {
    const message = safeErrorMessage(lifecycleResult.reason);
    renderPopup(doc, buildPopupViewModel(version, null, message, jarvis));
  } else {
    renderPopup(
      doc,
      buildPopupViewModel(version, lifecycleResult.value, null, jarvis),
    );
  }
}
