import { validateSaarthiHandoffTask } from "../communication/jarvis-contract";
import {
  byId,
  onButtonClick,
  safeErrorMessage,
  setText,
} from "../shared/dom";
import { sendJarvisSaarthiHandoff } from "../shared/extension-client";
import type { SidePanelChromeApi } from "./sidepanel-api";

export interface SendToSaarthiCallbacks {
  onConversationSaved?(): void;
}

export interface SendToSaarthiController {
  setHistoryEnabled(enabled: boolean): void;
}

function newHandoffId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `handoff-${globalThis.crypto.randomUUID()}`;
  }
  return `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function setBanner(
  doc: Document,
  id: string,
  text: string,
  tone: "info" | "error" = "info",
): void {
  const element = byId(doc, id);
  if (!element) return;
  element.textContent = text;
  element.hidden = text.length === 0;
  element.dataset.tone = tone;
}

export function createSendToSaarthiController(
  doc: Document,
  api: SidePanelChromeApi,
  callbacks: SendToSaarthiCallbacks = {},
): SendToSaarthiController {
  let sending = false;
  let historyEnabled = false;

  function updateControls(): void {
    const button = byId<HTMLButtonElement>(doc, "send-saarthi-handoff-button");
    if (button) {
      button.disabled = sending;
      button.textContent = sending
        ? "Sending handoff…"
        : "Send handoff to JARVIS";
    }
    const taskInput = byId<HTMLTextAreaElement>(doc, "saarthi-handoff-task");
    if (taskInput) taskInput.readOnly = sending;
  }

  function renderResult(reply: string, note: string): void {
    const card = byId(doc, "saarthi-handoff-result-card");
    if (card) card.hidden = false;
    setText(doc, "saarthi-handoff-result-text", reply);
    setText(doc, "saarthi-handoff-result-note", note);
  }

  async function sendHandoff(): Promise<void> {
    if (sending) return;
    const taskInput = byId<HTMLTextAreaElement>(doc, "saarthi-handoff-task");
    const validated = validateSaarthiHandoffTask(taskInput?.value ?? "");
    if (!validated.ok) {
      setBanner(doc, "saarthi-handoff-error", validated.error, "error");
      setBanner(doc, "saarthi-handoff-status", "", "info");
      return;
    }
    sending = true;
    updateControls();
    setBanner(doc, "saarthi-handoff-error", "", "error");
    setBanner(
      doc,
      "saarthi-handoff-status",
      "Sending handoff to local JARVIS…",
      "info",
    );
    try {
      const result = await sendJarvisSaarthiHandoff(api.runtime, {
        handoffId: newHandoffId(),
        task: validated.task,
      });
      const acceptanceNote = result.accepted
        ? "JARVIS prepared the handoff. Review and confirm it in JARVIS. WTJSE did not submit a Saarthi task."
        : "JARVIS did not prepare the handoff. Read the reply for the next step. WTJSE did not submit a Saarthi task.";
      const historyNote = result.historySaved
        ? "Saved to local history."
        : historyEnabled
          ? "Reply received, but it could not be saved to local history."
          : "Local history is off. This handoff and reply were not saved.";
      renderResult(result.reply, `${acceptanceNote} ${historyNote}`);
      if (taskInput) taskInput.value = "";
      if (result.historySaved) {
        setBanner(
          doc,
          "saarthi-handoff-status",
          "Handoff reply received and saved to local history.",
          "info",
        );
        callbacks.onConversationSaved?.();
      } else if (historyEnabled) {
        setBanner(
          doc,
          "saarthi-handoff-status",
          "Handoff reply received, but it could not be saved to local history.",
          "info",
        );
      } else {
        setBanner(
          doc,
          "saarthi-handoff-status",
          "Handoff reply received. Local history is off, so it was not saved.",
          "info",
        );
      }
    } catch (error) {
      setBanner(doc, "saarthi-handoff-status", "", "info");
      setBanner(doc, "saarthi-handoff-error", safeErrorMessage(error), "error");
    } finally {
      sending = false;
      updateControls();
    }
  }

  onButtonClick(doc, "send-saarthi-handoff-button", () => {
    void sendHandoff();
  });

  const initialResultCard = byId(doc, "saarthi-handoff-result-card");
  if (initialResultCard) initialResultCard.hidden = true;
  setText(doc, "saarthi-handoff-result-text", "");
  setText(doc, "saarthi-handoff-result-note", "");
  updateControls();

  return {
    setHistoryEnabled(enabled: boolean) {
      historyEnabled = enabled;
    },
  };
}
