import {
  PAGE_TEXT_MAX_CHARS,
  PAGE_TITLE_MAX_CHARS,
  SELECTION_MAX_CHARS,
} from "../context/limits";
import type { BrowserContextRecord, BrowserTabMetadata } from "../shared/types";

export {
  PAGE_TEXT_MAX_CHARS,
  PAGE_TITLE_MAX_CHARS,
  SELECTION_MAX_CHARS,
} from "../context/limits";

/**
 * Raw input shape for page context records. Sensitive fields exist only on
 * this input side so the privacy filter can explicitly drop them; they never
 * appear in BrowserContextRecord or in extension settings.
 */
export interface RawBrowserContextRecord {
  schemaVersion: 1;
  recordId: string;
  capturedAt: string;
  tab: BrowserTabMetadata;
  pageTitle: string;
  url: string;
  selectionText?: string | null;
  pageText?: string | null;
  formValues?: Record<string, string>;
  credentials?: unknown;
  cookies?: unknown;
  localStorage?: unknown;
  tokens?: unknown;
}

export interface PrivacyFilterOptions {
  /** Selection text is dropped by default and only kept after explicit opt-in. */
  allowSelection?: boolean;
  allowPageTitle?: boolean;
  /**
   * Page text is dropped by default. Only the explicit "Read current page"
   * action sets this true for one capture.
   */
  allowPageText?: boolean;
}

export interface PrivacyFilter {
  filter(
    input: RawBrowserContextRecord,
    options?: PrivacyFilterOptions,
  ): BrowserContextRecord;
}

const SENSITIVE_QUERY_KEY =
  /(token|key|secret|password|passwd|auth|session|code|state|sig|signature|credential|cookie)/i;

const ALWAYS_OMITTED = [
  "formValues",
  "credentials",
  "cookies",
  "localStorage",
  "tokens",
] as const;

export function isSensitiveQueryKey(key: string): boolean {
  return SENSITIVE_QUERY_KEY.test(key);
}

/** Removes URL credentials, sensitive query parameters and fragments. */
export function sanitizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }
    parsed.username = "";
    parsed.password = "";
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (isSensitiveQueryKey(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

export function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

/** Keeps paragraph and line breaks for readable page excerpts and replies. */
export function sanitizeMultilineText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength).trimEnd() : cleaned;
}

export function sanitizePageText(value: unknown, maxLength = PAGE_TEXT_MAX_CHARS): string {
  return sanitizeMultilineText(value, maxLength);
}

export function sanitizeReplyText(value: unknown, maxLength: number): string {
  return sanitizeMultilineText(value, maxLength);
}

/**
 * Privacy-first filter for page context. Form values, credentials, cookies,
 * local storage and tokens are never kept. Page text and selection text are
 * kept only when the capture flow explicitly opts in, and both are bounded.
 */
export const defaultPrivacyFilter: PrivacyFilter = {
  filter(input, options = {}) {
    const allowedSelection = options.allowSelection === true;
    const allowedPageText = options.allowPageText === true;
    const includeTitle = options.allowPageTitle !== false;
    const pageUrl = sanitizeUrl(input.url);
    const tabUrl = sanitizeUrl(input.tab.url);
    const title = includeTitle
      ? sanitizeText(input.pageTitle || input.tab.title, PAGE_TITLE_MAX_CHARS)
      : "";
    const selectionText = allowedSelection
      ? sanitizeText(input.selectionText, SELECTION_MAX_CHARS) || null
      : null;

    const omitted: string[] = [...ALWAYS_OMITTED];
    if (!allowedSelection) {
      omitted.push("selectionText");
    }
    if (!allowedPageText) {
      omitted.push("pageText");
    }
    if (!includeTitle) {
      omitted.push("pageTitle");
    }

    const record: BrowserContextRecord = {
      schemaVersion: 1,
      recordId: sanitizeText(input.recordId, 128),
      capturedAt: sanitizeText(input.capturedAt, 64),
      tab: {
        tabId: input.tab.tabId,
        windowId: input.tab.windowId,
        title,
        url: tabUrl,
        favIconUrl: input.tab.favIconUrl ? sanitizeUrl(input.tab.favIconUrl) : null,
        active: Boolean(input.tab.active),
        pinned: Boolean(input.tab.pinned),
        incognito: Boolean(input.tab.incognito),
      },
      pageTitle: title,
      url: pageUrl,
      selectionText,
      privacy: {
        filtered: true,
        omittedFields: [...new Set(omitted)],
      },
    };
    if (allowedPageText) {
      record.pageText = sanitizePageText(input.pageText ?? "", PAGE_TEXT_MAX_CHARS) || null;
    }
    return record;
  },
};
