// Local mock JARVIS bridge for WTJSE development and verification.
//
// Implements the proposed WTJSE -> JARVIS bridge contract v1 documented in
// docs/JARVIS_BRIDGE_CONTRACT.md:
//   GET  /api/wt/v1/health
//   POST /api/wt/v1/chat
//   POST /api/wt/v1/research
//   POST /api/wt/v1/saarthi-handoff
//
// It listens only on 127.0.0.1 and requires a bearer token. It is a test
// double, not JARVIS: it has no AI, no model calls, no persistence and no
// connection to Saarthi Studio. The research endpoint is a mock stand-in for
// JARVIS-owned research orchestration. The Saarthi handoff endpoint only
// records that JARVIS prepared a handoff; it never submits a Saarthi task.
//
// Usage:
//   bun run mock:jarvis
// Optional environment variables:
//   WTJSE_MOCK_JARVIS_PORT   (default 8765)
//   WTJSE_MOCK_JARVIS_TOKEN  (default random per run)
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROTOCOL_VERSION = 1;
const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const LOOPBACK_HOST = "127.0.0.1";
const MAX_BODY_BYTES = 256 * 1024;

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value, allowed) {
  const keys = Object.keys(value);
  return keys.length === allowed.length && keys.every((key) => allowed.includes(key));
}

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(payload);
}

function sendError(response, status, code, message) {
  sendJson(response, status, { error: { code, message } });
}

function validateToken(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 4096 &&
    /^[\x21-\x7e]+$/.test(value)
  );
}

function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    request.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(Object.assign(new Error("Body too large."), { status: 413, code: "payload_too_large" }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        rejectBody(Object.assign(new Error("Body is not valid JSON."), { status: 400, code: "invalid_json" }));
      }
    });
    request.on("error", () => {
      rejectBody(Object.assign(new Error("Request stream failed."), { status: 400, code: "bad_request" }));
    });
  });
}

function validatePageContextShape(context) {
  if (!isRecord(context) || !hasExactKeys(context, ["pageTitle", "url", "selectionText", "pageText"])) {
    return "Invalid page context.";
  }
  const { pageTitle, url, selectionText, pageText } = context;
  if (typeof pageTitle !== "string" || pageTitle.length > 300) {
    return "Invalid page title.";
  }
  if (typeof url !== "string" || !/^https?:\/\//.test(url) || url.length > 2048) {
    return "Invalid page url.";
  }
  if (selectionText !== null && (typeof selectionText !== "string" || selectionText.length > 2000)) {
    return "Invalid selection text.";
  }
  if (pageText !== null && (typeof pageText !== "string" || pageText.length > 8000)) {
    return "Invalid page text.";
  }
  return null;
}

function validateSaarthiHandoffBody(body) {
  if (!isRecord(body)) return "Body must be an object.";
  const allowed = ["protocolVersion", "handoffId", "task", "client"];
  if (!hasExactKeys(body, allowed)) {
    return "Body has an invalid shape.";
  }
  if (body.protocolVersion !== PROTOCOL_VERSION) {
    return "Unsupported protocol version.";
  }
  if (
    typeof body.handoffId !== "string" ||
    !CONVERSATION_ID_PATTERN.test(body.handoffId)
  ) {
    return "Invalid handoff id.";
  }
  if (
    typeof body.task !== "string" ||
    !body.task.trim() ||
    body.task.length > 5000
  ) {
    return "Invalid development task.";
  }
  if (
    !isRecord(body.client) ||
    !hasExactKeys(body.client, ["name", "version"]) ||
    body.client.name !== "WTJSE" ||
    typeof body.client.version !== "string" ||
    !body.client.version ||
    body.client.version.length > 32
  ) {
    return "Invalid client metadata.";
  }
  return null;
}

function validateResearchBody(body) {
  if (!isRecord(body)) return "Body must be an object.";
  const allowed = ["protocolVersion", "conversationId", "topic", "sources", "client"];
  if (!hasExactKeys(body, allowed)) {
    return "Body has an invalid shape.";
  }
  if (body.protocolVersion !== PROTOCOL_VERSION) {
    return "Unsupported protocol version.";
  }
  if (
    typeof body.conversationId !== "string" ||
    !CONVERSATION_ID_PATTERN.test(body.conversationId)
  ) {
    return "Invalid conversation id.";
  }
  if (
    typeof body.topic !== "string" ||
    !body.topic.trim() ||
    body.topic.length > 2000
  ) {
    return "Invalid research topic.";
  }
  if (
    !isRecord(body.client) ||
    !hasExactKeys(body.client, ["name", "version"]) ||
    body.client.name !== "WTJSE" ||
    typeof body.client.version !== "string" ||
    !body.client.version ||
    body.client.version.length > 32
  ) {
    return "Invalid client metadata.";
  }
  if (!Array.isArray(body.sources) || body.sources.length < 1 || body.sources.length > 3) {
    return "Invalid research sources.";
  }
  for (const source of body.sources) {
    const invalid = validatePageContextShape(source);
    if (invalid) return "Invalid research source.";
  }
  return null;
}

