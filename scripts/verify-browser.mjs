// Optional live verification of the built extension in a Chromium browser.
// Uses Chrome DevTools Protocol (Extensions.loadUnpacked) because branded
// Google Chrome 137+ ignores --load-extension. It launches a temporary
// headless profile, so it does not touch the user's normal browser profile.
//
// Two passes run:
//   1. The real dist/ artifact: Phase 4 UI, ungranted optional permissions and
//      no-token defaults.
//   2. The same built runtime with a temporary test-only manifest that
//      pre-grants the optional HTTP/HTTPS plus loopback host permissions,
//      because headless browsers cannot accept optional permission dialogs.
//      This exercises the live mock JARVIS bridge, explicit page extraction,
//      chat, open tabs, selected cross-tab research, the JARVIS-orchestrated
//      Saarthi handoff, opt-in local history and token clearing end to end.
//
// Usage: bun scripts/verify-browser.mjs
// Optional: WTJSE_BROWSER_PATH=C:\path\to\msedge.exe bun scripts/verify-browser.mjs
// Real JARVIS bridge mode:
//   WTJSE_REAL_JARVIS_URL=http://127.0.0.1:8765 \
//   WTJSE_REAL_JARVIS_TOKEN=<token> \
//   bun scripts/verify-browser.mjs
// In real mode the browser talks to the running JARVIS bridge instead of the
// mock bridge; request-summary assertions that need the mock recorder are skipped.
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMockJarvisBridge } from "./mock-jarvis-bridge.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, "dist").replace(/\\/g, "/");
const VERIFY_TOKEN = "wtjse-verify-token-123";
const REAL_JARVIS_URL = (process.env.WTJSE_REAL_JARVIS_URL ?? "").trim();
const REAL_JARVIS_TOKEN = process.env.WTJSE_REAL_JARVIS_TOKEN ?? "";
const REAL_JARVIS_MODE = Boolean(REAL_JARVIS_URL || REAL_JARVIS_TOKEN);

function normalizeRealBridgeUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("WTJSE_REAL_JARVIS_URL is not a valid URL.");
  }
  if (
    parsed.protocol !== "http:" ||
    (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") ||
    !parsed.port ||
    (parsed.pathname !== "/" && parsed.pathname !== "") ||
    parsed.search ||
    parsed.hash ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(
      "WTJSE_REAL_JARVIS_URL must be a plain http://127.0.0.1:<port> or http://localhost:<port> origin.",
    );
  }
  return parsed.origin;
}

function createRealBridgeDescriptor() {
  if (!REAL_JARVIS_URL || !REAL_JARVIS_TOKEN) {
    throw new Error(
      "Set both WTJSE_REAL_JARVIS_URL and WTJSE_REAL_JARVIS_TOKEN for real JARVIS browser verification.",
    );
  }
  if (!/^[\x21-\x7e]{1,4096}$/.test(REAL_JARVIS_TOKEN)) {
    throw new Error("WTJSE_REAL_JARVIS_TOKEN is invalid.");
  }
  return {
    url: normalizeRealBridgeUrl(REAL_JARVIS_URL),
    token: REAL_JARVIS_TOKEN,
    real: true,
    requests: [],
    close: async () => {},
  };
}

function findEdgeCoreWindows() {
  const bases = [
    "C:/Program Files (x86)/Microsoft/EdgeCore",
    "C:/Program Files/Microsoft/EdgeCore",
  ];
  for (const base of bases) {
    try {
      const versions = readdirSync(base, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
        .reverse();
      for (const version of versions) {
        const executable = `${base}/${version}/msedge.exe`;
        if (existsSync(executable)) return executable;
      }
    } catch {}
  }
  return null;
}

function findBrowser() {
  if (process.env.WTJSE_BROWSER_PATH) {
    if (!existsSync(process.env.WTJSE_BROWSER_PATH)) {
      throw new Error(`WTJSE_BROWSER_PATH does not exist: ${process.env.WTJSE_BROWSER_PATH}`);
    }
    return process.env.WTJSE_BROWSER_PATH;
  }
  const candidates =
    process.platform === "win32"
      ? [
          "C:/Program Files/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
          "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
          "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
          findEdgeCoreWindows(),
        ].filter(Boolean)
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/microsoft-edge",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
          ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error("No Chromium browser found. Set WTJSE_BROWSER_PATH.");
  }
  return found;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function poll(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
}

class CdpConnection {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) {
          reject(new Error(`${message.error.code}: ${message.error.message}`));
        } else {
          resolve(message.result);
        }
      } else if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) {
          listener(message.params);
        }
      }
    };
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("CDP WebSocket connection failed"));
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
  }

  close() {
    this.ws.close();
  }
}

async function evaluate(page, expression) {
  const result = await page.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(`Page evaluation failed: ${result.exceptionDetails.text ?? "exception"}`);
  }
  return result.result?.value;
}

function assert(condition, message) {
  if (!condition) throw new Error(`Verification failed: ${message}`);
}

