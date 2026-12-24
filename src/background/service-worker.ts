import {
  createBackgroundController,
  type BackgroundRuntimeChromeLike,
} from "./background-controller";
import { safeErrorMessage } from "../shared/dom";

/**
 * Manifest V3 service worker entry.
 *
 * Lifecycle state lives in chrome.storage.local. Conversation history is
 * opt-in local storage. The JARVIS bridge token lives only in
 * chrome.storage.session and is used only here, never in extension pages or
 * webpage scripts. No permanent in-memory state is required across worker
 * suspensions.
 */
const controller = createBackgroundController(
  chrome as unknown as BackgroundRuntimeChromeLike,
  console,
);

void controller.initialize().catch((error: unknown) => {
  console.error(
    `[WTJSE] service worker initialization failed: ${safeErrorMessage(error)}`,
  );
});

self.addEventListener("error", (event) => {
  void controller.recordError(event.message || "Uncaught service worker error");
});

self.addEventListener("unhandledrejection", (event) => {
  void controller.recordError(event.reason ?? "Unhandled service worker rejection");
});
