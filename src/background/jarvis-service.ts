import {
  buildJarvisPageContext,
  isValidHandoffId,
  JARVIS_BRIDGE_PATHS,
  JARVIS_PROTOCOL_VERSION,
  normalizeJarvisBaseUrl,
  validateChatMessage,
  validateJarvisChatResponse,
  validateJarvisHealthResponse,
  validateJarvisPageContext,
  validateJarvisResearchSources,
  validateJarvisSaarthiHandoffResponse,
  validateJarvisToken,
  validateResearchTopic,
  validateSaarthiHandoffTask,
  type JarvisChatRequest,
  type JarvisChatResponse,
  type JarvisPageContext,
  type JarvisResearchRequest,
  type JarvisSaarthiHandoffRequest,
  type JarvisSaarthiHandoffResponse,
} from "../communication/jarvis-contract";
import type { ExtensionErrorCode } from "../communication/messages";
import { JARVIS_HOST_ORIGINS } from "../security/permissions";
import { normalizeSettings, STORAGE_KEYS } from "../shared/settings";
import type {
  BrowserContextRecord,
  ConnectionState,
  ConnectionStatus,
  JarvisStatusPayload,
} from "../shared/types";
import type {
  BackgroundChromeLike,
  LoggerLike,
  StorageAreaLike,
} from "./lifecycle";

export interface JarvisSessionStorage extends StorageAreaLike {
  remove(keys: string | string[]): Promise<void>;
}

export interface JarvisBackgroundChromeLike
  extends Omit<BackgroundChromeLike, "storage"> {
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
  };
  storage: {
    local: StorageAreaLike;
    session: JarvisSessionStorage;
  };
  fetch?: typeof fetch;
}

export interface JarvisServiceOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  healthTimeoutMs?: number;
  chatTimeoutMs?: number;
}

export class JarvisServiceError extends Error {
  extensionCode: ExtensionErrorCode;
  constructor(extensionCode: ExtensionErrorCode, message: string) {
    super(message);
    this.name = "JarvisServiceError";
    this.extensionCode = extensionCode;
  }
}

export type JarvisSendResult =
  | { ok: true; response: JarvisChatResponse }
  | { ok: false; code: ExtensionErrorCode; error: string };

export type JarvisSaarthiHandoffResult =
  | { ok: true; response: JarvisSaarthiHandoffResponse }
  | { ok: false; code: ExtensionErrorCode; error: string };

export interface JarvisService {
  getStatus(): Promise<JarvisStatusPayload>;
  checkConnection(): Promise<JarvisStatusPayload>;
  saveConnection(input: { baseUrl: string; token?: string }): Promise<JarvisStatusPayload>;
  clearToken(): Promise<JarvisStatusPayload>;
  sendChat(input: {
    conversationId: string;
    message: string;
    context: JarvisPageContext | null;
    extensionVersion: string;
  }): Promise<JarvisSendResult>;
  sendResearch(input: {
    conversationId: string;
    topic: string;
    sources: JarvisPageContext[];
    extensionVersion: string;
  }): Promise<JarvisSendResult>;
  sendSaarthiHandoff(input: {
    handoffId: string;
    task: string;
    extensionVersion: string;
  }): Promise<JarvisSaarthiHandoffResult>;
}

function nowIso(now: () => Date): string {
  return now().toISOString();
}

function makeStatus(
  state: ConnectionState,
  label: string,
  detail: string,
  checkedAt: string | null,
): ConnectionStatus {
  return { provider: "jarvis", state, label, detail, checkedAt };
}

function isCachedConnectionStatus(value: unknown): value is ConnectionStatus {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.provider === "jarvis" &&
    typeof record.state === "string" &&
    typeof record.label === "string" &&
    typeof record.detail === "string" &&
    (record.checkedAt === null || typeof record.checkedAt === "string")
  );
}