function preparePregrantedDist() {
  const temp = mkdtempSync(join(tmpdir(), "wtjse-verify-pregranted-"));
  cpSync(dist, temp, { recursive: true });
  const manifestPath = join(temp, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert(Array.isArray(manifest.optional_host_permissions), "real manifest has optional host permissions");
  manifest.host_permissions = [...manifest.optional_host_permissions];
  delete manifest.optional_host_permissions;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return temp;
}

async function withBrowser(extensionPath, label, fn) {
  const browserPath = findBrowser();
  const profile = mkdtempSync(join(tmpdir(), "wtjse-verify-"));
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--enable-unsafe-extension-debugging",
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    "--enable-logging=stderr",
  ];
  const child = spawn(browserPath, args, { stdio: ["ignore", "ignore", "pipe"] });
  let browser = null;
  const pages = [];
  try {
    const browserWsUrl = await new Promise((resolve, reject) => {
      let stderr = "";
      const timer = setTimeout(() => {
        reject(new Error(`Browser did not expose DevTools. Output:\n${stderr.slice(-1000)}`));
      }, 15000);
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
        const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited before DevTools was ready (code ${code})`));
      });
    });

    browser = new CdpConnection(browserWsUrl);
    await browser.open();
    const loaded = await browser.send("Extensions.loadUnpacked", { path: extensionPath });
    const extensionId = loaded.id;
    assert(typeof extensionId === "string" && extensionId.length > 10, "extension id returned");
    const port = new URL(browserWsUrl).port;

    async function connectPage(wsUrl) {
      const page = new CdpConnection(wsUrl);
      await page.open();
      pages.push(page);
      await page.send("Runtime.enable");
      await page.send("Page.enable");
      const exceptions = [];
      page.on("Runtime.exceptionThrown", (event) => {
        exceptions.push(event.exceptionDetails?.text ?? "exception");
      });
      return { page, exceptions };
    }

    async function listPageTargets() {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await response.json();
      return list.filter((item) => item.type === "page");
    }

    async function openExtensionPage(path) {
      const url = `chrome-extension://${extensionId}/${path}`;
      const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
      const target = await poll(async () => {
        const list = await listPageTargets();
        return list.find((item) => item.id === targetId);
      }, 8000, `${path} target`);
      const connection = await connectPage(target.webSocketDebuggerUrl);
      await connection.page.send("Page.navigate", { url });
      return connection;
    }

    async function attachExistingPage(path) {
      const url = `chrome-extension://${extensionId}/${path}`;
      const target = await poll(async () => {
        const list = await listPageTargets();
        return list.find((item) => item.url === url);
      }, 8000, `${path} opened target`);
      return connectPage(target.webSocketDebuggerUrl);
    }

    async function openFixturePage(url) {
      const { targetId } = await browser.send("Target.createTarget", { url });
      const target = await poll(async () => {
        const list = await listPageTargets();
        return list.find((item) => item.id === targetId && item.url.startsWith("http://127.0.0.1:"));
      }, 8000, "fixture page target");
      const connection = await connectPage(target.webSocketDebuggerUrl);
      await poll(
        async () => (await evaluate(connection.page, "document.readyState")) === "complete",
        8000,
        "fixture page load",
      );
      return { targetId, ...connection };
    }

    console.log(`[${label}] loaded extension ${extensionId} in ${browserPath}`);
    await fn({
      browser,
      extensionId,
      openExtensionPage,
      attachExistingPage,
      openFixturePage,
      connectPage,
      listPageTargets,
    });
  } finally {
    for (const page of pages) {
      try {
        page.close();
      } catch {}
    }
    if (browser) {
      try {
        await browser.send("Browser.close");
      } catch {}
      try {
        browser.close();
      } catch {}
    }
    await sleep(300);
    try {
      child.kill();
    } catch {}
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }
}

const popupStateScript = `(() => {
  const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
  return {
    ready: document.readyState,
    title: document.title,
    version: text("popup-version"),
    extension: text("extension-status-label"),
    extensionState: document.getElementById("extension-status-row")?.dataset.state ?? "",
    jarvis: text("jarvis-status-label"),
    jarvisState: document.getElementById("jarvis-status-row")?.dataset.state ?? "",
    jarvisDetail: text("jarvis-status-detail"),
    monitoring: text("monitoring-status-label"),
    pageLabel: text("current-page-status-label"),
    quickAskDisabled: document.getElementById("quick-ask-button")?.disabled ?? true,
    quickReadDisabled: document.getElementById("quick-read-page-button")?.disabled ?? true,
    quickResearchDisabled: document.getElementById("quick-research-button")?.disabled ?? false,
    quickSaarthiDisabled: document.getElementById("quick-saarthi-button")?.disabled ?? true,
    errorHidden: document.getElementById("popup-error")?.hidden ?? false,
    errorText: text("popup-error"),
    manifestVersion: chrome.runtime.getManifest().version,
    hasHostPermissions: Array.isArray(chrome.runtime.getManifest().host_permissions),
  };
})()`;

async function verifyFoundationPass() {
  await withBrowser(dist, "real dist", async ({ browser, extensionId, openExtensionPage, attachExistingPage }) => {
    const popupTarget = await openExtensionPage("popup/popup.html");
    const popup = popupTarget.page;
    const popupState = await poll(
      async () => {
        const state = await evaluate(popup, popupStateScript);
        return state.extension === "Ready" && state.jarvis !== "Not connected" ? state : null;
      },
      8000,
      "popup Phase 6 initialization",
    );
    assert(popupState.title === "WTJSE", "popup title is WTJSE");
          assert(popupState.version === "v0.6.0", "popup version is Phase 6");
      assert(popupState.manifestVersion === "0.6.0", "manifest version is 0.6.0");
    assert(popupState.hasHostPermissions === false, "real manifest has no required host permissions");
    assert(popupState.extension === "Ready", "popup shows lifecycle Ready");
    assert(popupState.extensionState === "connected", "popup lifecycle state is connected");
    assert(popupState.jarvis === "Not configured", "popup JARVIS bridge is not configured initially");
    assert(popupState.monitoring === "Off", "monitoring stays off");
    assert(popupState.pageLabel === "Not read", "current page starts not read");
    assert(popupState.quickAskDisabled === false, "Ask JARVIS quick action is enabled");
    assert(popupState.quickReadDisabled === false, "Read current page quick action is enabled");
    assert(popupState.quickResearchDisabled === false, "Research quick action is enabled");
    assert(popupState.quickSaarthiDisabled === false, "Send to Saarthi quick action is enabled");
    assert(popupState.errorHidden === true, `no popup error shown: ${popupState.errorText}`);
    assert(popupTarget.exceptions.length === 0, "no popup runtime exceptions");

    const stored = await evaluate(
      popup,
      `(async () => {
        const local = await chrome.storage.local.get(null);
        const session = await chrome.storage.session.get(null);
        return { local, session };
      })()`,
    );
    assert(stored.local["wtjse.settings.v1"]?.privacy?.collectPageText === false, "collectPageText default false");
    assert(stored.local["wtjse.settings.v1"]?.privacy?.storeConversationHistory === false, "history default false");
    assert(stored.local["wtjse.settings.v1"]?.jarvis?.baseUrl === null, "JARVIS baseUrl not invented");
    assert(stored.local["wtjse.lifecycle.v1"]?.workerStarts >= 1, "service worker start counted");
    assert(!("wtjse.jarvis.token.v1" in stored.session), "no bridge token stored initially");

    const openAttempt = await evaluate(
      popup,
      `(async () => {
        document.getElementById("open-sidepanel-button").click();
        await new Promise((resolve) => setTimeout(resolve, 500));
        const stored = await chrome.storage.session.get("wtjse.pendingSidePanelPage.v1");
        return {
          errorHidden: document.getElementById("popup-error")?.hidden ?? false,
          errorText: document.getElementById("popup-error")?.textContent ?? "",
          pending: stored["wtjse.pendingSidePanelPage.v1"] ?? null,
        };
      })()`,
    );
    assert(openAttempt.errorHidden === true, `popup open-sidepanel failed: ${openAttempt.errorText}`);
    assert(
      openAttempt.pending === "home" || openAttempt.pending === null,
      "popup open-sidepanel wrote or the panel consumed the pending page",
    );
    const panelTarget = await attachExistingPage("sidepanel/sidepanel.html");
    const panel = panelTarget.page;
    const panelState = await poll(
      async () => {
        const state = await evaluate(
          panel,
          `(() => {
            const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
            return {
              title: document.title,
              current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
              extension: text("side-extension-status-label"),
              jarvis: text("side-jarvis-status-label"),
              monitoring: text("side-monitoring-status-label"),
              pageLabel: text("side-current-page-status-label"),
              siteAccess: text("site-access-status"),
              jarvisAccess: text("jarvis-local-access-status"),
              version: text("settings-version"),
              historyChecked: document.getElementById("history-enabled-checkbox")?.checked ?? null,
              previewHidden: document.getElementById("page-preview-card")?.hidden ?? false,
              navCount: document.querySelectorAll(".nav-item").length,
              pageCount: document.querySelectorAll(".page").length,
              siteGrantDisabled: document.getElementById("grant-site-access-button")?.disabled ?? false,
              siteRevokeDisabled: document.getElementById("revoke-site-access-button")?.disabled ?? false,
              jarvisGrantDisabled: document.getElementById("grant-jarvis-access-button")?.disabled ?? false,
              jarvisRevokeDisabled: document.getElementById("revoke-jarvis-access-button")?.disabled ?? false,
              footer: text("footer-extension-state"),
            };
          })()`,
        );
        return state.extension === "Ready" && state.jarvis !== "Not connected" ? state : null;
      },
      8000,
      "side panel Phase 6 initialization",
    );
    assert(panelState.title === "WTJSE — Home", "panel starts on Home");
    assert(panelState.current === "home", "Home navigation is active");
    assert(panelState.extension === "Ready", "panel extension Ready");
    assert(panelState.jarvis === "Not configured", "panel JARVIS not configured initially");
    assert(panelState.monitoring === "Off", "panel monitoring off");
    assert(panelState.pageLabel === "Not read", "panel page not read initially");
    assert(panelState.siteAccess.startsWith("Not granted"), "real extension site access ungranted");
    assert(panelState.jarvisAccess.startsWith("Not granted"), "real extension local JARVIS ungranted");
    assert(panelState.version === "v0.6.0", "panel version 0.6.0");
    assert(panelState.historyChecked === false, "history checkbox off by default");
    assert(panelState.previewHidden === true, "page preview hidden initially");
    assert(panelState.navCount === 8 && panelState.pageCount === 8, "eight Phase 6 pages and nav items");
    assert(panelState.siteGrantDisabled === false, "real site grant control enabled");
    assert(panelState.siteRevokeDisabled === true, "real site revoke disabled");
    assert(panelState.jarvisGrantDisabled === false, "real JARVIS grant control enabled");
    assert(panelState.jarvisRevokeDisabled === true, "real JARVIS revoke disabled");
    assert(panelState.footer === "Extension: Ready", "footer extension Ready");
    assert(panelTarget.exceptions.length === 0, "no panel runtime exceptions");

    const panelSettings = await evaluate(
      panel,
      `(() => {
        document.getElementById("nav-settings").click();
        return {
          current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
          title: document.title,
          settingsVisible: !document.getElementById("page-settings")?.hidden,
          baseUrlValue: document.getElementById("jarvis-base-url")?.value ?? "",
          tokenValue: document.getElementById("jarvis-token")?.value ?? "",
        };
      })()`,
    );
    assert(panelSettings.current === "settings", "Settings navigation works");
    assert(panelSettings.settingsVisible === true, "Settings page visible");
    assert(panelSettings.title === "WTJSE — Settings", "Settings title updates");
    assert(panelSettings.baseUrlValue === "", "bridge address starts empty");
    assert(panelSettings.tokenValue === "", "bridge token input starts empty");

    const popupClick = await evaluate(
      popup,
      `(async () => {
        document.getElementById("quick-ask-button").click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        return document.getElementById("popup-error")?.hidden ?? false;
      })()`,
    );
    assert(popupClick === true, "popup Ask JARVIS quick action works");
    const navigated = await poll(
      async () => {
        const state = await evaluate(
          panel,
          `(() => ({
            current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
            pending: document.querySelector('.nav-item') ? true : false,
          }))()`,
        );
        return state.current === "ask-jarvis" ? state : null;
      },
      5000,
      "popup quick action opens Ask JARVIS",
    );
    assert(navigated.current === "ask-jarvis", "panel follows popup Ask JARVIS action");
    const researchClick = await evaluate(
      popup,
      `(async () => {
        document.getElementById("quick-research-button").click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        return document.getElementById("popup-error")?.hidden ?? false;
      })()`,
    );
    assert(researchClick === true, "popup Research quick action works");
    const researchNavigated = await poll(
      async () => {
        const state = await evaluate(
          panel,
          `(() => ({
            current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
          }))()`,
        );
        return state.current === "research" ? state : null;
      },
      5000,
      "popup quick action opens Research",
    );
    assert(researchNavigated.current === "research", "panel follows popup Research action");
    const saarthiClick = await evaluate(
      popup,
      `(async () => {
        document.getElementById("quick-saarthi-button").click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        return document.getElementById("popup-error")?.hidden ?? false;
      })()`,
    );
    assert(saarthiClick === true, "popup Send to Saarthi quick action works");
    const saarthiNavigated = await poll(
      async () => {
        const state = await evaluate(
          panel,
          `(() => ({
            current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
            handoffButtonDisabled: document.getElementById("send-saarthi-handoff-button")?.disabled ?? true,
            resultHidden: document.getElementById("saarthi-handoff-result-card")?.hidden ?? false,
          }))()`,
        );
        return state.current === "send-to-saarthi" ? state : null;
      },
      5000,
      "popup quick action opens Send to Saarthi",
    );
    assert(saarthiNavigated.current === "send-to-saarthi", "panel follows popup Send to Saarthi action");
    assert(saarthiNavigated.handoffButtonDisabled === false, "Send handoff button is enabled");
    assert(saarthiNavigated.resultHidden === true, "handoff result starts hidden");
    await poll(
      async () => {
        const targets = await browser.send("Target.getTargets");
        return targets.targetInfos.some(
          (target) =>
            target.type === "service_worker" &&
            target.url === `chrome-extension://${extensionId}/background/service-worker.js`,
        );
      },
      8000,
      "MV3 service worker target",
    );
  });
  console.log("Real dist Phase 6 UI and ungranted optional permissions: PASS");
}

function fixtureHtml(articleNumber) {
  const isSecond = articleNumber === 2;
  const title = isSecond ? "WTJSE Second Article" : "WTJSE Test Article";
  const heading = isSecond ? "Second visible heading" : "Visible heading";
  const paragraph = isSecond
    ? "Second visible paragraph for cross-tab research."
    : "Visible paragraph for WTJSE page context.";
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>${title}</title></head>
  <body>
    <main>
      <h1>${heading}</h1>
      <p>${paragraph}</p>
      <form>
        <label>Password <input type="password" value="SECRET_FORM_VALUE"></label>
        <textarea>SECRET_TEXTAREA</textarea>
        <button type="button">Secret button</button>
      </form>
      <script>window.__wtjseSecret = "SECRET_SCRIPT_TOKEN"; document.body.dataset.marker = "SECRET_FORM_VALUE";</script>
    </main>
  </body>
</html>`;
}

function startFixtureServer() {
  const server = createServer((request, response) => {
    if ((request.url ?? "").startsWith("/article")) {
      const parsed = new URL(request.url ?? "/", "http://127.0.0.1");
      const articleNumber = parsed.searchParams.get("article") === "2" ? 2 : 1;
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(fixtureHtml(articleNumber));
      return;
    }
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolveServer({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
      });
    });
  });
}

async function verifyIntegrationPass(bridge, fixture, extensionPath) {
  const isMock = !bridge.real;
  await withBrowser(
    extensionPath,
    "pregranted built runtime",
    async ({ browser, openExtensionPage, attachExistingPage, openFixturePage }) => {
      const fixturePage = await openFixturePage(
        `${fixture.url}/article?article=1&token=SECRET_QUERY_TOKEN#frag`,
      );
      const secondFixturePage = await openFixturePage(
        `${fixture.url}/article?article=2&token=SECRET_QUERY_TOKEN_2#frag`,
      );
      const popupTarget = await openExtensionPage("popup/popup.html");
      const popup = popupTarget.page;
      await poll(
        async () => {
          const state = await evaluate(popup, popupStateScript);
          return state.extension === "Ready" && state.jarvis !== "Not connected" ? state : null;
        },
        8000,
        "pregranted popup initialization",
      );

      const openAttempt = await evaluate(
        popup,
        `(async () => {
          document.getElementById("open-sidepanel-button").click();
          await new Promise((resolve) => setTimeout(resolve, 500));
          return {
            errorHidden: document.getElementById("popup-error")?.hidden ?? false,
            errorText: document.getElementById("popup-error")?.textContent ?? "",
          };
        })()`,
      );
      assert(openAttempt.errorHidden === true, `open side panel failed: ${openAttempt.errorText}`);
      const panelTarget = await attachExistingPage("sidepanel/sidepanel.html");
      const panel = panelTarget.page;
      const initial = await poll(
        async () => {
          const state = await evaluate(
            panel,
            `(() => {
              const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
              return {
                extension: text("side-extension-status-label"),
                jarvis: text("side-jarvis-status-label"),
                siteAccess: text("site-access-status"),
                jarvisAccess: text("jarvis-local-access-status"),
                baseUrl: document.getElementById("jarvis-base-url")?.value ?? "",
              };
            })()`,
          );
          return state.extension === "Ready" && state.siteAccess !== "Checking website access…" ? state : null;
        },
        8000,
        "pregranted panel initialization",
      );
      assert(initial.siteAccess === "Granted to all HTTP and HTTPS websites.", "pregranted site access detected");
      assert(
        initial.jarvisAccess === "Granted to local JARVIS bridge addresses.",
        "pregranted local JARVIS access detected",
      );

      await evaluate(panel, `document.getElementById("nav-settings").click()`);
      const saved = await evaluate(
        panel,
        `(async () => {
          const base = document.getElementById("jarvis-base-url");
          const token = document.getElementById("jarvis-token");
          base.value = ${JSON.stringify(bridge.url)};
          token.value = ${JSON.stringify(bridge.token)};
          document.getElementById("save-jarvis-button").click();
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            const message = document.getElementById("jarvis-settings-message")?.textContent?.trim() ?? "";
            if (message.startsWith("Connection saved.")) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const stored = await chrome.storage.local.get("wtjse.settings.v1");
          const session = await chrome.storage.session.get("wtjse.jarvis.token.v1");
          return {
            message: document.getElementById("jarvis-settings-message")?.textContent?.trim() ?? "",
            tone: document.getElementById("jarvis-settings-message")?.dataset.tone ?? "",
            statusLabel: document.getElementById("side-jarvis-status-label")?.textContent?.trim() ?? "",
            tokenInput: document.getElementById("jarvis-token")?.value ?? "",
            tokenStatus: document.getElementById("jarvis-token-status")?.textContent?.trim() ?? "",
            baseUrl: document.getElementById("jarvis-base-url")?.value ?? "",
            settings: stored["wtjse.settings.v1"],
            sessionToken: session["wtjse.jarvis.token.v1"] ?? null,
          };
        })()`,
      );
      assert(saved.message.startsWith("Connection saved. Connected:"), `bridge save failed: ${saved.message}`);
      assert(saved.tone === "info", "saved connection tone is info");
      assert(saved.statusLabel === "Connected", "panel JARVIS status becomes Connected");
      assert(saved.tokenInput === "", "token input is cleared after save");
      assert(saved.tokenStatus === "Bridge token stored for this browser session.", "token status is stored");
      assert(saved.baseUrl === bridge.url, "bridge URL is normalized in the input");
      assert(saved.settings.jarvis.baseUrl === bridge.url, "bridge URL saved locally");
      assert(!JSON.stringify(saved.settings).includes(bridge.token), "bridge token is not in local settings");
      assert(saved.sessionToken === bridge.token, "bridge token is in session storage");
      if (isMock) {
        const healthRequest = bridge.requests.filter((request) => request.path === "/api/wt/v1/health" && request.authorized).at(-1);
        assert(healthRequest?.authorized === true && healthRequest?.status === 200, "mock bridge health was authorized");
      }

      await evaluate(popup, "location.reload()");
      const reloadedPopup = await poll(
        async () => {
          try {
            const state = await evaluate(popup, popupStateScript);
            return state.extension === "Ready" && state.jarvis === "Connected" ? state : null;
          } catch {
            return null;
          }
        },
        8000,
        "popup reload with connected JARVIS",
      );
      assert(reloadedPopup.jarvis === "Connected", "popup reads connected JARVIS status");
      assert(reloadedPopup.errorHidden === true, "popup shows no error after reload");

      await browser.send("Target.activateTarget", { targetId: fixturePage.targetId });
      await sleep(250);
      await evaluate(panel, `document.getElementById("nav-current-page").click()`);
      const preview = await evaluate(
        panel,
        `(async () => {
          document.getElementById("read-current-page-button").click();
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline) {
            const status = document.getElementById("current-page-status")?.textContent?.trim() ?? "";
            const error = document.getElementById("current-page-error")?.textContent?.trim() ?? "";
            if (status.includes("Page read and filtered")) break;
            if (error) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          return {
            error: document.getElementById("current-page-error")?.textContent?.trim() ?? "",
            errorHidden: document.getElementById("current-page-error")?.hidden ?? false,
            status: document.getElementById("current-page-status")?.textContent?.trim() ?? "",
            previewHidden: document.getElementById("page-preview-card")?.hidden ?? false,
            title: document.getElementById("page-preview-title")?.textContent?.trim() ?? "",
            url: document.getElementById("page-preview-url")?.textContent?.trim() ?? "",
            stats: document.getElementById("page-preview-stats")?.textContent?.trim() ?? "",
            privacy: document.getElementById("page-preview-privacy")?.textContent?.trim() ?? "",
            text: document.getElementById("page-preview-text")?.textContent?.trim() ?? "",
            selectionNote: document.getElementById("page-preview-selection-note")?.textContent?.trim() ?? "",
            sessionHasContext: "wtjse.pendingPageContext.v1" in (await chrome.storage.session.get(null)),
            localKeys: Object.keys(await chrome.storage.local.get(null)).sort(),
          };
        })()`,
      );
      assert(preview.errorHidden === true && preview.error === "", `page extraction failed: ${preview.error}`);
      assert(preview.status.includes("Page read and filtered"), "page extraction status shown");
      assert(preview.previewHidden === false, "page preview is visible");
      assert(preview.title === "WTJSE Test Article", `preview title: ${preview.title}`);
      assert(
        preview.url === "http://127.0.0.1:" + new URL(fixture.url).port + "/article?article=1",
        `sanitized preview URL: ${preview.url}`,
      );
      assert(preview.privacy.startsWith("Filtered. Omitted:"), "privacy omitted fields are shown");
      assert(preview.text.includes("Visible heading"), "visible heading extracted");
      assert(preview.text.includes("Visible paragraph for WTJSE page context."), "visible paragraph extracted");
      assert(!preview.text.includes("SECRET_FORM_VALUE"), "form values excluded from preview");
      assert(!preview.text.includes("SECRET_TEXTAREA"), "textarea content excluded from preview");
      assert(!preview.text.includes("SECRET_QUERY_TOKEN"), "URL token excluded from preview");
      assert(!preview.text.includes("SECRET_SCRIPT_TOKEN"), "script text excluded from preview");
      assert(!preview.text.includes("Secret button"), "button text excluded from preview");
      assert(preview.stats.includes("page characters"), "captured character counts shown");
      assert(preview.selectionNote.includes("No selection text included."), "selection is opt-in");
      assert(preview.sessionHasContext === false, "capture does not auto-attach page context");
      assert(
        !preview.localKeys.includes("wtjse.pendingPageContext.v1"),
        "page context is not persisted to local storage",
      );

      const attached = await evaluate(
        panel,
        `(async () => {
          document.getElementById("attach-page-context-button").click();
          await new Promise((resolve) => setTimeout(resolve, 250));
          const session = await chrome.storage.session.get(null);
          return {
            current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
            contextHidden: document.getElementById("chat-context-panel")?.hidden ?? true,
            summary: document.getElementById("chat-context-summary")?.textContent?.trim() ?? "",
            includeChecked: document.getElementById("chat-include-context")?.checked ?? false,
            pendingUrl: session["wtjse.pendingPageContext.v1"]?.url ?? "",
            status: document.querySelector('.nav-item') ? document.getElementById("side-current-page-status-label")?.textContent?.trim() ?? "" : "",
          };
        })()`,
      );
      assert(attached.current === "ask-jarvis", "attaching context opens Ask JARVIS");
      assert(attached.contextHidden === false, "attached context panel visible");
      assert(attached.summary.startsWith("WTJSE Test Article · "), `context summary: ${attached.summary}`);
      assert(attached.includeChecked === true, "include context is checked");
      assert(attached.pendingUrl === preview.url, "attached context URL is sanitized");
      assert(attached.status === "Attached", "current page status shows Attached");
      if (isMock) {
        assert(
          !bridge.requests.some((request) => request.path === "/api/wt/v1/chat" && request.authorized),
          "attaching context sends nothing to JARVIS",
        );
      }

      const firstChat = await evaluate(
        panel,
        `(async () => {
          const input = document.getElementById("chat-input");
          input.value = "What does the page say?";
          document.getElementById("chat-send-button").click();
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline) {
            const error = document.getElementById("chat-error")?.textContent?.trim() ?? "";
            const messages = document.querySelectorAll("#chat-messages .chat-message");
            if (messages.length >= 2 || error) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const session = await chrome.storage.session.get(null);
          const local = await chrome.storage.local.get(null);
          return {
            error: document.getElementById("chat-error")?.textContent?.trim() ?? "",
            errorHidden: document.getElementById("chat-error")?.hidden ?? false,
            status: document.getElementById("chat-status")?.textContent?.trim() ?? "",
            messages: Array.from(document.querySelectorAll("#chat-messages .chat-message")).map((node) => ({
              role: node.dataset.role ?? "",
              text: node.querySelector(".chat-text")?.textContent ?? "",
            })),
            contextHidden: document.getElementById("chat-context-panel")?.hidden ?? true,
            contextDivider: document.getElementById("side-current-page-status-label")?.textContent?.trim() ?? "",
            sessionHasContext: "wtjse.pendingPageContext.v1" in session,
            sessionHasToken: "wtjse.jarvis.token.v1" in session,
            localKeys: Object.keys(local).sort(),
            localJson: JSON.stringify(local),
            inputValue: input.value,
          };
        })()`,
      );
      assert(firstChat.errorHidden === true && firstChat.error === "", `chat failed: ${firstChat.error}`);
      assert(firstChat.messages.length === 2, "chat rendered user and assistant messages");
      assert(firstChat.messages[0]?.role === "user" && firstChat.messages[0]?.text === "What does the page say?", "user message shown");
      assert(
        firstChat.messages[1]?.role === "assistant" &&
          typeof firstChat.messages[1]?.text === "string" &&
          firstChat.messages[1].text.trim().length > 0,
        "assistant reply shown",
      );
      if (isMock) {
        assert(firstChat.messages[1]?.text === "Mock JARVIS reply with page context.", "mock reply shown");
      }
      assert(firstChat.status.includes("Local history is off, so it was not saved."), `chat status: ${firstChat.status}`);
      assert(firstChat.contextHidden === true, "context panel cleared after send");
      assert(firstChat.contextDivider === "Not read", "current page status reset after send");
      assert(firstChat.sessionHasContext === false, "pending page context consumed");
      assert(firstChat.sessionHasToken === true, "bridge token remains in session storage");
      assert(firstChat.inputValue === "", "chat input cleared after send");
      assert(
        !firstChat.localKeys.includes("wtjse.conversations.v1"),
        "history was not saved while opt-in is off",
      );
      assert(!firstChat.localJson.includes("Visible paragraph for WTJSE page context."), "page text not in local storage");
      assert(!firstChat.localJson.includes(bridge.token), "token not in local storage");
      if (isMock) {
        const chatRequests = bridge.requests.filter((request) => request.path === "/api/wt/v1/chat" && request.authorized);
        assert(chatRequests.length === 1, "one live chat request reached the mock bridge");
        const firstBridgeChat = chatRequests[0];
        assert(firstBridgeChat.authorized === true && firstBridgeChat.status === 200, "chat request authorized");
        assert(firstBridgeChat.context?.url === preview.url, "bridge received sanitized page URL");
        assert(firstBridgeChat.context?.pageTextLength > 0, "bridge received filtered page text");
        assert(firstBridgeChat.context?.hasSelection === false, "bridge received no selection");
        assert(firstBridgeChat.messageLength === "What does the page say?".length, "bridge received the user message");
      }

      await evaluate(panel, `document.getElementById("nav-open-tabs").click()`);
      const openTabsState = await evaluate(
        panel,
        `(async () => {
          document.getElementById("refresh-open-tabs-button").click();
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            const items = document.querySelectorAll("#open-tabs-list .tab-item");
            const error = document.getElementById("open-tabs-error")?.textContent?.trim() ?? "";
            if (items.length >= 2 || error) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
          const items = Array.from(document.querySelectorAll("#open-tabs-list .tab-item"));
          return {
            error: text("open-tabs-error"),
            errorHidden: document.getElementById("open-tabs-error")?.hidden ?? false,
            status: text("open-tabs-status"),
            count: items.length,
            entries: items.map((item) => ({
              title: item.querySelector(".tab-title")?.textContent?.trim() ?? "",
              url: item.querySelector(".tab-url")?.textContent?.trim() ?? "",
            })),
            selectionCount: text("open-tabs-selection-count"),
            researchDisabled: document.getElementById("research-selected-tabs-button")?.disabled ?? true,
          };
        })()`,
      );
      assert(openTabsState.errorHidden === true && openTabsState.error === "", `open tabs failed: ${openTabsState.error}`);
      assert(openTabsState.count >= 2, `open tab count: ${openTabsState.count}`);
      const fixtureEntries = openTabsState.entries.filter(
        (entry) => entry.title === "WTJSE Test Article" || entry.title === "WTJSE Second Article",
      );
      assert(fixtureEntries.length === 2, `fixture tab entries: ${JSON.stringify(openTabsState.entries)}`);
      const fixturePort = new URL(fixture.url).port;
      assert(
        fixtureEntries.some((entry) => entry.url === `http://127.0.0.1:${fixturePort}/article?article=1`),
        "first fixture tab URL is sanitized",
      );
      assert(
        fixtureEntries.some((entry) => entry.url === `http://127.0.0.1:${fixturePort}/article?article=2`),
        "second fixture tab URL is sanitized",
      );
      assert(!JSON.stringify(openTabsState.entries).includes("SECRET_"), "open tab metadata excludes secrets");
      assert(openTabsState.status.includes("No page text was read"), `open tab status: ${openTabsState.status}`);
      assert(openTabsState.selectionCount === "0 selected · up to 3", "zero tabs selected initially");
      assert(openTabsState.researchDisabled === true, "research action disabled before selection");

      const selectedTabs = await evaluate(
        panel,
        `(() => {
          const items = Array.from(document.querySelectorAll("#open-tabs-list .tab-item"));
          const targets = items.filter((item) => {
            const title = item.querySelector(".tab-title")?.textContent?.trim() ?? "";
            return title === "WTJSE Test Article" || title === "WTJSE Second Article";
          });
          for (const item of targets) {
            const box = item.querySelector(".tab-checkbox");
            if (box && !box.checked) box.click();
          }
          const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
          return {
            targetCount: targets.length,
            checkedCount: document.querySelectorAll("#open-tabs-list .tab-checkbox:checked").length,
            selectionCount: text("open-tabs-selection-count"),
            researchDisabled: document.getElementById("research-selected-tabs-button")?.disabled ?? true,
            error: text("open-tabs-error"),
          };
        })()`,
      );
      assert(selectedTabs.targetCount === 2, "two fixture tabs selectable");
      assert(selectedTabs.checkedCount === 2, "two fixture tabs selected");
      assert(selectedTabs.selectionCount === "2 selected · up to 3", `selection count: ${selectedTabs.selectionCount}`);
      assert(selectedTabs.researchDisabled === false, "research action enabled after selection");
      assert(selectedTabs.error === "", `selection error: ${selectedTabs.error}`);

      const researchSelected = await evaluate(
        panel,
        `(async () => {
          document.getElementById("research-selected-tabs-button").click();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const current = document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "";
            if (current === "research") break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
          const items = Array.from(document.querySelectorAll("#research-tab-list .tab-item"));
          return {
            current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
            status: text("research-status"),
            count: items.length,
            checked: items.filter((item) => item.querySelector(".tab-checkbox")?.checked).length,
            selectionCount: text("research-selected-count"),
            sourcesHidden: document.getElementById("research-sources-card")?.hidden ?? false,
            startDisabled: document.getElementById("start-research-button")?.disabled ?? true,
            error: text("research-error"),
            errorHidden: document.getElementById("research-error")?.hidden ?? false,
          };
        })()`,
      );
      assert(researchSelected.current === "research", "selected tabs open Research");
      assert(researchSelected.count === 2, `research source tab count: ${researchSelected.count}`);
      assert(researchSelected.checked === 2, "selected research tabs remain checked");
      assert(researchSelected.selectionCount === "2 selected · up to 3", "research selection count shown");
      assert(researchSelected.status.includes("Selected 2 tabs from Open Tabs"), `research selection status: ${researchSelected.status}`);
      assert(researchSelected.sourcesHidden === true, "research sources hidden before read");
      assert(researchSelected.startDisabled === true, "start research disabled before read");
      assert(researchSelected.errorHidden === true && researchSelected.error === "", `research selection error: ${researchSelected.error}`);
      if (isMock) {
        assert(
          !bridge.requests.some((request) => request.path === "/api/wt/v1/research" && request.authorized),
          "selecting tabs sends no research request",
        );
      }

      const researchRead = await evaluate(
        panel,
        `(async () => {
          document.getElementById("read-selected-tabs-button").click();
          const deadline = Date.now() + 12000;
          while (Date.now() < deadline) {
            const status = document.getElementById("research-status")?.textContent?.trim() ?? "";
            const error = document.getElementById("research-error")?.textContent?.trim() ?? "";
            if (status.includes("Read 2 selected tabs and filtered") || error) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
          return {
            error: text("research-error"),
            errorHidden: document.getElementById("research-error")?.hidden ?? false,
            status: text("research-status"),
            sourcesHidden: document.getElementById("research-sources-card")?.hidden ?? false,
            summary: text("research-sources-summary"),
            items: Array.from(document.querySelectorAll("#research-sources-list .research-source-item")).map((item) => ({
              title: item.querySelector(".research-source-title")?.textContent?.trim() ?? "",
              url: item.querySelector(".research-source-url")?.textContent?.trim() ?? "",
              meta: item.querySelector(".research-source-meta")?.textContent?.trim() ?? "",
              preview: item.querySelector(".research-source-preview")?.textContent?.trim() ?? "",
            })),
            startDisabled: document.getElementById("start-research-button")?.disabled ?? true,
          };
        })()`,
      );
      assert(researchRead.errorHidden === true && researchRead.error === "", `research read failed: ${researchRead.error}`);
      assert(researchRead.status.includes("Read 2 selected tabs and filtered the text"), `research read status: ${researchRead.status}`);
      assert(researchRead.sourcesHidden === false, "research source preview visible");
      assert(researchRead.items.length === 2, `research preview count: ${researchRead.items.length}`);
      assert(
        researchRead.items.some((item) => item.title === "WTJSE Test Article") &&
          researchRead.items.some((item) => item.title === "WTJSE Second Article"),
        `research preview titles: ${JSON.stringify(researchRead.items.map((item) => item.title))}`,
      );
      assert(
        researchRead.items.some((item) => item.preview.includes("Visible paragraph for WTJSE page context.")) &&
          researchRead.items.some((item) => item.preview.includes("Second visible paragraph for cross-tab research.")),
        "research previews include visible text from both tabs",
      );
      assert(!JSON.stringify(researchRead.items).includes("SECRET_"), "research previews exclude secrets");
      assert(!JSON.stringify(researchRead.items).includes("SECRET_QUERY_TOKEN"), "research previews exclude URL tokens");
      assert(researchRead.items.every((item) => item.meta.includes("Filtered")), "research previews are filtered");
      assert(researchRead.summary.includes("2 tabs read"), `research source summary: ${researchRead.summary}`);
      assert(researchRead.startDisabled === false, "start research enabled after reading sources");
      if (isMock) {
        assert(
          !bridge.requests.some((request) => request.path === "/api/wt/v1/research" && request.authorized),
          "reading selected tabs sends no research request",
        );
      }

      const researchResult = await evaluate(
        panel,
        `(async () => {
          const topic = document.getElementById("research-topic");
          topic.value = "Compare the two visible articles";
          document.getElementById("start-research-button").click();
          const deadline = Date.now() + 12000;
          while (Date.now() < deadline) {
            const error = document.getElementById("research-error")?.textContent?.trim() ?? "";
            const card = document.getElementById("research-result-card");
            if ((card && !card.hidden) || error) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
          const local = await chrome.storage.local.get(null);
          const session = await chrome.storage.session.get(null);
          return {
            error: text("research-error"),
            errorHidden: document.getElementById("research-error")?.hidden ?? false,
            status: text("research-status"),
            resultHidden: document.getElementById("research-result-card")?.hidden ?? true,
            result: text("research-result-text"),
            note: text("research-result-note"),
            sourcesHidden: document.getElementById("research-sources-card")?.hidden ?? false,
            topicValue: topic.value,
            startDisabled: document.getElementById("start-research-button")?.disabled ?? true,
            localKeys: Object.keys(local).sort(),
            localJson: JSON.stringify(local),
            sessionKeys: Object.keys(session).sort(),
          };
        })()`,
      );
      assert(researchResult.errorHidden === true && researchResult.error === "", `research failed: ${researchResult.error}`);
      assert(researchResult.resultHidden === false, "research result card visible");
      assert(
        typeof researchResult.result === "string" && researchResult.result.trim().length > 0,
        `research reply: ${researchResult.result}`,
      );
      if (isMock) {
        assert(researchResult.result === "Mock JARVIS research reply from 2 sources.", `research reply: ${researchResult.result}`);
      }
      assert(researchResult.note.includes("Local history is off"), `research result note: ${researchResult.note}`);
      assert(researchResult.status.includes("Research reply received. Local history is off, so it was not saved."), `research status: ${researchResult.status}`);
      assert(researchResult.sourcesHidden === true, "captured sources cleared after research");
      assert(researchResult.topicValue === "", "research topic cleared after success");
      assert(researchResult.startDisabled === true, "start research disabled after send");
      assert(!researchResult.localKeys.includes("wtjse.conversations.v1"), "research not saved while history is off");
      assert(!researchResult.localJson.includes("Visible paragraph for WTJSE page context."), "first page text not in local storage");
      assert(!researchResult.localJson.includes("Second visible paragraph for cross-tab research."), "second page text not in local storage");
      assert(!researchResult.localJson.includes("SECRET_"), "secrets not in local storage after research");
      assert(!researchResult.localJson.includes(bridge.token), "token not in local storage after research");
      assert(
        !researchResult.sessionKeys.includes("wtjse.pendingPageContext.v1"),
        "research never stores pending page context",
      );
      if (isMock) {
        const researchRequests = bridge.requests.filter(
          (request) => request.path === "/api/wt/v1/research" && request.authorized,
        );
        assert(researchRequests.length === 1, "one live research request reached the mock bridge");
        const firstResearch = researchRequests[0];
        assert(firstResearch.status === 200, "research request authorized");
        assert(firstResearch.sourceCount === 2, "research request carried two sources");
        assert(firstResearch.topicLength === "Compare the two visible articles".length, "research topic sent");
        assert(firstResearch.sources?.length === 2, "research source summaries recorded");
        assert(
          firstResearch.sources?.some((source) => source.url === `http://127.0.0.1:${fixturePort}/article?article=1`),
          "research source 1 URL sanitized",
        );
        assert(
          firstResearch.sources?.some((source) => source.url === `http://127.0.0.1:${fixturePort}/article?article=2`),
          "research source 2 URL sanitized",
        );
        assert(firstResearch.sources?.every((source) => source.pageTextLength > 0), "research received filtered page text");
        assert(firstResearch.sources?.every((source) => source.hasSelection === false), "research received no selection text");
        assert(!JSON.stringify(firstResearch).includes("Visible paragraph"), "mock bridge stores no raw page text");
        assert(!JSON.stringify(firstResearch).includes("SECRET_"), "mock bridge stores no secrets");
      }

      await evaluate(panel, `document.getElementById("nav-send-to-saarthi").click()`);
      if (isMock) {
        assert(
          !bridge.requests.some((request) => request.path === "/api/wt/v1/saarthi-handoff" && request.authorized),
          "navigating to Send to Saarthi sends no handoff",
        );
      }
      const handoffTask = "Add a small health check endpoint to the example service.";
      const handoffResult = await evaluate(
        panel,
        `(async () => {
          const task = document.getElementById("saarthi-handoff-task");
          task.value = ${JSON.stringify(handoffTask)};
          document.getElementById("send-saarthi-handoff-button").click();
          const deadline = Date.now() + 12000;
          while (Date.now() < deadline) {
            const error = document.getElementById("saarthi-handoff-error")?.textContent?.trim() ?? "";
            const card = document.getElementById("saarthi-handoff-result-card");
            if ((card && !card.hidden) || error) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const text = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
          const local = await chrome.storage.local.get(null);
          const session = await chrome.storage.session.get(null);
          return {
            error: text("saarthi-handoff-error"),
            errorHidden: document.getElementById("saarthi-handoff-error")?.hidden ?? false,
            status: text("saarthi-handoff-status"),
            resultHidden: document.getElementById("saarthi-handoff-result-card")?.hidden ?? true,
            result: text("saarthi-handoff-result-text"),
            note: text("saarthi-handoff-result-note"),
            taskValue: task.value,
            buttonDisabled: document.getElementById("send-saarthi-handoff-button")?.disabled ?? true,
            buttonText: text("send-saarthi-handoff-button"),
            localKeys: Object.keys(local).sort(),
            localJson: JSON.stringify(local),
            sessionKeys: Object.keys(session).sort(),
          };
        })()`,
      );
      assert(handoffResult.errorHidden === true && handoffResult.error === "", `handoff failed: ${handoffResult.error}`);
      assert(handoffResult.resultHidden === false, "handoff result card visible");
      assert(
        typeof handoffResult.result === "string" && handoffResult.result.trim().length > 0,
        `handoff reply: ${handoffResult.result}`,
      );
      if (isMock) {
        assert(
          handoffResult.result === "Mock JARVIS handoff prepared for Saarthi Studio. No Saarthi task was submitted.",
          `handoff reply: ${handoffResult.result}`,
        );
        assert(handoffResult.note.includes("JARVIS prepared the handoff. Review and confirm it in JARVIS. WTJSE did not submit a Saarthi task."), `handoff note: ${handoffResult.note}`);
      } else {
        assert(handoffResult.note.includes("WTJSE did not submit a Saarthi task."), `handoff note: ${handoffResult.note}`);
      }
      assert(handoffResult.note.includes("Local history is off. This handoff and reply were not saved."), `handoff history note: ${handoffResult.note}`);
      assert(handoffResult.status.includes("Handoff reply received. Local history is off, so it was not saved."), `handoff status: ${handoffResult.status}`);
      assert(handoffResult.taskValue === "", "handoff task cleared after success");
      assert(handoffResult.buttonDisabled === false && handoffResult.buttonText === "Send handoff to JARVIS", "handoff button resets after success");
      assert(!handoffResult.localKeys.includes("wtjse.conversations.v1"), "handoff not saved while history is off");
      assert(!handoffResult.localJson.includes(handoffTask), "handoff task not in local storage while history is off");
      assert(!handoffResult.localJson.includes(bridge.token), "token not in local storage after handoff");
      assert(
        !handoffResult.sessionKeys.some((key) => /handoff|saarthi/i.test(key)),
        `handoff stores no Saarthi state in session: ${handoffResult.sessionKeys.join(",")}`,
      );
      if (isMock) {
        const handoffRequests = bridge.requests.filter(
          (request) => request.path === "/api/wt/v1/saarthi-handoff" && request.authorized,
        );
        assert(handoffRequests.length === 1, "one live handoff request reached the mock bridge");
        const firstHandoff = handoffRequests[0];
        assert(firstHandoff.status === 200, "handoff request authorized");
        assert(firstHandoff.accepted === true, "mock JARVIS accepted a prepared handoff");
        assert(firstHandoff.taskLength === handoffTask.length, "handoff task length sent");
        assert(!("task" in firstHandoff), "mock bridge records no raw task text");
        assert(!("projectId" in firstHandoff), "handoff request carries no project id");
        assert(!("permissions" in firstHandoff), "handoff request carries no permission flags");
        assert(!JSON.stringify(firstHandoff).includes(handoffTask), "mock bridge stores no raw handoff task");
        assert(!JSON.stringify(firstHandoff).includes(bridge.token), "mock bridge stores no token");
      }

      const historyOn = await evaluate(
        panel,
        `(async () => {
          document.getElementById("nav-settings").click();
          const checkbox = document.getElementById("history-enabled-checkbox");
          checkbox.click();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const message = document.getElementById("history-settings-message")?.textContent?.trim() ?? "";
            if (message.startsWith("Local history is on.")) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const stored = await chrome.storage.local.get("wtjse.settings.v1");
          return {
            checked: checkbox.checked,
            message: document.getElementById("history-settings-message")?.textContent?.trim() ?? "",
            historyHint: document.getElementById("chat-history-hint")?.textContent?.trim() ?? "",
            storeHistory: stored["wtjse.settings.v1"]?.privacy?.storeConversationHistory ?? false,
          };
        })()`,
      );
      assert(historyOn.checked === true, "history checkbox turned on");
      assert(historyOn.storeHistory === true, "history setting saved locally");
      assert(historyOn.message.startsWith("Local history is on."), `history message: ${historyOn.message}`);
      assert(historyOn.historyHint.includes("Local history is on."), "chat hint reflects history opt-in");

      const secondChat = await evaluate(
        panel,
        `(async () => {
          document.getElementById("nav-ask-jarvis").click();
          document.getElementById("chat-new-button").click();
          await new Promise((resolve) => setTimeout(resolve, 150));
          const input = document.getElementById("chat-input");
          input.value = "History saved question";
          document.getElementById("chat-send-button").click();
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline) {
            const error = document.getElementById("chat-error")?.textContent?.trim() ?? "";
            const messages = document.querySelectorAll("#chat-messages .chat-message");
            if (messages.length >= 2 || error) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const local = await chrome.storage.local.get(null);
          const conversations = local["wtjse.conversations.v1"]?.conversations ?? [];
          return {
            error: document.getElementById("chat-error")?.textContent?.trim() ?? "",
            errorHidden: document.getElementById("chat-error")?.hidden ?? false,
            status: document.getElementById("chat-status")?.textContent?.trim() ?? "",
            messages: Array.from(document.querySelectorAll("#chat-messages .chat-text")).map((node) => node.textContent ?? ""),
            contextHidden: document.getElementById("chat-context-panel")?.hidden ?? true,
            conversations,
            conversationsJson: JSON.stringify(conversations),
          };
        })()`,
      );
      assert(secondChat.errorHidden === true && secondChat.error === "", `history chat failed: ${secondChat.error}`);
      assert(secondChat.contextHidden === true, "new conversation cleared context");
      assert(secondChat.messages.length === 2, "history chat rendered two messages");
      const secondChatReply = secondChat.messages[1];
      assert(
        typeof secondChatReply === "string" && secondChatReply.trim().length > 0,
        "history chat reply shown",
      );
      if (isMock) {
        assert(secondChatReply === "Mock JARVIS reply.", "history chat mock reply shown");
      }
      assert(secondChat.status.includes("Reply received and saved to local history."), `history status: ${secondChat.status}`);
      assert(secondChat.conversations.length === 1, "one conversation stored after opt-in");
      assert(secondChat.conversations[0]?.messageCount === 2, "stored conversation has two messages");
      assert(secondChat.conversations[0]?.messages[0]?.text === "History saved question", "user text stored");
      assert(secondChat.conversations[0]?.messages[1]?.text === secondChatReply, "assistant text stored");
      assert(!secondChat.conversationsJson.includes("Visible paragraph for WTJSE page context."), "page text excluded from history");
      assert(!secondChat.conversationsJson.includes("What does the page say?"), "history-off message not stored");
      assert(!secondChat.conversationsJson.includes(bridge.token), "token excluded from history");
      assert(!secondChat.conversationsJson.includes("SECRET_"), "secrets excluded from history");
      assert(!("pageText" in secondChat.conversations[0]), "stored conversation has no page context fields");
      if (isMock) {
        const secondBridgeChat = bridge.requests.filter((request) => request.path === "/api/wt/v1/chat" && request.authorized)[1];
        assert(secondBridgeChat?.context === null, "second chat sent no page context");
      }

      await evaluate(panel, `document.getElementById("nav-send-to-saarthi").click()`);
      const savedHandoff = await evaluate(
        panel,
        `(async () => {
          const task = document.getElementById("saarthi-handoff-task");
          task.value = "Saved handoff task";
          document.getElementById("send-saarthi-handoff-button").click();
          const deadline = Date.now() + 12000;
          while (Date.now() < deadline) {
            const status = document.getElementById("saarthi-handoff-status")?.textContent?.trim() ?? "";
            const error = document.getElementById("saarthi-handoff-error")?.textContent?.trim() ?? "";
            const stored = await chrome.storage.local.get("wtjse.conversations.v1");
            const conversations = stored["wtjse.conversations.v1"]?.conversations ?? [];
            if (error || (status.includes("saved to local history") && conversations.length >= 2)) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const local = await chrome.storage.local.get(null);
          const conversations = local["wtjse.conversations.v1"]?.conversations ?? [];
          const handoffConversation = conversations.find((item) =>
            item.messages?.some((message) => message.text === "Saarthi handoff: Saved handoff task"),
          );
          return {
            error: document.getElementById("saarthi-handoff-error")?.textContent?.trim() ?? "",
            errorHidden: document.getElementById("saarthi-handoff-error")?.hidden ?? false,
            status: document.getElementById("saarthi-handoff-status")?.textContent?.trim() ?? "",
            note: document.getElementById("saarthi-handoff-result-note")?.textContent?.trim() ?? "",
            result: document.getElementById("saarthi-handoff-result-text")?.textContent?.trim() ?? "",
            conversations,
            conversationsJson: JSON.stringify(conversations),
            handoffConversation,
            localJson: JSON.stringify(local),
          };
        })()`,
      );
      assert(savedHandoff.errorHidden === true && savedHandoff.error === "", `saved handoff failed: ${savedHandoff.error}`);
      assert(savedHandoff.status.includes("Handoff reply received and saved to local history."), `saved handoff status: ${savedHandoff.status}`);
      assert(savedHandoff.note.includes("Saved to local history."), `saved handoff note: ${savedHandoff.note}`);
      assert(savedHandoff.note.includes("WTJSE did not submit a Saarthi task."), `saved handoff boundary note: ${savedHandoff.note}`);
      assert(savedHandoff.conversations.length === 2, `saved handoff conversation count: ${savedHandoff.conversations.length}`);
      assert(savedHandoff.handoffConversation?.title === "Saarthi handoff: Saved handoff task", `saved handoff title: ${savedHandoff.handoffConversation?.title}`);
      assert(savedHandoff.handoffConversation?.messageCount === 2, "saved handoff conversation has two messages");
      assert(savedHandoff.handoffConversation?.messages?.[0]?.text === "Saarthi handoff: Saved handoff task", "saved handoff user text");
      assert(
        typeof savedHandoff.result === "string" && savedHandoff.result.trim().length > 0,
        `saved handoff reply: ${savedHandoff.result}`,
      );
      assert(
        savedHandoff.handoffConversation?.messages?.[1]?.text === savedHandoff.result,
        `saved handoff assistant text: ${savedHandoff.handoffConversation?.messages?.[1]?.text}`,
      );
      assert(!savedHandoff.conversationsJson.includes(bridge.token), "token excluded from saved handoff history");
      assert(!savedHandoff.conversationsJson.includes("Visible paragraph"), "page text excluded from saved handoff history");
      assert(!savedHandoff.conversationsJson.includes("SECRET_"), "secrets excluded from saved handoff history");
      assert(!savedHandoff.localJson.includes("SAARTHI_HOST_TOKEN"), "Saarthi token never in local storage");
      assert(!/allowWrites|allowCommands|autoApprove|allowMcp|projectId|permissions/.test(savedHandoff.conversationsJson), "handoff history stores no Saarthi permission or project fields");
      if (isMock) {
        const savedHandoffRequests = bridge.requests.filter(
          (request) => request.path === "/api/wt/v1/saarthi-handoff" && request.authorized,
        );
        assert(savedHandoffRequests.length === 2, `authorized handoff request count: ${savedHandoffRequests.length}`);
        assert(savedHandoffRequests[1]?.taskLength === "Saved handoff task".length, "saved handoff task length sent");
        assert(!("task" in savedHandoffRequests[1]), "saved handoff request records no raw task text");
      }

      const historyList = await evaluate(
        panel,
        `(async () => {
          document.getElementById("nav-history").click();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const items = document.querySelectorAll("#history-list .history-item");
            if (items.length > 0) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const items = Array.from(document.querySelectorAll("#history-list .history-item"));
          const first = items[0];
          return {
            count: items.length,
            titles: items.map((item) => item.querySelector(".history-title")?.textContent ?? ""),
            title: first?.querySelector(".history-title")?.textContent ?? "",
            meta: first?.querySelector(".history-meta")?.textContent ?? "",
            buttons: Array.from(first?.querySelectorAll(".history-actions button") ?? []).map((node) => node.textContent ?? ""),
            emptyHidden: document.getElementById("history-empty")?.hidden ?? false,
            disabledNoteHidden: document.getElementById("history-disabled-note")?.hidden ?? false,
          };
        })()`,
      );
      assert(historyList.count === 2, `history list count: ${historyList.count}`);
      assert(historyList.titles.includes("History saved question"), "chat history title shown");
      assert(historyList.titles.includes("Saarthi handoff: Saved handoff task"), "handoff history title shown");
      assert(historyList.meta.includes("2 messages"), "history message count shown");
      assert(historyList.buttons.join(",") === "Open,Delete", "history actions available");
      assert(historyList.emptyHidden === true, "history empty message hidden");
      assert(historyList.disabledNoteHidden === true, "history disabled note hidden when enabled");

      const opened = await evaluate(
        panel,
        `(async () => {
          const items = Array.from(document.querySelectorAll("#history-list .history-item"));
          const target = items.find((item) => item.querySelector(".history-title")?.textContent?.trim() === "History saved question") ?? items[0];
          const openButton = target?.querySelector(".history-actions button");
          openButton.click();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const current = document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "";
            if (current === "ask-jarvis" && document.querySelectorAll("#chat-messages .chat-message").length >= 2) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          return {
            current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.page ?? "",
            status: document.getElementById("chat-status")?.textContent?.trim() ?? "",
            messages: Array.from(document.querySelectorAll("#chat-messages .chat-text")).map((node) => node.textContent ?? ""),
          };
        })()`,
      );
      assert(opened.current === "ask-jarvis", "opening saved conversation navigates to Ask JARVIS");
      assert(opened.status === "Opened saved conversation.", "opened conversation status shown");
      assert(opened.messages.join("|") === `History saved question|${secondChatReply}`, "saved messages restored");

      const cleared = await evaluate(
        panel,
        `(async () => {
          document.getElementById("nav-history").click();
          await new Promise((resolve) => setTimeout(resolve, 150));
          document.getElementById("clear-history-button").click();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const message = document.getElementById("history-message")?.textContent?.trim() ?? "";
            if (message.startsWith("Cleared")) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const local = await chrome.storage.local.get(null);
          return {
            message: document.getElementById("history-message")?.textContent?.trim() ?? "",
            emptyVisible: document.getElementById("history-empty")?.hidden === false,
            conversations: local["wtjse.conversations.v1"]?.conversations ?? [],
          };
        })()`,
      );
      assert(cleared.message === "Cleared 2 saved conversations.", `clear history message: ${cleared.message}`);
      assert(cleared.emptyVisible === true, "history empty state shown after clear");
      assert(Array.isArray(cleared.conversations) && cleared.conversations.length === 0, "stored history cleared");

      const tokenCleared = await evaluate(
        panel,
        `(async () => {
          document.getElementById("nav-settings").click();
          document.getElementById("clear-jarvis-token-button").click();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const message = document.getElementById("jarvis-settings-message")?.textContent?.trim() ?? "";
            if (message === "JARVIS bridge token cleared.") break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          const session = await chrome.storage.session.get(null);
          const local = await chrome.storage.local.get("wtjse.settings.v1");
          return {
            message: document.getElementById("jarvis-settings-message")?.textContent?.trim() ?? "",
            tokenStatus: document.getElementById("jarvis-token-status")?.textContent?.trim() ?? "",
            sessionHasToken: "wtjse.jarvis.token.v1" in session,
            localSettings: local["wtjse.settings.v1"],
          };
        })()`,
      );
      assert(tokenCleared.message === "JARVIS bridge token cleared.", "clear token message shown");
      assert(tokenCleared.tokenStatus === "No bridge token stored for this browser session.", "token status cleared");
      assert(tokenCleared.sessionHasToken === false, "bridge token removed from session storage");
      assert(!JSON.stringify(tokenCleared.localSettings).includes(bridge.token), "token never in local settings");

      assert(popupTarget.exceptions.length === 0, "no popup runtime exceptions in integration pass");
      assert(panelTarget.exceptions.length === 0, "no panel runtime exceptions in integration pass");
      assert(fixturePage.exceptions.length === 0, "no fixture page runtime exceptions");
    },
  );
  console.log(
    `Pregranted live integration with ${isMock ? "mock" : "real"} JARVIS bridge, page capture, open tabs, cross-tab research, Saarthi handoff, history and token handling: PASS`,
  );
}

