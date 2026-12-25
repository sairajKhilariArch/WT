/**
 * WTJSE internal data contracts.
 *
 * These types describe browser-side data only. They do not define JARVIS or
 * Saarthi endpoints; real integration contracts are inspected in later phases.
 * No authentication secrets, form values or credentials belong in these types.
 */

export type ProviderId = "jarvis" | "saarthi";

export type ConnectionState =
  | "connected"
  | "connecting"
  | "disconnected"
  | "not_configured"
  | "authentication_failed"
  | "service_unavailable"
  | "model_unavailable";

export interface ConnectionStatus {
  provider: ProviderId;
  state: ConnectionState;
  label: string;
  detail: string;
  checkedAt: string | null;
}

export interface BrowserTabMetadata {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  favIconUrl: string | null;
  active: boolean;
  pinned: boolean;
  incognito: boolean;
}

export interface OpenTabSummary {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  pinned: boolean;
}

export type BrowserEventType =
  | "tab_created"
  | "tab_updated"
  | "tab_removed"
  | "tab_activated"
  | "window_focus_changed";

export interface BrowserEvent {
  schemaVersion: 1;
  eventId: string;
  type: BrowserEventType;
  occurredAt: string;
  tabId: number | null;
  windowId: number | null;
  tab: Partial<BrowserTabMetadata> | null;
}

export type SidePanelPageId =
  | "home"
  | "ask-jarvis"
  | "current-page"
  | "open-tabs"
  | "research"
  | "send-to-saarthi"
  | "history"
  | "settings";

export type ThemePreference = "dark";

export interface PrivacySettings {
  /** Automatic collection stays off. Explicit single-page capture is separate. */
  collectPageText: boolean;
  collectSelection: boolean;
  collectTabsMetadata: boolean;
  sendAutomatically: boolean;
  /** Opt-in local conversation history. Page context is never stored. */
  storeConversationHistory: boolean;
}

export interface ExtensionSettings {
  schemaVersion: 1;
  jarvis: {
    /** Null until a future phase inspects and enables the JARVIS contract. */
    baseUrl: string | null;
    autoConnect: boolean;
  };
  saarthi: {
    /** WTJSE never submits Saarthi work directly; JARVIS orchestrates it. */
    enabled: boolean;
  };
  privacy: PrivacySettings;
  monitoring: {
    enabled: boolean;
    paused: boolean;
  };
  ui: {
    theme: ThemePreference;
    lastSidePanelPage: SidePanelPageId;
  };
}

/**
 * Future internal message envelope for JARVIS. It is intentionally not wired
 * to any URL or API; the transport is defined in a later integration phase.
 */
export interface FutureJarvisMessage {
  protocolVersion: 1;
  direction: "to-jarvis" | "from-jarvis";
  requestId: string;
  action: string;
  sentAt: string;
  payload: unknown;
}

export interface BrowserContextRecord {
  schemaVersion: 1;
  recordId: string;
  capturedAt: string;
  tab: BrowserTabMetadata;
  pageTitle: string;
  url: string;
  selectionText: string | null;
  /** Present only after explicit page capture with page text allowed. */
  pageText?: string | null;
  privacy: {
    filtered: true;
    omittedFields: string[];
  };
}

export interface JarvisStatusPayload {
  status: ConnectionStatus;
  baseUrl: string | null;
  hasToken: boolean;
  localAccessGranted: boolean;
  autoConnect: boolean;
}

export type ChatRole = "user" | "assistant";

export interface ConversationMessage {
  id: string;
  role: ChatRole;
  text: string;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ConversationRecord extends ConversationSummary {
  messages: ConversationMessage[];
}

export type InstallReason =
  | "install"
  | "update"
  | "chrome_update"
  | "shared_module_update"
  | "unknown";

export type LifecycleEventType =
  | "installed"
  | "updated"
  | "startup"
  | "worker_started"
  | "message_handled"
  | "message_rejected"
  | "error";

export interface LifecycleEvent {
  at: string;
  type: LifecycleEventType;
  detail: string;
}

export interface LifecycleState {
  schemaVersion: 1;
  installId: string;
  installedAt: string | null;
  updatedAt: string | null;
  lastInstalledReason: InstallReason | null;
  lastStartedAt: string | null;
  workerStartedAt: string | null;
  workerStarts: number;
  version: string;
  lastError: string | null;
  recentEvents: LifecycleEvent[];
}
