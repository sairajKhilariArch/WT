import {
  validatePageSnapshot,
  type ExtractPageMessage,
} from "../communication/page-snapshot";
import type { ExtensionErrorCode } from "../communication/messages";
import { PAGE_TITLE_MAX_CHARS } from "../context/limits";
import { SITE_ACCESS_ORIGINS } from "../security/permissions";
import {
  defaultPrivacyFilter,
  sanitizeText,
  sanitizeUrl,
} from "../security/privacy-filter";
import type { BrowserContextRecord } from "../shared/types";

export interface ActiveTabMetadata {
  id?: number;
  windowId?: number;
  title?: string;
  url?: string;
  favIconUrl?: string;
  active?: boolean;
  pinned?: boolean;
  incognito?: boolean;
}

export interface PageContextChromeApi {
  tabs: {
    query(queryInfo: {
      active?: boolean;
      currentWindow?: boolean;
    }): Promise<ActiveTabMetadata[]>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
  };
  scripting: {
    executeScript(injection: {
      target: { tabId: number };
      files: string[];
    }): Promise<unknown>;
  };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
  };
}

export type PageExtractionResult =
  | { ok: true; record: BrowserContextRecord }
  | { ok: false; code: ExtensionErrorCode; error: string };

export type TabPagesExtractionResult =
  | { ok: true; records: BrowserContextRecord[] }
  | { ok: false; code: ExtensionErrorCode; error: string };

const MAX_SELECTED_TABS = 3;

function newId(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function siteAccessGranted(api: PageContextChromeApi): Promise<boolean> {
  try {
    return await api.permissions.contains({
      origins: [...SITE_ACCESS_ORIGINS],
    });
  } catch {
    return false;
  }
}

function siteAccessError(): {
  ok: false;
  code: ExtensionErrorCode;
  error: string;
} {
  return {
    ok: false,
    code: "SITE_ACCESS_NOT_GRANTED",
    error: "Grant website access in Settings before reading a page.",
  };
}

function supportedTabUrl(
  tab: ActiveTabMetadata | undefined,
  missingError: string,
): { ok: true; tab: ActiveTabMetadata; url: string } | { ok: false; code: ExtensionErrorCode; error: string } {
  if (!tab || typeof tab.id !== "number") {
    return { ok: false, code: "PAGE_UNSUPPORTED", error: missingError };
  }
  if (tab.incognito) {
    return {
      ok: false,
      code: "PAGE_UNSUPPORTED",
      error: "Incognito tabs are not supported.",
    };
  }
  const rawUrl = typeof tab.url === "string" ? tab.url : "";
  const url = sanitizeUrl(rawUrl);
  if (!url) {
    return {
      ok: false,
      code: "PAGE_UNSUPPORTED",
      error: "WTJSE can only read HTTP and HTTPS pages.",
    };
  }
  return { ok: true, tab, url };
}

async function extractSupportedTabSnapshot(
  api: PageContextChromeApi,
  tab: ActiveTabMetadata,
  url: string,
): Promise<PageExtractionResult> {
  if (typeof tab.id !== "number") {
    return {
      ok: false,
      code: "PAGE_UNSUPPORTED",
      error: "No active tab was found.",
    };
  }
  try {
    await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content/content-script.js"],
    });
  } catch {
    return {
      ok: false,
      code: "EXTRACTION_FAILED",
      error: "WTJSE could not access this page. Check website access and reload the tab.",
    };
  }

  const message: ExtractPageMessage = {
    source: "wtjse-background",
    protocolVersion: 1,
    type: "WTJSE_EXTRACT_PAGE",
    requestId: newId("extract"),
  };
  let rawSnapshot: unknown;
  try {
    rawSnapshot = await api.tabs.sendMessage(tab.id, message);
  } catch {
    return {
      ok: false,
      code: "EXTRACTION_FAILED",
      error: "The page did not respond. Reload the page and try again.",
    };
  }

  const validated = validatePageSnapshot(rawSnapshot);
  if (!validated.ok) {
    return {
      ok: false,
      code: "EXTRACTION_FAILED",
      error: "The page returned an invalid snapshot.",
    };
  }
  const snapshot = validated.snapshot;
  if (sanitizeUrl(snapshot.url) !== url) {
    return {
      ok: false,
      code: "EXTRACTION_FAILED",
      error: "The page changed while it was being read. Try again.",
    };
  }

  const title = sanitizeText(
    snapshot.title || tab.title || "",
    PAGE_TITLE_MAX_CHARS,
  );
  const tabMetadata = {
    tabId: tab.id,
    windowId: typeof tab.windowId === "number" ? tab.windowId : -1,
    title,
    url,
    favIconUrl:
      typeof tab.favIconUrl === "string" && tab.favIconUrl
        ? sanitizeUrl(tab.favIconUrl)
        : null,
    active: tab.active !== false,
    pinned: Boolean(tab.pinned),
    incognito: false,
  };
  const record = defaultPrivacyFilter.filter(
    {
      schemaVersion: 1,
      recordId: newId("ctx"),
      capturedAt: new Date().toISOString(),
      tab: tabMetadata,
      pageTitle: title,
      url,
      selectionText: snapshot.selectionText,
      pageText: snapshot.pageText,
    },
    { allowSelection: true, allowPageText: true },
  );
  return { ok: true, record };
}