async function main() {
  const bridge = REAL_JARVIS_MODE
    ? createRealBridgeDescriptor()
    : createMockJarvisBridge({ token: VERIFY_TOKEN, port: 0 });
  const fixture = await startFixtureServer();
  let pregrantedDir = null;
  try {
    if (!bridge.real) await bridge.start(0);
    console.log(
      bridge.real ? `Real JARVIS bridge: ${bridge.url}` : `Mock JARVIS bridge: ${bridge.url}`,
    );
    const unauth = await fetch(`${bridge.url}/api/wt/v1/health`);
    assert(unauth.status === 401, "bridge rejects unauthenticated health requests");
    const unauthChat = await fetch(`${bridge.url}/api/wt/v1/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocolVersion: 1 }),
    });
    assert(unauthChat.status === 401, "bridge rejects unauthenticated chat requests");
    const unauthResearch = await fetch(`${bridge.url}/api/wt/v1/research`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocolVersion: 1 }),
    });
    assert(unauthResearch.status === 401, "bridge rejects unauthenticated research requests");
    const unauthHandoff = await fetch(`${bridge.url}/api/wt/v1/saarthi-handoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocolVersion: 1 }),
    });
    assert(unauthHandoff.status === 401, "bridge rejects unauthenticated handoff requests");
    const authorizedHealth = await fetch(`${bridge.url}/api/wt/v1/health`, {
      headers: { Authorization: `Bearer ${bridge.token}` },
    });
    assert(authorizedHealth.status === 200, "bridge accepts authorized health requests");

    await verifyFoundationPass();
    pregrantedDir = preparePregrantedDist();
    await verifyIntegrationPass(bridge, fixture, pregrantedDir);
    console.log("Browser live verification: PASS");
  } finally {
    await bridge.close();
    await fixture.close();
    if (pregrantedDir) {
      try {
        rmSync(pregrantedDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

main().catch((error) => {
  console.error(`Browser live verification: FAIL: ${error.message}`);
  process.exitCode = 1;
});