function validateChatBody(body) {
  if (!isRecord(body)) return "Body must be an object.";
  const allowed = ["protocolVersion", "conversationId", "message", "context", "client"];
  if (!hasExactKeys(body, allowed)) {
    return "Body has an invalid shape.";
  }
  if (body.protocolVersion !== PROTOCOL_VERSION) {
    return "Unsupported protocol version.";
  }
  if (
    typeof body.conversationId !== "string" ||
    !CONVERSATION_ID_PATTERN.test(body.conversationId)
  ) {
    return "Invalid conversation id.";
  }
  if (
    typeof body.message !== "string" ||
    !body.message.trim() ||
    body.message.length > 4000
  ) {
    return "Invalid message.";
  }
  if (
    !isRecord(body.client) ||
    !hasExactKeys(body.client, ["name", "version"]) ||
    body.client.name !== "WTJSE" ||
    typeof body.client.version !== "string" ||
    !body.client.version ||
    body.client.version.length > 32
  ) {
    return "Invalid client metadata.";
  }
  if (body.context !== null) {
    if (!isRecord(body.context) || !hasExactKeys(body.context, ["pageTitle", "url", "selectionText", "pageText"])) {
      return "Invalid page context.";
    }
    const { pageTitle, url, selectionText, pageText } = body.context;
    if (typeof pageTitle !== "string" || pageTitle.length > 300) {
      return "Invalid page title.";
    }
    if (typeof url !== "string" || !/^https?:\/\//.test(url) || url.length > 2048) {
      return "Invalid page url.";
    }
    if (selectionText !== null && (typeof selectionText !== "string" || selectionText.length > 2000)) {
      return "Invalid selection text.";
    }
    if (pageText !== null && (typeof pageText !== "string" || pageText.length > 8000)) {
      return "Invalid page text.";
    }
  }
  return null;
}

/**
 * Starts the mock bridge. Port 0 selects an ephemeral loopback port.
 * Returns the base URL, token and recorded request metadata. Request bodies
 * and tokens are never logged or stored in the request summaries.
 */
