/**
 * Small DOM helpers for extension pages. All text updates use textContent so
 * page markup is never rendered as HTML.
 */

export function byId<T extends HTMLElement = HTMLElement>(
  doc: Document,
  id: string,
): T | null {
  return doc.getElementById(id) as T | null;
}

export function setText(doc: Document, id: string, text: string): void {
  const element = byId(doc, id);
  if (element) {
    element.textContent = text;
  }
}

export function setStatusState(
  element: HTMLElement | null,
  state: string,
): void {
  if (element) {
    element.dataset.state = state;
  }
}

export function setHidden(doc: Document, id: string, hidden: boolean): void {
  const element = byId(doc, id);
  if (element) {
    element.hidden = hidden;
  }
}

export function onButtonClick(
  doc: Document,
  id: string,
  handler: () => void,
): void {
  const element = byId<HTMLButtonElement>(doc, id);
  if (element) {
    element.addEventListener("click", () => {
      handler();
    });
  }
}

export function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unexpected error";
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}…` : cleaned || "Unexpected error";
}
