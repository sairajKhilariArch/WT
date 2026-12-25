import type { ExtensionErrorCode } from "../communication/messages";
import { PAGE_TITLE_MAX_CHARS } from "../context/limits";
import { sanitizeText, sanitizeUrl } from "../security/privacy-filter";
import type { OpenTabSummary } from "../shared/types";
import type { ActiveTabMetadata, PageContextChromeApi } from "./page-context";

export const MAX_OPEN_TABS = 50;

export interface OpenTabsChromeApi {
  tabs: Pick<PageContextChromeApi["tabs"], "query">;
}

export type ListOpenTabsResult =
  | { ok: true; tabs: OpenTabSummary[] }
  | { ok: false; code: ExtensionErrorCode; error: string };

function isTabId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 2147483647
  );
}

/**
 * Explicit user-triggered tab overview. Returns only filtered HTTP/HTTPS tab
 * metadata, never page contents. Incognito and browser-internal tabs are
 * omitted. Nothing is stored or sent anywhere by this function.
 */
export async function listOpenTabs(
  api: OpenTabsChromeApi,
): Promise<ListOpenTabsResult> {
  let tabs: ActiveTabMetadata[];
  try {
    tabs = await api.tabs.query({});
  } catch {
    return {
      ok: false,
      code: "TAB_LIST_FAILED",
      error: "WTJSE could not read the open tabs.",
    };
  }
  const summaries: OpenTabSummary[] = [];
  for (const tab of tabs) {
    if (summaries.length >= MAX_OPEN_TABS) break;
    if (tab.incognito) continue;
    if (!isTabId(tab.id)) continue;
    const url = sanitizeUrl(typeof tab.url === "string" ? tab.url : "");
    if (!url) continue;
    const title = sanitizeText(
      typeof tab.title === "string" ? tab.title : "",
      PAGE_TITLE_MAX_CHARS,
    );
    summaries.push({
      tabId: tab.id,
      windowId:
        typeof tab.windowId === "number" &&
        Number.isInteger(tab.windowId) &&
        tab.windowId >= -1 &&
        tab.windowId <= 2147483647
          ? tab.windowId
          : -1,
      title: title || "Untitled page",
      url,
      active: tab.active === true,
      pinned: tab.pinned === true,
    });
  }
  return { ok: true, tabs: summaries };
}
