// Real JARVIS bridge verification for WTJSE.
//
// Uses the extension's own JARVIS service and contract validators against a
// running local JARVIS bridge. It does not start JARVIS, a model or Saarthi.
// The token is read from the environment and is never printed or stored in
// local settings.
//
// Usage:
//   WTJSE_JARVIS_URL=http://127.0.0.1:8765 \
//   WTJSE_JARVIS_TOKEN=... \
//   bun run verify:jarvis
//
// Optional:
//   WTJSE_JARVIS_STRICT=1  Fail when chat/research are unavailable or JARVIS
//                          does not prepare a Saarthi draft (accepted:false).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const extensionVersion = String(manifest.version);

function redact(value, token) {
  let text = typeof value === "string" ? value : String(value ?? "");
  if (token) text = text.split(token).join("[redacted]");
  return text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function createStorageArea() {
  const data = new Map();
  return {
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries([...data].map(([key, value]) => [key, clone(value)]));
      }
      if (typeof keys === "string") {
        return data.has(keys) ? { [keys]: clone(data.get(keys)) } : {};
      }
      if (Array.isArray(keys)) {
        const result = {};
        for (const key of keys) {
          if (data.has(key)) result[key] = clone(data.get(key));
        }
        return result;
      }
      const result = {};
      for (const [key, fallback] of Object.entries(keys)) {
        result[key] = data.has(key) ? clone(data.get(key)) : clone(fallback);
      }
      return result;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) {
        data.set(key, clone(value));
      }
    },
  };
}

function makeChrome() {
  const local = createStorageArea();
  const sessionMap = new Map();
  const session = {
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries([...sessionMap].map(([key, value]) => [key, clone(value)]));
      }
      if (typeof keys === "string") {
        return sessionMap.has(keys) ? { [keys]: clone(sessionMap.get(keys)) } : {};
      }
      if (Array.isArray(keys)) {
        const result = {};
        for (const key of keys) {
          if (sessionMap.has(key)) result[key] = clone(sessionMap.get(key));
        }
        return result;
      }
      const result = {};
      for (const [key, fallback] of Object.entries(keys)) {
        result[key] = sessionMap.has(key) ? clone(sessionMap.get(key)) : clone(fallback);
      }
      return result;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) {
        sessionMap.set(key, clone(value));
      }
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        sessionMap.delete(key);
      }
    },
  };
  return {
    local,
    session,
    api: {
      storage: { local, session },
      permissions: {
        async contains() {
          return true;
        },
      },
    },
  };
}

function printResult(label, status, detail) {
  console.log(`[${status}] ${label}${detail ? `: ${detail}` : ""}`);
}

