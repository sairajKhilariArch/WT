import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

function read(relative: string): string {
  return readFileSync(join(dist, relative), "utf8");
}

function walk(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

test("build output contains the complete loadable extension", () => {
  const required = [
    "manifest.json",
    "background/service-worker.js",
    "popup/popup.html",
    "popup/popup.js",
    "popup/popup.css",
    "sidepanel/sidepanel.html",
    "sidepanel/sidepanel.js",
    "sidepanel/sidepanel.css",
    "shared/theme.css",
    "shared/components.css",
    "content/content-script.js",
    "assets/icons/icon16.png",
    "assets/icons/icon32.png",
    "assets/icons/icon48.png",
    "assets/icons/icon128.png",
  ];
  for (const relative of required) {
    const path = join(dist, relative);
    assert.ok(existsSync(path), `missing dist/${relative}`);
    assert.ok(statSync(path).size > 0, `empty dist/${relative}`);
  }
});

test("manifest points to built files and no built script is empty", () => {
  const manifest = JSON.parse(read("manifest.json"));
  for (const path of [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.side_panel.default_path,
  ]) {
    assert.ok(existsSync(join(dist, path)), `manifest target missing: ${path}`);
  }
  for (const script of [
    "background/service-worker.js",
    "popup/popup.js",
    "sidepanel/sidepanel.js",
    "content/content-script.js",
  ]) {
    const source = read(script);
    assert.ok(source.length > 50, `${script} is unexpectedly small`);
    assert.doesNotMatch(source, /\brequire\s*\(/, `${script} uses CommonJS require`);
  }
  assert.match(read("background/service-worker.js"), /service worker/i);
});

test("icons are valid PNG files at the declared sizes", () => {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const bytes = readFileSync(join(dist, "assets/icons", `icon${size}.png`));
    assert.ok(bytes.subarray(0, 8).equals(signature), `icon${size} is not a PNG`);
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
});

test("source and built output avoid unsafe HTML and keep network calls in the background bridge client", () => {
  const unsafe = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bWebSocket\b/,
    /window\.localStorage|localStorage\.(getItem|setItem|removeItem|clear)/,
    /\bindexedDB\./,
  ];
  const sourceFiles = [
    ...walk(join(root, "src")),
    ...walk(dist).filter((file) => /\.(js|html|css)$/.test(file)),
  ];
  for (const file of sourceFiles) {
    const content = readFileSync(file, "utf8");
    for (const pattern of unsafe) {
      assert.doesNotMatch(content, pattern, `${file} matched ${pattern}`);
    }
  }
  const normalize = (file: string) => file.split(String.fromCharCode(92)).join("/");
  const noFetch = [
    ...walk(join(root, "src")).filter(
      (file) => file.endsWith(".ts") && !normalize(file).includes("/src/background/"),
    ),
    ...walk(dist).filter(
      (file) => /\.(js|html)$/.test(file) && !normalize(file).includes("/background/"),
    ),
  ];
  for (const file of noFetch) {
    assert.doesNotMatch(
      readFileSync(file, "utf8"),
      /\bfetch\s*\(|globalThis\.fetch/,
      `${file} must not call fetch`,
    );
  }
  const backgroundSource = walk(join(root, "src/background"))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  assert.match(backgroundSource, /globalThis\.fetch/);
  const sourceText = walk(join(root, "src"))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  for (const forbidden of ["8766", "31415", "saarthi-host", "api.openai.com", "api.anthropic.com"]) {
    assert.ok(!sourceText.includes(forbidden), `src mentions ${forbidden}`);
  }
  const allowedPrefixes = ["http://127.0.0.1", "http://localhost", "http://*/*", "https://*/*"];
  const urls = sourceText.match(/https?:\/\/[^\s"'`)]+/g) ?? [];
  for (const url of urls) {
    assert.ok(
      allowedPrefixes.some((prefix) => url.startsWith(prefix)),
      `unexpected endpoint URL in source: ${url}`,
    );
  }
});

test("extension pages have no inline scripts, inline handlers or inline styles", () => {
  for (const page of ["popup/popup.html", "sidepanel/sidepanel.html"]) {
    const html = read(page);
    assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc=)/i, `${page} has an inline script`);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${page} has an inline event handler`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${page} has an inline style`);
    assert.match(html, /<script type="module" src="[^"]+\.js"><\/script>/);
    assert.match(html, /<link rel="stylesheet" href="\.\.\/shared\/theme\.css">/);
    assert.match(html, /<link rel="stylesheet" href="\.\.\/shared\/components\.css">/);
    assert.match(html, /<meta charset="utf-8">/);
    assert.match(html, /<html lang="en">/);
  }
});

test("popup and side panel contain the required foundation structure", () => {
  const popup = read("popup/popup.html");
  for (const needle of [
    "WTJSE",
    "Browser intelligence layer",
    "id=\"extension-status-label\"",
    "id=\"jarvis-status-label\"",
    "id=\"monitoring-status-label\"",
    "id=\"current-page-status-label\"",
    "id=\"open-sidepanel-button\"",
    "id=\"open-settings-button\"",
    "id=\"popup-error\"",
    "id=\"quick-ask-button\"",
    "id=\"quick-read-page-button\"",
    "id=\"quick-research-button\"",
    "id=\"quick-saarthi-button\"",
    "Phase 5",
  ]) {
    assert.ok(popup.includes(needle), `popup missing ${needle}`);
  }

  const panel = read("sidepanel/sidepanel.html");
  const expectedPages = [
    "home",
    "ask-jarvis",
    "current-page",
    "open-tabs",
    "research",
    "send-to-saarthi",
    "history",
    "settings",
  ];
  const pageMatches = [...panel.matchAll(/<section class="page" id="page-([a-z-]+)" data-page="([a-z-]+)"/g)];
  assert.deepEqual(
    pageMatches.map((match) => match[1]),
    expectedPages,
  );
  const navMatches = [...panel.matchAll(/<button type="button" class="nav-item" id="nav-([a-z-]+)" data-page="([a-z-]+)"/g)];
  assert.deepEqual(
    navMatches.map((match) => match[1]),
    expectedPages,
  );
  for (const needle of [
    "WTJSE",
    "id=\"main-content\"",
    "id=\"refresh-status-button\"",
    "id=\"sidepanel-error\"",
    "id=\"site-access-status\"",
    "id=\"grant-site-access-button\"",
    "id=\"revoke-site-access-button\"",
    "id=\"footer-jarvis-state\"",
    "id=\"footer-monitoring-state\"",
    "id=\"footer-extension-state\"",
    "id=\"chat-form\"",
    "id=\"chat-input\"",
    "id=\"chat-send-button\"",
    "id=\"chat-messages\"",
    "id=\"ask-jarvis-status-row\"",
    "id=\"read-current-page-button\"",
    "id=\"page-preview-card\"",
    "id=\"attach-page-context-button\"",
    "id=\"refresh-open-tabs-button\"",
    "id=\"open-tabs-list\"",
    "id=\"research-selected-tabs-button\"",
    "id=\"load-research-tabs-button\"",
    "id=\"research-tab-list\"",
    "id=\"read-selected-tabs-button\"",
    "id=\"research-sources-card\"",
    "id=\"research-topic\"",
    "id=\"start-research-button\"",
    "id=\"research-result-card\"",
    "id=\"saarthi-jarvis-status-row\"",
    "id=\"saarthi-handoff-task\"",
    "id=\"send-saarthi-handoff-button\"",
    "id=\"saarthi-handoff-result-card\"",
    "id=\"saarthi-handoff-result-text\"",
    "id=\"saarthi-handoff-result-note\"",
    "id=\"jarvis-base-url\"",
    "id=\"jarvis-token\"",
    "id=\"jarvis-local-access-status\"",
    "id=\"history-enabled-checkbox\"",
    "id=\"history-list\"",
    "WTJSE never executes software development tasks",
    "Incognito",
  ]) {
    assert.ok(panel.includes(needle), `side panel missing ${needle}`);
  }
});

test("shared styling provides a dark responsive foundation for both interfaces", () => {
  const theme = read("shared/theme.css");
  const components = read("shared/components.css");
  const popupCss = read("popup/popup.css");
  const panelCss = read("sidepanel/sidepanel.css");
  assert.match(theme, /color-scheme:\s*dark/);
  assert.match(theme, /--wt-bg:/);
  assert.match(theme, /--wt-accent:/);
  assert.match(components, /\.status-row\[data-state="connected"\]/);
  assert.match(components, /\.chat-message/);
  assert.match(components, /\.page-preview-text/);
  assert.match(components, /\.history-item/);
  assert.match(panelCss, /\.tab-item/);
  assert.match(panelCss, /\.research-source-item/);
  assert.match(panelCss, /\.saarthi-handoff-result-text/);
  assert.match(theme, /:focus-visible/);
  assert.match(components, /\.btn-primary/);
  assert.match(popupCss, /width:\s*380px/);
  assert.match(panelCss, /@media \(max-width: 640px\)/);
  assert.match(panelCss, /grid-template-columns:[^;]*minmax\(0, 1fr\)/);
  assert.match(popupCss, /prefers-reduced-motion/);
  assert.match(panelCss, /prefers-reduced-motion/);
});