export function createMockJarvisBridge(options = {}) {
  const token =
    options.token ?? `wtjse-mock-${randomBytes(12).toString("hex")}`;
  if (!validateToken(token)) {
    throw new Error("Mock JARVIS token must be printable without spaces.");
  }
  const model =
    typeof options.model === "string" && options.model.length <= 120
      ? options.model
      : "wtjse-mock-model";
  const requests = [];
  let started = false;

  const server = createServer(async (request, response) => {
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", `http://${LOOPBACK_HOST}`);
    const recordBase = {
      method,
      path: url.pathname,
      authorized: false,
      status: 0,
    };
    const finish = (status, body, extra = {}) => {
      requests.push({ ...recordBase, status, ...extra });
      if (requests.length > 100) requests.shift();
      sendJson(response, status, body);
    };
    if (url.search || url.hash) {
      finish(400, { error: { code: "invalid_request", message: "Query strings are not supported." } });
      return;
    }
    const authorization = request.headers.authorization;
    const expected = `Bearer ${token}`;
    if (typeof authorization !== "string" || authorization !== expected) {
      requests.push({ ...recordBase, status: 401 });
      if (requests.length > 100) requests.shift();
      sendError(response, 401, "authentication_failed", "Missing or invalid bearer token.");
      return;
    }
    recordBase.authorized = true;

    if (url.pathname === "/api/wt/v1/health") {
      if (method !== "GET") {
        finish(405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      finish(200, {
        protocolVersion: PROTOCOL_VERSION,
        service: "jarvis",
        status: "ok",
        model,
      });
      return;
    }

    if (url.pathname === "/api/wt/v1/chat") {
      if (method !== "POST") {
        finish(405, { error: { code: "method_not_allowed", message: "Use POST." } });
        return;
      }
      const contentType = request.headers["content-type"] ?? "";
      if (typeof contentType !== "string" || !contentType.toLowerCase().startsWith("application/json")) {
        finish(415, { error: { code: "unsupported_media_type", message: "Use application/json." } });
        return;
      }
      let body;
      try {
        body = await readJsonBody(request);
      } catch (error) {
        finish(error.status ?? 400, {
          error: { code: error.code ?? "bad_request", message: error.message },
        });
        return;
      }
      const invalid = validateChatBody(body);
      if (invalid) {
        finish(400, { error: { code: "invalid_request", message: invalid } });
        return;
      }
      const contextSummary = body.context
        ? {
            url: body.context.url,
            pageTitle: body.context.pageTitle,
            pageTextLength: typeof body.context.pageText === "string" ? body.context.pageText.length : 0,
            hasSelection: typeof body.context.selectionText === "string" && body.context.selectionText.length > 0,
          }
        : null;
      const reply = body.context
        ? "Mock JARVIS reply with page context."
        : "Mock JARVIS reply.";
      finish(
        200,
        {
          protocolVersion: PROTOCOL_VERSION,
          conversationId: body.conversationId,
          reply,
          createdAt: new Date().toISOString(),
        },
        {
          conversationId: body.conversationId,
          messageLength: body.message.length,
          context: contextSummary,
        },
      );
      return;
    }

    if (url.pathname === "/api/wt/v1/research") {
      if (method !== "POST") {
        finish(405, { error: { code: "method_not_allowed", message: "Use POST." } });
        return;
      }
      const contentType = request.headers["content-type"] ?? "";
      if (typeof contentType !== "string" || !contentType.toLowerCase().startsWith("application/json")) {
        finish(415, { error: { code: "unsupported_media_type", message: "Use application/json." } });
        return;
      }
      let body;
      try {
        body = await readJsonBody(request);
      } catch (error) {
        finish(error.status ?? 400, {
          error: { code: error.code ?? "bad_request", message: error.message },
        });
        return;
      }
      const invalid = validateResearchBody(body);
      if (invalid) {
        finish(400, { error: { code: "invalid_request", message: invalid } });
        return;
      }
      const sourceSummaries = body.sources.map((source) => ({
        url: source.url,
        pageTitle: source.pageTitle,
        pageTextLength: typeof source.pageText === "string" ? source.pageText.length : 0,
        hasSelection: typeof source.selectionText === "string" && source.selectionText.length > 0,
      }));
      const reply = `Mock JARVIS research reply from ${body.sources.length} source${body.sources.length === 1 ? "" : "s"}.`;
      finish(
        200,
        {
          protocolVersion: PROTOCOL_VERSION,
          conversationId: body.conversationId,
          reply,
          createdAt: new Date().toISOString(),
        },
        {
          conversationId: body.conversationId,
          topicLength: body.topic.length,
          sourceCount: body.sources.length,
          sources: sourceSummaries,
        },
      );
      return;
    }

    if (url.pathname === "/api/wt/v1/saarthi-handoff") {
      if (method !== "POST") {
        finish(405, { error: { code: "method_not_allowed", message: "Use POST." } });
        return;
      }
      const contentType = request.headers["content-type"] ?? "";
      if (typeof contentType !== "string" || !contentType.toLowerCase().startsWith("application/json")) {
        finish(415, { error: { code: "unsupported_media_type", message: "Use application/json." } });
        return;
      }
      let body;
      try {
        body = await readJsonBody(request);
      } catch (error) {
        finish(error.status ?? 400, {
          error: { code: error.code ?? "bad_request", message: error.message },
        });
        return;
      }
      const invalid = validateSaarthiHandoffBody(body);
      if (invalid) {
        finish(400, { error: { code: "invalid_request", message: invalid } });
        return;
      }
      finish(
        200,
        {
          protocolVersion: PROTOCOL_VERSION,
          handoffId: body.handoffId,
          accepted: true,
          reply: "Mock JARVIS handoff prepared for Saarthi Studio. No Saarthi task was submitted.",
          createdAt: new Date().toISOString(),
        },
        {
          handoffId: body.handoffId,
          accepted: true,
          taskLength: body.task.length,
        },
      );
      return;
    }

    finish(404, { error: { code: "not_found", message: "Unknown bridge endpoint." } });
  });

  return {
    token,
    model,
    requests,
    get url() {
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Mock bridge is not listening.");
      }
      return `http://${LOOPBACK_HOST}:${address.port}`;
    },
    async start(port = options.port ?? 0) {
      if (started) return this.url;
      await new Promise((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(port, LOOPBACK_HOST, () => {
          server.off("error", rejectListen);
          resolveListen();
        });
      });
      started = true;
      return this.url;
    },
    async close() {
      if (!started) return;
      started = false;
      await new Promise((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

async function runStandalone() {
  const portRaw = process.env.WTJSE_MOCK_JARVIS_PORT ?? "8765";
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error("WTJSE_MOCK_JARVIS_PORT must be a port number.");
    process.exitCode = 1;
    return;
  }
  const token = process.env.WTJSE_MOCK_JARVIS_TOKEN ?? undefined;
  const bridge = createMockJarvisBridge({ port, token });
  try {
    const url = await bridge.start(port);
    console.log(`WTJSE mock JARVIS bridge listening on ${url}`);
    console.log(`Paste this session token in WTJSE Settings: ${bridge.token}`);
    console.log("Press Ctrl+C to stop.");
  } catch (error) {
    console.error(
      `Could not start mock JARVIS bridge on ${LOOPBACK_HOST}:${port}: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    process.exitCode = 1;
    return;
  }
  const stop = () => {
    void bridge.close().then(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  void runStandalone();
}
