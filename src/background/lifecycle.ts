import {
  createExtensionErrorResponse,
  isValidRequestId,
  isTrustedExtensionSender,
  PROTOCOL_VERSION,
  EXTENSION_MESSAGE_SOURCE,
  validateExtensionMessage,
  type ExtensionRequest,
  type ExtensionResponse,
  type MessageSenderLike,
} from "../communication/messages";
import { cloneDefaultSettings, STORAGE_KEYS } from "../shared/settings";
import type {
  InstallReason,
  LifecycleEvent,
  LifecycleState,
} from "../shared/types";

const MAX_RECENT_EVENTS = 20;

export interface StorageAreaLike {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface StorageLike {
  local: StorageAreaLike;
  session?: StorageAreaLike;
}

export interface RuntimeLike {
  id?: string;
  lastError?: { message?: string };
  getManifest(): { version: string };
  onInstalled: {
    addListener(
      listener: (details: { reason: string; previousVersion?: string }) => void,
    ): void;
  };
  onStartup: {
    addListener(listener: () => void): void;
  };
  onMessage: {
    addListener(
      listener: (
        message: unknown,
        sender: MessageSenderLike,
        sendResponse: (response?: unknown) => void,
      ) => boolean | void,
    ): void;
  };
}

export interface BackgroundChromeLike {
  runtime: RuntimeLike;
  storage: StorageLike;
}

export interface LoggerLike {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export type ExtraMessageHandler = (
  message: ExtensionRequest,
) => Promise<ExtensionResponse | null>;

export interface LifecycleController {
  initialize(): Promise<void>;
  handleInstalled(details: {
    reason: string;
    previousVersion?: string;
  }): Promise<void>;
  handleStartup(): Promise<void>;
  handleMessage(
    rawMessage: unknown,
    sender: MessageSenderLike,
  ): Promise<ExtensionResponse>;
  recordError(error: unknown): Promise<void>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeReason(reason: string): InstallReason {
  switch (reason) {
    case "install":
    case "update":
    case "chrome_update":
    case "shared_module_update":
      return reason;
    default:
      return "unknown";
  }
}

function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown lifecycle error";
  return raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, " ")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /(token|password|passwd|secret|api[_-]?key|authorization)\s*[:=]\s*\S+/gi,
      "$1=[redacted]",
    )
    .trim()
    .slice(0, 200);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function manifestVersion(api: BackgroundChromeLike): string {
  try {
    const version = api.runtime.getManifest().version;
    return typeof version === "string" && version ? version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function emptyState(version: string): LifecycleState {
  return {
    schemaVersion: 1,
    installId: newId(),
    installedAt: null,
    updatedAt: null,
    lastInstalledReason: null,
    lastStartedAt: null,
    workerStartedAt: null,
    workerStarts: 0,
    version,
    lastError: null,
    recentEvents: [],
  };
}

function readStoredState(
  raw: unknown,
  version: string,
): LifecycleState {
  if (!isRecord(raw) || raw.schemaVersion !== 1) {
    return emptyState(version);
  }
  const recentEvents = Array.isArray(raw.recentEvents)
    ? raw.recentEvents
        .filter(
          (event): event is LifecycleEvent =>
            isRecord(event) &&
            typeof event.at === "string" &&
            typeof event.type === "string" &&
            typeof event.detail === "string",
        )
        .slice(-MAX_RECENT_EVENTS)
    : [];
  return {
    schemaVersion: 1,
    installId:
      typeof raw.installId === "string" && raw.installId
        ? raw.installId
        : newId(),
    installedAt: typeof raw.installedAt === "string" ? raw.installedAt : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    lastInstalledReason:
      typeof raw.lastInstalledReason === "string"
        ? normalizeReason(raw.lastInstalledReason)
        : null,
    lastStartedAt:
      typeof raw.lastStartedAt === "string" ? raw.lastStartedAt : null,
    workerStartedAt:
      typeof raw.workerStartedAt === "string" ? raw.workerStartedAt : null,
    workerStarts:
      typeof raw.workerStarts === "number" && Number.isFinite(raw.workerStarts)
        ? Math.max(0, Math.floor(raw.workerStarts))
        : 0,
    version: typeof raw.version === "string" ? raw.version : version,
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
    recentEvents,
  };
}

function appendEvent(
  state: LifecycleState,
  event: LifecycleEvent,
): LifecycleState {
  return {
    ...state,
    recentEvents: [
      ...state.recentEvents.slice(-(MAX_RECENT_EVENTS - 1)),
      event,
    ],
  };
}

function extractRequestId(raw: unknown): string {
  if (isRecord(raw) && isValidRequestId(raw.requestId)) {
    return raw.requestId;
  }
  return "";
}

/**
 * Creates a lifecycle controller. State is always read from and written to
 * chrome.storage.local, so suspending and restarting the service worker does
 * not lose lifecycle information. The in-memory queue only serializes writes
 * during one worker lifetime.
 */
export function createLifecycleController(
  api: BackgroundChromeLike,
  logger: LoggerLike = console,
  extraHandler?: ExtraMessageHandler,
): LifecycleController {
  let tail: Promise<void> = Promise.resolve();

  function enqueue(task: () => Promise<void>): Promise<void> {
    const next = tail.then(task, task);
    tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function logInfo(message: string): void {
    logger.info(`[WTJSE] ${message}`);
  }

  function logWarn(message: string): void {
    logger.warn(`[WTJSE] ${message}`);
  }

  function logError(message: string): void {
    logger.error(`[WTJSE] ${message}`);
  }

  async function readState(): Promise<LifecycleState> {
    const version = manifestVersion(api);
    const stored = await api.storage.local.get(STORAGE_KEYS.lifecycle);
    return readStoredState(stored[STORAGE_KEYS.lifecycle], version);
  }

  async function writeState(state: LifecycleState): Promise<void> {
    await api.storage.local.set({ [STORAGE_KEYS.lifecycle]: state });
  }

  async function ensureDefaultSettings(): Promise<void> {
    const stored = await api.storage.local.get(STORAGE_KEYS.settings);
    const existing = stored[STORAGE_KEYS.settings];
    if (!isRecord(existing) || existing.schemaVersion !== 1) {
      await api.storage.local.set({
        [STORAGE_KEYS.settings]: cloneDefaultSettings(),
      });
    }
  }

  async function recordWorkerStart(): Promise<void> {
    await enqueue(async () => {
      const now = nowIso();
      const current = await readState();
      const next = appendEvent(
        {
          ...current,
          version: manifestVersion(api),
          workerStartedAt: now,
          workerStarts: current.workerStarts + 1,
        },
        {
          at: now,
          type: "worker_started",
          detail: "Service worker started.",
        },
      );
      await writeState(next);
      logInfo(`service worker started (start ${next.workerStarts}).`);
    });
  }

  async function handleInstalled(details: {
    reason: string;
    previousVersion?: string;
  }): Promise<void> {
    await enqueue(async () => {
      const now = nowIso();
      const version = manifestVersion(api);
      const reason = normalizeReason(details.reason);
      const current = await readState();
      let next: LifecycleState = {
        ...current,
        version,
        lastInstalledReason: reason,
        installedAt:
          reason === "install" ? now : (current.installedAt ?? now),
        updatedAt: reason === "update" ? now : current.updatedAt,
      };
      next = appendEvent(next, {
        at: now,
        type: reason === "install" ? "installed" : "updated",
        detail:
          reason === "install"
            ? "Extension installed."
            : `Extension lifecycle event: ${reason}.`,
      });
      await writeState(next);
      await ensureDefaultSettings();
      logInfo(
        reason === "install"
          ? `extension installed (version ${version}).`
          : `extension lifecycle event: ${reason} (version ${version}).`,
      );
    });
  }

  async function handleStartup(): Promise<void> {
    await enqueue(async () => {
      const now = nowIso();
      const current = await readState();
      const next = appendEvent(
        {
          ...current,
          version: manifestVersion(api),
          lastStartedAt: now,
          workerStartedAt: now,
        },
        {
          at: now,
          type: "startup",
          detail: "Browser startup event.",
        },
      );
      await writeState(next);
      await ensureDefaultSettings();
      logInfo("browser startup event handled.");
    });
  }

  async function handleMessage(
    rawMessage: unknown,
    sender: MessageSenderLike,
  ): Promise<ExtensionResponse> {
    if (!isTrustedExtensionSender(sender, api.runtime.id)) {
      logWarn("rejected a message from an untrusted sender.");
      return createExtensionErrorResponse(
        extractRequestId(rawMessage),
        "UNTRUSTED_SENDER",
        "Message sender is not a trusted WTJSE extension page.",
      );
    }

    const validated = validateExtensionMessage(rawMessage);
    if (!validated.ok) {
      logWarn("rejected an invalid extension message.");
      return createExtensionErrorResponse(
        extractRequestId(rawMessage),
        "INVALID_MESSAGE",
        validated.error,
      );
    }

    const message = validated.message;
    if (message.type === "PING") {
      const state = await readState();
      logInfo("handled PING.");
      return {
        source: EXTENSION_MESSAGE_SOURCE,
        protocolVersion: PROTOCOL_VERSION,
        requestId: message.requestId,
        ok: true,
        type: "PONG",
        data: {
          extensionVersion: manifestVersion(api),
          workerStartedAt: state.workerStartedAt,
        },
      };
    }

    if (message.type === "GET_LIFECYCLE_STATUS") {
      const state = await readState();
      logInfo("handled GET_LIFECYCLE_STATUS.");
      return {
        source: EXTENSION_MESSAGE_SOURCE,
        protocolVersion: PROTOCOL_VERSION,
        requestId: message.requestId,
        ok: true,
        type: "LIFECYCLE_STATUS",
        data: state,
      };
    }

    if (extraHandler) {
      const extraResponse = await extraHandler(message);
      if (extraResponse) {
        return extraResponse;
      }
    }

    return createExtensionErrorResponse(
      extractRequestId(rawMessage),
      "UNSUPPORTED_MESSAGE",
      "Unsupported extension message type.",
    );
  }

  async function recordError(error: unknown): Promise<void> {
    const detail = safeErrorMessage(error) || "Unknown lifecycle error";
    logError(`error recorded: ${detail}`);
    try {
      await enqueue(async () => {
        const now = nowIso();
        const current = await readState();
        const next = appendEvent(
          { ...current, lastError: detail },
          { at: now, type: "error", detail },
        );
        await writeState(next);
      });
    } catch {
      logError("could not persist lifecycle error state.");
    }
  }

  async function initialize(): Promise<void> {
    api.runtime.onInstalled.addListener((details) => {
      void handleInstalled(details).catch((error: unknown) => {
        logError(`install handler failed: ${safeErrorMessage(error)}`);
      });
    });
    api.runtime.onStartup.addListener(() => {
      void handleStartup().catch((error: unknown) => {
        logError(`startup handler failed: ${safeErrorMessage(error)}`);
      });
    });
    api.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (typeof sendResponse !== "function") {
        return false;
      }
      void handleMessage(message, sender)
        .then((response) => sendResponse(response))
        .catch((error: unknown) => {
          logError(`message handler failed: ${safeErrorMessage(error)}`);
          sendResponse(
            createExtensionErrorResponse(
              extractRequestId(message),
              "INTERNAL_ERROR",
              "Internal extension error.",
            ),
          );
        });
      return true;
    });
    await recordWorkerStart();
  }

  return {
    initialize,
    handleInstalled,
    handleStartup,
    handleMessage,
    recordError,
  };
}