function sanitizeServerMessage(raw: unknown, token: string | null): string {
  if (typeof raw !== "string") return "";
  let cleaned = raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, " ")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .trim();
  if (token) {
    cleaned = cleaned.split(token).join("[redacted]");
  }
  return cleaned.length > 300 ? `${cleaned.slice(0, 300)}…` : cleaned;
}

async function readResponseText(response: Response, maxChars: number): Promise<string> {
  const text = await response.text();
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

function parseServerErrorCode(bodyText: string): {
  code: string | null;
  message: string;
} {
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { code: null, message: "" };
    }
    const error = (parsed as Record<string, unknown>).error;
    if (typeof error !== "object" || error === null || Array.isArray(error)) {
      return { code: null, message: "" };
    }
    const errorRecord = error as Record<string, unknown>;
    return {
      code: typeof errorRecord.code === "string" ? errorRecord.code : null,
      message: typeof errorRecord.message === "string" ? errorRecord.message : "",
    };
  } catch {
    return { code: null, message: "" };
  }
}

export function createJarvisService(
  api: JarvisBackgroundChromeLike,
  logger: LoggerLike = console,
  options: JarvisServiceOptions = {},
): JarvisService {
  const fetchImpl = options.fetchImpl ?? api.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const healthTimeoutMs = options.healthTimeoutMs ?? 5000;
  const chatTimeoutMs = options.chatTimeoutMs ?? 120000;

  async function readSettings() {
    const stored = await api.storage.local.get(STORAGE_KEYS.settings);
    return normalizeSettings(stored[STORAGE_KEYS.settings]);
  }

  async function writeSettings(settings: ReturnType<typeof normalizeSettings>) {
    await api.storage.local.set({ [STORAGE_KEYS.settings]: settings });
  }

  async function readToken(): Promise<string | null> {
    try {
      const stored = await api.storage.session.get(STORAGE_KEYS.jarvisToken);
      const token = stored[STORAGE_KEYS.jarvisToken];
      const validated = validateJarvisToken(token);
      return validated.ok ? validated.token : null;
    } catch {
      return null;
    }
  }

  async function localAccessGranted(): Promise<boolean> {
    try {
      return await api.permissions.contains({
        origins: [...JARVIS_HOST_ORIGINS],
      });
    } catch {
      return false;
    }
  }

  async function cacheStatus(status: ConnectionStatus): Promise<void> {
    try {
      await api.storage.session.set({ [STORAGE_KEYS.jarvisStatus]: status });
    } catch {
      // Status caching is best effort; never fail a connection check for it.
    }
  }

  function payload(
    status: ConnectionStatus,
    baseUrl: string | null,
    hasToken: boolean,
    access: boolean,
    autoConnect: boolean,
  ): JarvisStatusPayload {
    return { status, baseUrl, hasToken, localAccessGranted: access, autoConnect };
  }

  function missingConfigurationStatus(
    settings: ReturnType<typeof normalizeSettings>,
    hasToken: boolean,
    access: boolean,
    checkedAt: string | null,
  ): ConnectionStatus | null {
    const baseUrl = settings.jarvis.baseUrl;
    if (!baseUrl) {
      return makeStatus(
        "not_configured",
        "Not configured",
        "Enter the local JARVIS bridge address in Settings.",
        checkedAt,
      );
    }
    if (!normalizeJarvisBaseUrl(baseUrl).ok) {
      return makeStatus(
        "not_configured",
        "Invalid address",
        "Use http://127.0.0.1 or http://localhost in Settings.",
        checkedAt,
      );
    }
    if (!hasToken) {
      return makeStatus(
        "not_configured",
        "Not configured",
        "Add the JARVIS bridge token in Settings.",
        checkedAt,
      );
    }
    if (!access) {
      return makeStatus(
        "not_configured",
        "Permission needed",
        "Grant local JARVIS access in Settings.",
        checkedAt,
      );
    }
    return null;
  }

  async function getStatus(): Promise<JarvisStatusPayload> {
    const settings = await readSettings();
    const hasToken = Boolean(await readToken());
    const access = await localAccessGranted();
    const missing = missingConfigurationStatus(settings, hasToken, access, null);
    if (missing) {
      return payload(missing, settings.jarvis.baseUrl, hasToken, access, settings.jarvis.autoConnect);
    }
    let cached: ConnectionStatus | null = null;
    try {
      const stored = await api.storage.session.get(STORAGE_KEYS.jarvisStatus);
      const value = stored[STORAGE_KEYS.jarvisStatus];
      if (isCachedConnectionStatus(value)) cached = value;
    } catch {
      cached = null;
    }
    const status =
      cached ??
      makeStatus(
        "disconnected",
        "Not checked",
        "Use Check connection to test the local JARVIS bridge.",
        null,
      );
    return payload(status, settings.jarvis.baseUrl, hasToken, access, settings.jarvis.autoConnect);
  }

  async function fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<{ ok: true; response: Response } | { ok: false; timedOut: boolean }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { ...init, signal: controller.signal });
      return { ok: true, response };
    } catch {
      return { ok: false, timedOut: controller.signal.aborted };
    } finally {
      clearTimeout(timer);
    }
  }

  async function checkConnection(): Promise<JarvisStatusPayload> {
    const settings = await readSettings();
    const baseUrl = settings.jarvis.baseUrl;
    const hasToken = Boolean(await readToken());
    const access = await localAccessGranted();
    const checkedAt = nowIso(now);
    const missing = missingConfigurationStatus(settings, hasToken, access, checkedAt);
    if (missing) {
      await cacheStatus(missing);
      logger.info(`[WTJSE] JARVIS connection check: ${missing.state}.`);
      return payload(missing, baseUrl, hasToken, access, settings.jarvis.autoConnect);
    }
    const normalized = normalizeJarvisBaseUrl(baseUrl);
    const token = await readToken();
    if (!normalized.ok || !token) {
      const fallback = makeStatus(
        "not_configured",
        "Not configured",
        "Complete the JARVIS bridge settings first.",
        checkedAt,
      );
      await cacheStatus(fallback);
      return payload(fallback, baseUrl, hasToken, access, settings.jarvis.autoConnect);
    }

    let status: ConnectionStatus;
    const result = await fetchWithTimeout(
      `${normalized.baseUrl}${JARVIS_BRIDGE_PATHS.health}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      },
      healthTimeoutMs,
    );
    if (!result.ok) {
      status = makeStatus(
        "service_unavailable",
        "Service unavailable",
        result.timedOut
          ? "The local JARVIS bridge did not respond in time."
          : "Cannot reach the local JARVIS bridge.",
        checkedAt,
      );
    } else if (result.response.status === 401 || result.response.status === 403) {
      status = makeStatus(
        "authentication_failed",
        "Authentication failed",
        "JARVIS rejected the bridge token.",
        checkedAt,
      );
    } else if (result.response.status === 404) {
      status = makeStatus(
        "service_unavailable",
        "Bridge not available",
        "The JARVIS bridge API was not found at this address.",
        checkedAt,
      );
    } else if (!result.response.ok) {
      const bodyText = await readResponseText(result.response, 20000).catch(() => "");
      const errorInfo = parseServerErrorCode(bodyText);
      if (errorInfo.code === "model_unavailable") {
        status = makeStatus(
          "model_unavailable",
          "Model unavailable",
          sanitizeServerMessage(errorInfo.message, token) || "JARVIS has no model available.",
          checkedAt,
        );
      } else {
        status = makeStatus(
          "service_unavailable",
          "Service unavailable",
          `The JARVIS bridge returned HTTP ${result.response.status}.`,
          checkedAt,
        );
      }
    } else {
      const bodyText = await readResponseText(result.response, 20000).catch(() => "");
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        parsed = null;
      }
      if (!validateJarvisHealthResponse(parsed)) {
        status = makeStatus(
          "service_unavailable",
          "Invalid response",
          "The JARVIS bridge returned an invalid health response.",
          checkedAt,
        );
      } else {
        const model = parsed.model ? sanitizeServerMessage(parsed.model, token) : "";
        status = makeStatus(
          "connected",
          "Connected",
          model ? `Bridge ready (${model}).` : "Local JARVIS bridge is ready.",
          checkedAt,
        );
      }
    }
    await cacheStatus(status);
    logger.info(`[WTJSE] JARVIS connection check: ${status.state}.`);
    return payload(status, normalized.baseUrl, hasToken, access, settings.jarvis.autoConnect);
  }

  async function saveConnection(input: {
    baseUrl: string;
    token?: string;
  }): Promise<JarvisStatusPayload> {
    const normalized = normalizeJarvisBaseUrl(input.baseUrl);
    if (!normalized.ok) {
      throw new JarvisServiceError("JARVIS_INVALID_REQUEST", normalized.error);
    }
    let token: string | null = null;
    if (input.token !== undefined) {
      const validated = validateJarvisToken(input.token);
      if (!validated.ok) {
        throw new JarvisServiceError("JARVIS_INVALID_REQUEST", validated.error);
      }
      token = validated.token;
    }
    const settings = await readSettings();
    const nextSettings = {
      ...settings,
      jarvis: { ...settings.jarvis, baseUrl: normalized.baseUrl },
    };
    await writeSettings(nextSettings);
    if (token !== null) {
      await api.storage.session.set({ [STORAGE_KEYS.jarvisToken]: token });
    }
    logger.info("[WTJSE] JARVIS bridge settings saved.");
    return checkConnection();
  }

  async function clearToken(): Promise<JarvisStatusPayload> {
    await api.storage.session.remove(STORAGE_KEYS.jarvisToken);
    const settings = await readSettings();
    const access = await localAccessGranted();
    const status = makeStatus(
      "not_configured",
      "Not configured",
      "Add the JARVIS bridge token in Settings.",
      null,
    );
    await cacheStatus(status);
    logger.info("[WTJSE] JARVIS bridge token cleared.");
    return payload(status, settings.jarvis.baseUrl, false, access, settings.jarvis.autoConnect);
  }

  async function sendChat(input: {
    conversationId: string;
    message: string;
    context: JarvisPageContext | null;
    extensionVersion: string;
  }): Promise<JarvisSendResult> {
    const message = validateChatMessage(input.message);
    if (!message.ok) {
      return { ok: false, code: "JARVIS_INVALID_REQUEST", error: message.error };
    }
    if (input.context !== null && !validateJarvisPageContext(input.context)) {
      return {
        ok: false,
        code: "JARVIS_INVALID_REQUEST",
        error: "Page context is invalid.",
      };
    }
    const settings = await readSettings();
    const baseUrl = settings.jarvis.baseUrl;
    const token = await readToken();
    const access = await localAccessGranted();
    const missing = missingConfigurationStatus(settings, Boolean(token), access, null);
    if (missing) {
      const code: ExtensionErrorCode =
        missing.label === "Permission needed"
          ? "JARVIS_PERMISSION_REQUIRED"
          : "JARVIS_NOT_CONFIGURED";
      return { ok: false, code, error: missing.detail };
    }
    const normalized = normalizeJarvisBaseUrl(baseUrl);
    if (!normalized.ok || !token) {
      return {
        ok: false,
        code: "JARVIS_NOT_CONFIGURED",
        error: "Complete the JARVIS bridge settings first.",
      };
    }

    const request: JarvisChatRequest = {
      protocolVersion: JARVIS_PROTOCOL_VERSION,
      conversationId: input.conversationId,
      message: message.message,
      context: input.context,
      client: { name: "WTJSE", version: input.extensionVersion },
    };
    const checkedAt = nowIso(now);
    const result = await fetchWithTimeout(
      `${normalized.baseUrl}${JARVIS_BRIDGE_PATHS.chat}`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request),
        cache: "no-store",
      },
      chatTimeoutMs,
    );
    if (!result.ok) {
      const status = makeStatus(
        "service_unavailable",
        "Service unavailable",
        result.timedOut
          ? "The local JARVIS bridge did not respond in time."
          : "Cannot reach the local JARVIS bridge.",
        checkedAt,
      );
      await cacheStatus(status);
      logger.warn(`[WTJSE] JARVIS chat failed: ${result.timedOut ? "timeout" : "network_error"}.`);
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: result.timedOut
          ? "The local JARVIS bridge did not respond in time."
          : "Cannot reach the local JARVIS bridge.",
      };
    }
    const response = result.response;
    if (response.status === 401 || response.status === 403) {
      const status = makeStatus(
        "authentication_failed",
        "Authentication failed",
        "JARVIS rejected the bridge token.",
        checkedAt,
      );
      await cacheStatus(status);
      logger.warn("[WTJSE] JARVIS chat failed: authentication.");
      return {
        ok: false,
        code: "JARVIS_AUTHENTICATION_FAILED",
        error: "JARVIS rejected the bridge token.",
      };
    }
    if (response.status === 404) {
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: "The JARVIS bridge API was not found at this address.",
      };
    }
    if (!response.ok) {
      const bodyText = await readResponseText(response, 50000).catch(() => "");
      const errorInfo = parseServerErrorCode(bodyText);
      const safeMessage = sanitizeServerMessage(errorInfo.message, token);
      if (errorInfo.code === "model_unavailable") {
        const status = makeStatus(
          "model_unavailable",
          "Model unavailable",
          safeMessage || "JARVIS has no model available.",
          checkedAt,
        );
        await cacheStatus(status);
        return {
          ok: false,
          code: "JARVIS_MODEL_UNAVAILABLE",
          error: safeMessage || "JARVIS has no model available.",
        };
      }
      logger.warn(`[WTJSE] JARVIS chat failed: HTTP ${response.status}.`);
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: safeMessage || `The JARVIS bridge returned HTTP ${response.status}.`,
      };
    }
    const bodyText = await readResponseText(response, 100000).catch(() => "");
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      parsed = null;
    }
    const validated = validateJarvisChatResponse(parsed, input.conversationId);
    if (!validated.ok) {
      logger.warn("[WTJSE] JARVIS chat failed: invalid_response.");
      return {
        ok: false,
        code: "JARVIS_INVALID_RESPONSE",
        error: validated.error,
      };
    }
    const status = makeStatus(
      "connected",
      "Connected",
      "Last reply received from the local JARVIS bridge.",
      checkedAt,
    );
    await cacheStatus(status);
    return { ok: true, response: validated.response };
  }

  async function sendResearch(input: {
    conversationId: string;
    topic: string;
    sources: JarvisPageContext[];
    extensionVersion: string;
  }): Promise<JarvisSendResult> {
    const topic = validateResearchTopic(input.topic);
    if (!topic.ok) {
      return { ok: false, code: "JARVIS_INVALID_REQUEST", error: topic.error };
    }
    if (!validateJarvisResearchSources(input.sources)) {
      return {
        ok: false,
        code: "JARVIS_INVALID_REQUEST",
        error: "Research sources are invalid.",
      };
    }
    const settings = await readSettings();
    const baseUrl = settings.jarvis.baseUrl;
    const token = await readToken();
    const access = await localAccessGranted();
    const missing = missingConfigurationStatus(settings, Boolean(token), access, null);
    if (missing) {
      const code: ExtensionErrorCode =
        missing.label === "Permission needed"
          ? "JARVIS_PERMISSION_REQUIRED"
          : "JARVIS_NOT_CONFIGURED";
      return { ok: false, code, error: missing.detail };
    }
    const normalized = normalizeJarvisBaseUrl(baseUrl);
    if (!normalized.ok || !token) {
      return {
        ok: false,
        code: "JARVIS_NOT_CONFIGURED",
        error: "Complete the JARVIS bridge settings first.",
      };
    }

    const request: JarvisResearchRequest = {
      protocolVersion: JARVIS_PROTOCOL_VERSION,
      conversationId: input.conversationId,
      topic: topic.topic,
      sources: input.sources,
      client: { name: "WTJSE", version: input.extensionVersion },
    };
    const checkedAt = nowIso(now);
    const result = await fetchWithTimeout(
      `${normalized.baseUrl}${JARVIS_BRIDGE_PATHS.research}`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request),
        cache: "no-store",
      },
      chatTimeoutMs,
    );
    if (!result.ok) {
      const status = makeStatus(
        "service_unavailable",
        "Service unavailable",
        result.timedOut
          ? "The local JARVIS bridge did not respond in time."
          : "Cannot reach the local JARVIS bridge.",
        checkedAt,
      );
      await cacheStatus(status);
      logger.warn(
        `[WTJSE] JARVIS research failed: ${result.timedOut ? "timeout" : "network_error"}.`,
      );
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: result.timedOut
          ? "The local JARVIS bridge did not respond in time."
          : "Cannot reach the local JARVIS bridge.",
      };
    }
    const response = result.response;
    if (response.status === 401 || response.status === 403) {
      const status = makeStatus(
        "authentication_failed",
        "Authentication failed",
        "JARVIS rejected the bridge token.",
        checkedAt,
      );
      await cacheStatus(status);
      logger.warn("[WTJSE] JARVIS research failed: authentication.");
      return {
        ok: false,
        code: "JARVIS_AUTHENTICATION_FAILED",
        error: "JARVIS rejected the bridge token.",
      };
    }
    if (response.status === 404) {
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: "The JARVIS bridge API was not found at this address.",
      };
    }
    if (!response.ok) {
      const bodyText = await readResponseText(response, 50000).catch(() => "");
      const errorInfo = parseServerErrorCode(bodyText);
      const safeMessage = sanitizeServerMessage(errorInfo.message, token);
      if (errorInfo.code === "model_unavailable") {
        const status = makeStatus(
          "model_unavailable",
          "Model unavailable",
          safeMessage || "JARVIS has no model available.",
          checkedAt,
        );
        await cacheStatus(status);
        return {
          ok: false,
          code: "JARVIS_MODEL_UNAVAILABLE",
          error: safeMessage || "JARVIS has no model available.",
        };
      }
      logger.warn(`[WTJSE] JARVIS research failed: HTTP ${response.status}.`);
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: safeMessage || `The JARVIS bridge returned HTTP ${response.status}.`,
      };
    }
    const bodyText = await readResponseText(response, 100000).catch(() => "");
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      parsed = null;
    }
    const validated = validateJarvisChatResponse(parsed, input.conversationId);
    if (!validated.ok) {
      logger.warn("[WTJSE] JARVIS research failed: invalid_response.");
      return {
        ok: false,
        code: "JARVIS_INVALID_RESPONSE",
        error: validated.error,
      };
    }
    const status = makeStatus(
      "connected",
      "Connected",
      "Last research reply received from the local JARVIS bridge.",
      checkedAt,
    );
    await cacheStatus(status);
    return { ok: true, response: validated.response };
  }

  async function sendSaarthiHandoff(input: {
    handoffId: string;
    task: string;
    extensionVersion: string;
  }): Promise<JarvisSaarthiHandoffResult> {
    if (!isValidHandoffId(input.handoffId)) {
      return {
        ok: false,
        code: "JARVIS_INVALID_REQUEST",
        error: "Invalid handoff id.",
      };
    }
    const task = validateSaarthiHandoffTask(input.task);
    if (!task.ok) {
      return { ok: false, code: "JARVIS_INVALID_REQUEST", error: task.error };
    }
    const settings = await readSettings();
    const baseUrl = settings.jarvis.baseUrl;
    const token = await readToken();
    const access = await localAccessGranted();
    const missing = missingConfigurationStatus(settings, Boolean(token), access, null);
    if (missing) {
      const code: ExtensionErrorCode =
        missing.label === "Permission needed"
          ? "JARVIS_PERMISSION_REQUIRED"
          : "JARVIS_NOT_CONFIGURED";
      return { ok: false, code, error: missing.detail };
    }
    const normalized = normalizeJarvisBaseUrl(baseUrl);
    if (!normalized.ok || !token) {
      return {
        ok: false,
        code: "JARVIS_NOT_CONFIGURED",
        error: "Complete the JARVIS bridge settings first.",
      };
    }

    const request: JarvisSaarthiHandoffRequest = {
      protocolVersion: JARVIS_PROTOCOL_VERSION,
      handoffId: input.handoffId,
      task: task.task,
      client: { name: "WTJSE", version: input.extensionVersion },
    };
    const checkedAt = nowIso(now);
    const result = await fetchWithTimeout(
      `${normalized.baseUrl}${JARVIS_BRIDGE_PATHS.saarthiHandoff}`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request),
        cache: "no-store",
      },
      chatTimeoutMs,
    );
    if (!result.ok) {
      const status = makeStatus(
        "service_unavailable",
        "Service unavailable",
        result.timedOut
          ? "The local JARVIS bridge did not respond in time."
          : "Cannot reach the local JARVIS bridge.",
        checkedAt,
      );
      await cacheStatus(status);
      logger.warn(
        `[WTJSE] JARVIS Saarthi handoff failed: ${result.timedOut ? "timeout" : "network_error"}.`,
      );
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: result.timedOut
          ? "The local JARVIS bridge did not respond in time."
          : "Cannot reach the local JARVIS bridge.",
      };
    }
    const response = result.response;
    if (response.status === 401 || response.status === 403) {
      const status = makeStatus(
        "authentication_failed",
        "Authentication failed",
        "JARVIS rejected the bridge token.",
        checkedAt,
      );
      await cacheStatus(status);
      logger.warn("[WTJSE] JARVIS Saarthi handoff failed: authentication.");
      return {
        ok: false,
        code: "JARVIS_AUTHENTICATION_FAILED",
        error: "JARVIS rejected the bridge token.",
      };
    }
    if (response.status === 404) {
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: "The JARVIS bridge API was not found at this address.",
      };
    }
    if (!response.ok) {
      const bodyText = await readResponseText(response, 50000).catch(() => "");
      const errorInfo = parseServerErrorCode(bodyText);
      const safeMessage = sanitizeServerMessage(errorInfo.message, token);
      if (errorInfo.code === "model_unavailable") {
        const status = makeStatus(
          "model_unavailable",
          "Model unavailable",
          safeMessage || "JARVIS has no model available.",
          checkedAt,
        );
        await cacheStatus(status);
        return {
          ok: false,
          code: "JARVIS_MODEL_UNAVAILABLE",
          error: safeMessage || "JARVIS has no model available.",
        };
      }
      logger.warn(`[WTJSE] JARVIS Saarthi handoff failed: HTTP ${response.status}.`);
      return {
        ok: false,
        code: "JARVIS_UNAVAILABLE",
        error: safeMessage || `The JARVIS bridge returned HTTP ${response.status}.`,
      };
    }
    const bodyText = await readResponseText(response, 100000).catch(() => "");
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      parsed = null;
    }
    const validated = validateJarvisSaarthiHandoffResponse(
      parsed,
      input.handoffId,
    );
    if (!validated.ok) {
      logger.warn("[WTJSE] JARVIS Saarthi handoff failed: invalid_response.");
      return {
        ok: false,
        code: "JARVIS_INVALID_RESPONSE",
        error: validated.error,
      };
    }
    const status = makeStatus(
      "connected",
      "Connected",
      "Last Saarthi handoff reply received from the local JARVIS bridge.",
      checkedAt,
    );
    await cacheStatus(status);
    return { ok: true, response: validated.response };
  }

  return {
    getStatus,
    checkConnection,
    saveConnection,
    clearToken,
    sendChat,
    sendResearch,
    sendSaarthiHandoff,
  };
}

export function pageContextForJarvis(
  record: BrowserContextRecord,
): JarvisPageContext | null {
  return buildJarvisPageContext(record);
}
