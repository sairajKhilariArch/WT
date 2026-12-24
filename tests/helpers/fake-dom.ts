/**
 * Minimal DOM stand-in for controller tests. It records text, attributes and
 * child elements, and dispatches events without a browser or layout engine.
 */
export class FakeElement {
  id: string;
  tagName: string;
  className = "";
  textContent = "";
  hidden = false;
  disabled = false;
  value = "";
  checked = false;
  readOnly = false;
  type = "";
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  private attributes = new Map<string, string>();
  private listeners = new Map<string, Array<(event?: any) => void>>();

  constructor(id = "", tagName = "DIV") {
    this.id = id;
    this.tagName = tagName;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: (event?: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }

  replaceChildren(...children: FakeElement[]): void {
    this.children = [...children];
    this.textContent = "";
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ preventDefault() {}, type, ...event });
    }
  }

  click(): void {
    this.dispatch("click");
  }
}

export class FakeDocument {
  title = "";
  private elements = new Map<string, FakeElement>();
  private queryResults = new Map<string, FakeElement[]>();

  getElementById(id: string): FakeElement | null {
    const existing = this.elements.get(id);
    if (existing) return existing;
    const created = new FakeElement(id);
    this.elements.set(id, created);
    return created;
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.queryResults.get(selector) ?? [];
  }

  setQueryResults(selector: string, elements: FakeElement[]): void {
    this.queryResults.set(selector, elements);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement("", tag.toUpperCase());
  }

  element(id: string): FakeElement {
    return this.getElementById(id) as FakeElement;
  }
}

export function element(id: string, initial: Partial<FakeElement> = {}): FakeElement {
  const node = new FakeElement(id);
  Object.assign(node, initial);
  return node;
}
