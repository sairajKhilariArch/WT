import type {
  ConnectionState,
  JarvisStatusPayload,
  LifecycleState,
  SidePanelPageId,
} from "./types";

export interface SidePanelPageDefinition {
  id: SidePanelPageId;
  label: string;
  title: string;
  description: string;
}

/** Ordered navigation shared by the side panel, tests and documentation. */
export const SIDE_PANEL_PAGES: readonly SidePanelPageDefinition[] = [
  {
    id: "home",
    label: "Home",
    title: "Home",
    description: "Overview of the WTJSE extension, research workspace and Saarthi handoff.",
  },
  {
    id: "ask-jarvis",
    label: "Ask JARVIS",
    title: "Ask JARVIS",
    description: "Chat with the local JARVIS bridge after explicit configuration.",
  },
  {
    id: "current-page",
    label: "Current Page",
    title: "Current Page",
    description: "Explicitly read and attach the current page after permission.",
  },
  {
    id: "open-tabs",
    label: "Open Tabs",
    title: "Open Tabs",
    description: "Explicit tab metadata overview and cross-tab selection for research.",
  },
  {
    id: "research",
    label: "Research",
    title: "Research",
    description: "Read selected tabs explicitly and request JARVIS-orchestrated research.",
  },
  {
    id: "send-to-saarthi",
    label: "Send to Saarthi",
    title: "Send to Saarthi",
    description: "Prepare a development handoff for JARVIS. WTJSE never calls Saarthi directly.",
  },
  {
    id: "history",
    label: "History",
    title: "History",
    description: "Opt-in local conversation history. Page context is never saved.",
  },
  {
    id: "settings",
    label: "Settings",
    title: "Settings",
    description: "JARVIS bridge, local history, permissions and privacy controls.",
  },
];

const PAGE_IDS = new Set<string>(SIDE_PANEL_PAGES.map((page) => page.id));

export function isSidePanelPageId(value: unknown): value is SidePanelPageId {
  return typeof value === "string" && PAGE_IDS.has(value);
}

export function resolveSidePanelPage(value: unknown): SidePanelPageId {
  return isSidePanelPageId(value) ? value : "home";
}

export function getSidePanelPage(
  pageId: SidePanelPageId,
): SidePanelPageDefinition {
  return SIDE_PANEL_PAGES.find((page) => page.id === pageId) ?? SIDE_PANEL_PAGES[0]!;
}

export interface StatusViewModel {
  state: ConnectionState;
  label: string;
  detail: string;
}

export interface StatusSnapshot {
  extension: StatusViewModel;
  jarvis: StatusViewModel;
  monitoring: StatusViewModel;
  currentPage: StatusViewModel;
}

export interface PopupViewModel extends StatusSnapshot {
  version: string;
  error: string | null;
}

export interface StatusSnapshotOptions {
  jarvis?: JarvisStatusPayload | null;
  contextAttached?: boolean;
}

export function formatLifecycleSummary(lifecycle: LifecycleState | null): string {
  if (!lifecycle) {
    return "Background worker has not reported yet.";
  }
  const installed = lifecycle.installedAt
    ? `Installed ${lifecycle.installedAt}`
    : "Install time unknown";
  return `${installed} · worker starts ${lifecycle.workerStarts}`;
}

export function buildStatusSnapshot(
  lifecycle: LifecycleState | null,
  error?: string | null,
  options: StatusSnapshotOptions = {},
): StatusSnapshot {
  const extension: StatusViewModel = error
    ? {
        state: "service_unavailable",
        label: "Background unavailable",
        detail: error,
      }
    : lifecycle
      ? {
          state: "connected",
          label: "Ready",
          detail: formatLifecycleSummary(lifecycle),
        }
      : {
          state: "connecting",
          label: "Starting…",
          detail: "Waiting for background service worker lifecycle state.",
        };

  const jarvis: StatusViewModel = options.jarvis
    ? {
        state: options.jarvis.status.state,
        label: options.jarvis.status.label,
        detail: options.jarvis.status.detail,
      }
    : {
        state: "disconnected",
        label: "Not connected",
        detail: "Open Ask JARVIS or Settings to configure the local bridge.",
      };

  const currentPage: StatusViewModel = options.contextAttached
    ? {
        state: "connected",
        label: "Attached",
        detail: "Filtered page context is attached to the next Ask JARVIS message.",
      }
    : {
        state: "not_configured",
        label: "Not read",
        detail: "Read the current page only when you click Read current page.",
      };

  return {
    extension,
    jarvis,
    monitoring: {
      state: "disconnected",
      label: "Off",
      detail: "Continuous browser monitoring is not enabled. Open Tabs and page reads happen only on explicit clicks.",
    },
    currentPage,
  };
}

export function buildPopupViewModel(
  version: string,
  lifecycle: LifecycleState | null,
  error?: string | null,
  jarvis?: JarvisStatusPayload | null,
): PopupViewModel {
  return {
    version,
    error: error ?? null,
    ...buildStatusSnapshot(lifecycle, error, { jarvis }),
  };
}

export function formatPermissionStatus(granted: boolean): string {
  return granted
    ? "Granted to all HTTP and HTTPS websites."
    : "Not granted. WTJSE has no website access.";
}

export function formatJarvisAccessStatus(granted: boolean): string {
  return granted
    ? "Granted to local JARVIS bridge addresses."
    : "Not granted. WTJSE cannot reach the local JARVIS bridge.";
}

export function formatPageAccessStatus(granted: boolean): string {
  return granted
    ? "Website access granted. Read current page is available."
    : "Website access is not granted. Click Read current page to request it.";
}

export function formatHistoryHint(historyEnabled: boolean): string {
  return historyEnabled
    ? "Local history is on. Replies are saved locally without page context."
    : "Local history is off. Replies are not saved.";
}
