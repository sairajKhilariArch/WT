import type { ExtensionSettings, SidePanelPageId, ThemePreference } from "./types";

/** Storage keys are namespaced and versioned so future migrations stay explicit. */
export const STORAGE_KEYS = {
  lifecycle: "wtjse.lifecycle.v1",
  settings: "wtjse.settings.v1",
  pendingSidePanelPage: "wtjse.pendingSidePanelPage.v1",
  conversations: "wtjse.conversations.v1",
  pendingPageContext: "wtjse.pendingPageContext.v1",
  jarvisToken: "wtjse.jarvis.token.v1",
  jarvisStatus: "wtjse.jarvis.status.v1",
} as const;

/**
 * Privacy-first defaults. Every automatic collection/send switch is false.
 * The JARVIS bridge address stays null until the user saves one in Settings.
 * Tokens are never stored in settings; they live only in session storage.
 */
export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  schemaVersion: 1,
  jarvis: {
    baseUrl: null,
    autoConnect: false,
  },
  saarthi: {
    enabled: false,
  },
  privacy: {
    collectPageText: false,
    collectSelection: false,
    collectTabsMetadata: false,
    sendAutomatically: false,
    storeConversationHistory: false,
  },
  monitoring: {
    enabled: false,
    paused: false,
  },
  ui: {
    theme: "dark",
    lastSidePanelPage: "home",
  },
};

export function cloneDefaultSettings(): ExtensionSettings {
  return structuredClone(DEFAULT_EXTENSION_SETTINGS);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function validPage(value: unknown): SidePanelPageId {
  const pages: SidePanelPageId[] = [
    "home",
    "ask-jarvis",
    "current-page",
    "open-tabs",
    "research",
    "send-to-saarthi",
    "history",
    "settings",
  ];
  return typeof value === "string" && pages.includes(value as SidePanelPageId)
    ? (value as SidePanelPageId)
    : "home";
}

/**
 * Normalizes stored settings so earlier Phase 1 objects gain Phase 2 defaults
 * without losing user choices. Tokens and unknown fields are never preserved.
 */
export function normalizeSettings(raw: unknown): ExtensionSettings {
  const defaults = cloneDefaultSettings();
  if (!isRecord(raw) || raw.schemaVersion !== 1) {
    return defaults;
  }
  const jarvis = isRecord(raw.jarvis) ? raw.jarvis : {};
  const saarthi = isRecord(raw.saarthi) ? raw.saarthi : {};
  const privacy = isRecord(raw.privacy) ? raw.privacy : {};
  const monitoring = isRecord(raw.monitoring) ? raw.monitoring : {};
  const ui = isRecord(raw.ui) ? raw.ui : {};
  const theme: ThemePreference = "dark";
  return {
    schemaVersion: 1,
    jarvis: {
      baseUrl:
        typeof jarvis.baseUrl === "string" && jarvis.baseUrl.length <= 200
          ? jarvis.baseUrl
          : null,
      autoConnect: boolOr(jarvis.autoConnect, defaults.jarvis.autoConnect),
    },
    saarthi: {
      enabled: boolOr(saarthi.enabled, defaults.saarthi.enabled),
    },
    privacy: {
      collectPageText: boolOr(
        privacy.collectPageText,
        defaults.privacy.collectPageText,
      ),
      collectSelection: boolOr(
        privacy.collectSelection,
        defaults.privacy.collectSelection,
      ),
      collectTabsMetadata: boolOr(
        privacy.collectTabsMetadata,
        defaults.privacy.collectTabsMetadata,
      ),
      sendAutomatically: boolOr(
        privacy.sendAutomatically,
        defaults.privacy.sendAutomatically,
      ),
      storeConversationHistory: boolOr(
        privacy.storeConversationHistory,
        defaults.privacy.storeConversationHistory,
      ),
    },
    monitoring: {
      enabled: boolOr(monitoring.enabled, defaults.monitoring.enabled),
      paused: boolOr(monitoring.paused, defaults.monitoring.paused),
    },
    ui: {
      theme,
      lastSidePanelPage: validPage(ui.lastSidePanelPage),
    },
  };
}
