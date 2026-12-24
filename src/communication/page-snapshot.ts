import {
  PAGE_TEXT_MAX_CHARS,
  PAGE_TITLE_MAX_CHARS,
  SELECTION_MAX_CHARS,
  sanitizeText,
} from "../security/privacy-filter";
import { isValidRequestId } from "./messages";

/**
 * Internal contract between the background worker and the on-demand content
 * script. The content script reads only bounded, form-free page text and the
 * user's current selection. It never reads input values, cookies or storage.
 */
export const PAGE_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export interface PageSnapshot {
  schemaVersion: typeof PAGE_SNAPSHOT_SCHEMA_VERSION;
  title: string;
  url: string;
  selectionText: string | null;
  pageText: string;
}

export interface ExtractPageMessage {
  source: "wtjse-background";
  protocolVersion: 1;
  type: "WTJSE_EXTRACT_PAGE";
  requestId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isExtractPageMessage(value: unknown): value is ExtractPageMessage {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  const allowed = ["source", "protocolVersion", "type", "requestId"];
  return (
    keys.length === allowed.length &&
    keys.every((key) => allowed.includes(key)) &&
    value.source === "wtjse-background" &&
    value.protocolVersion === 1 &&
    value.type === "WTJSE_EXTRACT_PAGE" &&
    isValidRequestId(value.requestId)
  );
}

export function validatePageSnapshot(
  value: unknown,
): { ok: true; snapshot: PageSnapshot } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: "Page snapshot must be an object." };
  }
  const keys = Object.keys(value);
  const allowed = ["schemaVersion", "title", "url", "selectionText", "pageText"];
  if (
    keys.length !== allowed.length ||
    !keys.every((key) => allowed.includes(key))
  ) {
    return { ok: false, error: "Page snapshot has unexpected fields." };
  }
  if (value.schemaVersion !== PAGE_SNAPSHOT_SCHEMA_VERSION) {
    return { ok: false, error: "Unsupported page snapshot schema." };
  }
  if (typeof value.title !== "string" || value.title.length > PAGE_TITLE_MAX_CHARS + 1) {
    return { ok: false, error: "Invalid page title." };
  }
  if (typeof value.url !== "string" || value.url.length > 4096) {
    return { ok: false, error: "Invalid page URL." };
  }
  if (
    value.selectionText !== null &&
    (typeof value.selectionText !== "string" ||
      value.selectionText.length > SELECTION_MAX_CHARS + 16)
  ) {
    return { ok: false, error: "Invalid page selection." };
  }
  if (
    typeof value.pageText !== "string" ||
    value.pageText.length > PAGE_TEXT_MAX_CHARS + 16
  ) {
    return { ok: false, error: "Invalid page text." };
  }
  try {
    const parsed = new URL(value.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "Page URL must use HTTP or HTTPS." };
    }
  } catch {
    return { ok: false, error: "Invalid page URL." };
  }
  return {
    ok: true,
    snapshot: {
      schemaVersion: PAGE_SNAPSHOT_SCHEMA_VERSION,
      title: sanitizeText(value.title, PAGE_TITLE_MAX_CHARS),
      url: value.url,
      selectionText:
        typeof value.selectionText === "string"
          ? sanitizeText(value.selectionText, SELECTION_MAX_CHARS) || null
          : null,
      pageText: value.pageText.replace(/\r\n?/g, "\n").trim().slice(0, PAGE_TEXT_MAX_CHARS),
    },
  };
}
