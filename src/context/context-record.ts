import type { BrowserContextRecord } from "../shared/types";
import { PAGE_TEXT_MAX_CHARS, SELECTION_MAX_CHARS } from "./limits";

const FORBIDDEN_KEYS = new Set([
  "formValues",
  "credentials",
  "cookies",
  "localStorage",
  "tokens",
  "password",
  "passwords",
]);

/**
 * Structural guard for future browser context records. It rejects any record
 * that carries sensitive raw fields or that did not pass through a privacy
 * filter. Phase 1 does not create any context records from webpages.
 */
export function isBrowserContextRecord(
  value: unknown,
): value is BrowserContextRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_KEYS.has(key)) return false;
  }
  if (record.schemaVersion !== 1) return false;
  if (typeof record.recordId !== "string" || !record.recordId) return false;
  if (typeof record.capturedAt !== "string" || !record.capturedAt) return false;
  if (typeof record.url !== "string") return false;
  if (typeof record.pageTitle !== "string") return false;
  if (
    record.selectionText !== null &&
    (typeof record.selectionText !== "string" ||
      record.selectionText.length > SELECTION_MAX_CHARS)
  ) {
    return false;
  }
  if (
    record.pageText !== undefined &&
    record.pageText !== null &&
    (typeof record.pageText !== "string" || record.pageText.length > PAGE_TEXT_MAX_CHARS)
  ) {
    return false;
  }
  const tab = record.tab;
  if (typeof tab !== "object" || tab === null || Array.isArray(tab)) return false;
  const tabRecord = tab as Record<string, unknown>;
  if (
    typeof tabRecord.tabId !== "number" ||
    typeof tabRecord.windowId !== "number" ||
    typeof tabRecord.url !== "string" ||
    typeof tabRecord.title !== "string"
  ) {
    return false;
  }
  const privacy = record.privacy;
  if (typeof privacy !== "object" || privacy === null || Array.isArray(privacy)) {
    return false;
  }
  const privacyRecord = privacy as Record<string, unknown>;
  if (
    privacyRecord.filtered !== true ||
    !Array.isArray(privacyRecord.omittedFields) ||
    !privacyRecord.omittedFields.every((item) => typeof item === "string")
  ) {
    return false;
  }
  const omitted = privacyRecord.omittedFields as string[];
  if (typeof record.pageText === "string" && omitted.includes("pageText")) {
    return false;
  }
  if (typeof record.selectionText === "string" && omitted.includes("selectionText")) {
    return false;
  }
  return true;
}