async function main() {
  const baseUrl = (process.env.WTJSE_JARVIS_URL ?? "http://127.0.0.1:8765").trim();
  const token = process.env.WTJSE_JARVIS_TOKEN ?? "";
  const strict = process.env.WTJSE_JARVIS_STRICT === "1";
  if (!token) {
    console.error("WTJSE_JARVIS_TOKEN is required. Set it to your local JARVIS bridge token.");
    process.exitCode = 2;
    return;
  }

  const { createJarvisService } = await import("../src/background/jarvis-service.ts");
  const fake = makeChrome();
  const logLines = [];
  const logger = {
    info: (message) => logLines.push(String(message)),
    warn: (message) => logLines.push(String(message)),
    error: (message) => logLines.push(String(message)),
  };
  const service = createJarvisService(fake.api, logger);

  let failures = 0;
  const skipped = [];
  const fail = (label, detail) => {
    failures += 1;
    printResult(label, "FAIL", redact(detail, token));
  };

  // Unauthenticated and wrong-token requests must be rejected without a body echo.
  try {
    const unauth = await fetch(`${baseUrl}/api/wt/v1/health`);
    if (unauth.status !== 401) {
      fail("Authentication", `unauthenticated health returned HTTP ${unauth.status}`);
    } else {
      printResult("Authentication", "PASS", "missing token -> 401");
    }
    const wrong = await fetch(`${baseUrl}/api/wt/v1/health`, {
      headers: { Authorization: `Bearer ${randomBytes(8).toString("hex")}` },
    });
    if (wrong.status !== 401) {
      fail("Authentication", `wrong token returned HTTP ${wrong.status}`);
    } else {
      printResult("Authentication", "PASS", "wrong token -> 401");
    }
  } catch (error) {
    fail("Authentication", error.message);
  }

  // Save connection through the real extension service. It validates the URL
  // and token, stores the token only in session storage and checks health.
  let status = null;
  try {
    status = await service.saveConnection({ baseUrl, token });
  } catch (error) {
    fail("Health", error.message);
  }
  if (status) {
    const state = status.status?.state ?? "unknown";
    if (state === "connected") {
      printResult("Health", "PASS", status.status.detail);
    } else {
      fail("Health", `${state}: ${status.status?.detail ?? "no detail"}`);
    }
    if (status.hasToken !== true) fail("Token handling", "token missing from session storage");
    const stored = await fake.local.get("wtjse.settings.v1");
    if (JSON.stringify(stored).includes(token)) {
      fail("Token handling", "token appears in local settings");
    }
    if (status.baseUrl !== baseUrl.replace(/\/+$/, "")) {
      fail("Health", `normalized URL mismatch: ${status.baseUrl}`);
    }
  }

  const suffix = randomBytes(6).toString("hex");
  if (status?.status?.state === "connected") {
    // Chat with explicit page context.
    const chat = await service.sendChat({
      conversationId: `conv-live-${suffix}`,
      message: "Reply with a short plain-text answer for the WTJSE bridge check.",
      context: {
        pageTitle: "WTJSE bridge verification",
        url: "https://example.com/wtjse-check",
        selectionText: null,
        pageText: "Visible paragraph for real JARVIS bridge verification.",
      },
      extensionVersion,
    });
    if (chat.ok) {
      printResult("Chat", "PASS", `${chat.response.reply.length} characters`);
    } else if (chat.code === "JARVIS_MODEL_UNAVAILABLE") {
      skipped.push("chat model unavailable");
      printResult("Chat", "SKIP", chat.error);
    } else {
      fail("Chat", `${chat.code}: ${chat.error}`);
    }

    // Research with two explicit filtered sources.
    const research = await service.sendResearch({
      conversationId: `res-live-${suffix}`,
      topic: "Compare the two visible verification paragraphs.",
      sources: [
        {
          pageTitle: "Verification source one",
          url: "https://example.com/one",
          selectionText: null,
          pageText: "First visible paragraph for WTJSE research verification.",
        },
        {
          pageTitle: "Verification source two",
          url: "https://example.com/two",
          selectionText: null,
          pageText: "Second visible paragraph for WTJSE research verification.",
        },
      ],
      extensionVersion,
    });
    if (research.ok) {
      printResult("Research", "PASS", `${research.response.reply.length} characters`);
    } else if (research.code === "JARVIS_MODEL_UNAVAILABLE") {
      skipped.push("research model unavailable");
      printResult("Research", "SKIP", research.error);
    } else {
      fail("Research", `${research.code}: ${research.error}`);
    }

    // Saarthi handoff: JARVIS owns Saarthi. A valid accepted:false reply is a
    // contract pass, but not a prepared draft.
    const handoff = await service.sendSaarthiHandoff({
      handoffId: `handoff-live-${suffix}`,
      task: "Add a health check endpoint and a small test for it.",
      extensionVersion,
    });
    if (handoff.ok) {
      const reply = handoff.response.reply;
      const boundary = reply.toLowerCase().includes("no saarthi task was submitted");
      if (!boundary) {
        fail("Saarthi handoff", "reply does not state that no Saarthi task was submitted");
      } else if (handoff.response.accepted) {
        printResult("Saarthi handoff", "PASS", "accepted:true, draft prepared for review");
      } else {
        skipped.push("Saarthi handoff was not prepared (accepted:false)");
        printResult("Saarthi handoff", "PASS", "accepted:false, valid JARVIS reply");
      }
    } else {
      fail("Saarthi handoff", `${handoff.code}: ${handoff.error}`);
    }
  }

  // Clearing the token must remove it from session storage.
  try {
    const cleared = await service.clearToken();
    const session = await fake.session.get(null);
    if (cleared.hasToken !== false || "wtjse.jarvis.token.v1" in session) {
      fail("Token handling", "clear token left session storage populated");
    } else if (!logLines.join("\n").includes("token cleared")) {
      fail("Token handling", "clear token was not logged");
    } else {
      printResult("Token handling", "PASS", "token is session-only and clears cleanly");
    }
  } catch (error) {
    fail("Token handling", error.message);
  }

  if (logLines.join("\n").includes(token) || JSON.stringify(await fake.local.get(null)).includes(token)) {
    fail("Token handling", "token leaked into logs or local storage");
  }

  if (strict && skipped.length > 0) {
    failures += skipped.length;
    printResult("Strict mode", "FAIL", skipped.join("; "));
  }

  if (failures > 0) {
    console.error(`Real JARVIS bridge verification: FAIL (${failures} failure${failures === 1 ? "" : "s"})`);
    process.exitCode = 1;
    return;
  }
  const suffixText = skipped.length > 0 ? ` (skipped: ${skipped.join("; ")})` : "";
  console.log(`Real JARVIS bridge verification: PASS${suffixText}`);
}

main().catch((error) => {
  console.error(`Real JARVIS bridge verification: FAIL: ${redact(error.message, process.env.WTJSE_JARVIS_TOKEN ?? "")}`);
  process.exitCode = 1;
});
