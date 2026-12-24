import {
  isExtractPageMessage,
  PAGE_SNAPSHOT_SCHEMA_VERSION,
  type PageSnapshot,
} from "../communication/page-snapshot";
import {
  PAGE_TEXT_MAX_CHARS,
  PAGE_TITLE_MAX_CHARS,
  SELECTION_MAX_CHARS,
  sanitizePageText,
  sanitizeText,
} from "../security/privacy-filter";

/**
 * On-demand content script.
 *
 * Injected only after the user clicks "Read current page" and grants optional
 * website access. It has no outbound network calls and no extension secrets.
 * It removes forms, inputs, textareas, selects, buttons and editable regions
 * from a clone before reading bounded text, so form values and credentials are
 * never read. It responds only to the background worker's exact message.
 */
const REMOVED_SELECTOR = [
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "frame",
  "canvas",
  "svg",
  "form",
  "input",
  "textarea",
  "select",
  "option",
  "button",
  "[contenteditable='true']",
  "[contenteditable='']",
  "[role='textbox']",
].join(", ");

export function extractPageSnapshot(
  doc: Document = document,
  win: Window = window,
): PageSnapshot {
  const title = sanitizeText(doc.title, PAGE_TITLE_MAX_CHARS);
  let pageText = "";
  try {
    const root = doc.querySelector("main, article") ?? doc.body;
    if (root) {
      const clone = root.cloneNode(true) as HTMLElement;
      for (const element of Array.from(clone.querySelectorAll(REMOVED_SELECTOR))) {
        element.remove();
      }
      const rawText = clone.innerText?.trim()
        ? clone.innerText
        : (clone.textContent ?? "");
      pageText = sanitizePageText(rawText, PAGE_TEXT_MAX_CHARS);
    }
  } catch {
    pageText = "";
  }
  let selectionText: string | null = null;
  try {
    const selection = win.getSelection();
    const rawSelection = selection ? selection.toString() : "";
    selectionText = sanitizeText(rawSelection, SELECTION_MAX_CHARS) || null;
  } catch {
    selectionText = null;
  }
  return {
    schemaVersion: PAGE_SNAPSHOT_SCHEMA_VERSION,
    title,
    url: win.location.href,
    selectionText,
    pageText,
  };
}

interface ContentWindow extends Window {
  __wtjseContentReady?: boolean;
}

const contentWindow =
  typeof window !== "undefined" ? (window as unknown as ContentWindow) : null;
if (
  contentWindow &&
  typeof document !== "undefined" &&
  typeof chrome !== "undefined" &&
  chrome.runtime?.onMessage &&
  typeof chrome.runtime.id === "string" &&
  !contentWindow.__wtjseContentReady
) {
  contentWindow.__wtjseContentReady = true;
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !isExtractPageMessage(message)) {
      return false;
    }
    try {
      sendResponse(extractPageSnapshot());
    } catch {
      sendResponse(null);
    }
    return false;
  });
}