/**
 * Reads the active HTTP/HTTPS tab only after explicit user action. Requires
 * optional website access, injects the bounded content script on demand and
 * always applies the privacy filter with page text and selection enabled for
 * this single capture. Never stores the record.
 */
export async function extractActivePageSnapshot(
  api: PageContextChromeApi,
): Promise<PageExtractionResult> {
  if (!(await siteAccessGranted(api))) {
    return siteAccessError();
  }

  let tab: ActiveTabMetadata | undefined;
  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    tab = tabs[0];
  } catch {
    return {
      ok: false,
      code: "EXTRACTION_FAILED",
      error: "WTJSE could not inspect the active tab.",
    };
  }
  const supported = supportedTabUrl(tab, "No active tab was found.");
  if (!supported.ok) return supported;
  return extractSupportedTabSnapshot(api, supported.tab, supported.url);
}

/**
 * Reads up to three explicitly selected HTTP/HTTPS tabs after user action.
 * Each tab is read in its own injected content script and filtered in the
 * background. Partial results are discarded if any selected tab fails.
 * Nothing is stored or sent by this function.
 */
export async function extractTabPageSnapshots(
  api: PageContextChromeApi,
  tabIds: number[],
): Promise<TabPagesExtractionResult> {
  if (
    !Array.isArray(tabIds) ||
    tabIds.length < 1 ||
    tabIds.length > MAX_SELECTED_TABS ||
    !tabIds.every(
      (id) =>
        typeof id === "number" &&
        Number.isInteger(id) &&
        id >= 0 &&
        id <= 2147483647,
    ) ||
    new Set(tabIds).size !== tabIds.length
  ) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      error: `Select between 1 and ${MAX_SELECTED_TABS} unique tabs.`,
    };
  }
  if (!(await siteAccessGranted(api))) {
    return siteAccessError();
  }

  let tabs: ActiveTabMetadata[];
  try {
    tabs = await api.tabs.query({});
  } catch {
    return {
      ok: false,
      code: "EXTRACTION_FAILED",
      error: "WTJSE could not inspect the open tabs.",
    };
  }

  const byId = new Map<number, ActiveTabMetadata>();
  for (const tab of tabs) {
    if (typeof tab.id === "number") byId.set(tab.id, tab);
  }

  const records: BrowserContextRecord[] = [];
  for (const tabId of tabIds) {
    const tab = byId.get(tabId);
    const supported = supportedTabUrl(
      tab,
      "One of the selected tabs is no longer open.",
    );
    if (!supported.ok) return supported;
    const extracted = await extractSupportedTabSnapshot(
      api,
      supported.tab,
      supported.url,
    );
    if (!extracted.ok) return extracted;
    records.push(extracted.record);
  }
  return { ok: true, records };
}
