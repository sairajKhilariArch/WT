import { isBrowserContextRecord } from "../context/context-record";
import {
  PAGE_TEXT_MAX_CHARS,
  PAGE_TITLE_MAX_CHARS,
  SELECTION_MAX_CHARS,
  sanitizePageText,
  sanitizeReplyText,
  sanitizeText,
  sanitizeUrl,
} from "../security/privacy-filter";
import type { BrowserContextRecord } from "../shared/types";

/**
 * Proposed WTJSE -> local JARVIS bridge contract, protocol version 1.
 *
 * JARVIS commit 11e6bf8 has no browser-facing local API. This contract is the
 * boundary WTJSE implements against; a matching JARVIS-side bridge must be
 * added to JARVIS separately. WTJSE never calls an LLM provider directly and
 * never talks to Saarthi Studio.
 */
export const JARVIS_PROTOCOL_VERSION = 1 as const;
export const DEFAULT_JARVIS_BASE_URL = "http://127.0.0.1:8765";
export const JARVIS_BRIDGE_PATHS = {
  health: "/api/wt/v1/health",
  chat: "/api/wt/v1/chat",
  research: "/api/wt/v1/research",
  saarthiHandoff: "/api/wt/v1/saarthi-handoff",
} as const;

export const JARVIS_TOKEN_MAX_CHARS = 4096;
export const JARVIS_MESSAGE_MAX_CHARS = 4000;
export const JARVIS_RESEARCH_TOPIC_MAX_CHARS = 2000;
export const JARVIS_RESEARCH_MAX_SOURCES = 3;
export const JARVIS_SAARTHI_TASK_MAX_CHARS = 5000;
export const JARVIS_REPLY_MAX_CHARS = 16000;
export const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export type JarvisFailureCode =
  | "not_configured"
  | "permission_required"
  | "authentication_failed"
  | "service_unavailable"
  | "model_unavailable"
  | "invalid_response"
  | "timeout"
  | "network_error"
  | "invalid_request";

export interface JarvisPageContext {
  pageTitle: string;
  url: string;
  selectionText: string | null;
  pageText: string | null;
}

export interface JarvisChatRequest {
  protocolVersion: typeof JARVIS_PROTOCOL_VERSION;
  conversationId: string;
  message: string;
  context: JarvisPageContext | null;
  client: {
    name: "WTJSE";
    version: string;
  };
}

export interface JarvisResearchRequest {
  protocolVersion: typeof JARVIS_PROTOCOL_VERSION;
  conversationId: string;
  topic: string;
  sources: JarvisPageContext[];
  client: {
    name: "WTJSE";
    version: string;
  };
}

export interface JarvisSaarthiHandoffRequest {
  protocolVersion: typeof JARVIS_PROTOCOL_VERSION;
  handoffId: string;
  task: string;
  client: {
    name: "WTJSE";
    version: string;
  };
}

export interface JarvisChatResponse {
  protocolVersion: typeof JARVIS_PROTOCOL_VERSION;
  conversationId: string;
  reply: string;
  createdAt: string;
}

export interface JarvisSaarthiHandoffResponse {
  protocolVersion: typeof JARVIS_PROTOCOL_VERSION;
  handoffId: string;
  accepted: boolean;
  reply: string;
  createdAt: string;
}

export interface JarvisHealthResponse {
  protocolVersion: typeof JARVIS_PROTOCOL_VERSION;
  service: "jarvis";
  status: "ok";
  model: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  required: readonly string[] = allowed,
): boolean {
  const keys = Object.keys(value);
  return (
    keys.every((key) => allowed.includes(key)) &&
    required.every((key) => Object.hasOwn(value, key))
  );
}

/**
 * Accepts only plain HTTP loopback origins. No credentials, paths, queries or
 * fragments are accepted. The returned value is a normalized origin without a
 * trailing slash.
 */
export function normalizeJarvisBaseUrl(
  value: unknown,
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "Enter the local JARVIS bridge address." };
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) {
    return { ok: false, error: "Enter a valid local JARVIS bridge address." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "The JARVIS bridge address is not a valid URL." };
  }
  if (parsed.protocol !== "http:") {
    return {
      ok: false,
      error: "Use an http:// loopback address for the local JARVIS bridge.",
    };
  }
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    return {
      ok: false,
      error: "The JARVIS bridge must run on 127.0.0.1 or localhost.",
    };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Do not put credentials in the bridge address." };
  }
  if ((parsed.pathname !== "/" && parsed.pathname !== "") || parsed.search || parsed.hash) {
    return {
      ok: false,
      error: "Use only the origin, with no path, query or fragment.",
    };
  }
  if (!parsed.port) {
    return {
      ok: false,
      error: "Include the local bridge port, for example http://127.0.0.1:8765.",
    };
  }
  return { ok: true, baseUrl: parsed.origin };
}

export function validateJarvisToken(
  value: unknown,
): { ok: true; token: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "Enter the JARVIS bridge token." };
  }
  if (!value || value.length > JARVIS_TOKEN_MAX_CHARS) {
    return { ok: false, error: "The JARVIS bridge token has an invalid length." };
  }
  if (!/^[\x21-\x7e]+$/.test(value)) {
    return {
      ok: false,
      error: "The JARVIS bridge token must use printable characters without spaces.",
    };
  }
  return { ok: true, token: value };
}

export function validateChatMessage(
  value: unknown,
): { ok: true; message: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "Enter a message for JARVIS." };
  }
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .trim();
  if (!cleaned) {
    return { ok: false, error: "Enter a message for JARVIS." };
  }
  if (cleaned.length > JARVIS_MESSAGE_MAX_CHARS) {
    return {
      ok: false,
      error: `Messages are limited to ${JARVIS_MESSAGE_MAX_CHARS} characters.`,
    };
  }
  return { ok: true, message: cleaned };
}

export function validateResearchTopic(
  value: unknown,
): { ok: true; topic: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "Enter a research topic." };
  }
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .trim();
  if (!cleaned) {
    return { ok: false, error: "Enter a research topic." };
  }
  if (cleaned.length > JARVIS_RESEARCH_TOPIC_MAX_CHARS) {
    return {
      ok: false,
      error: `Research topics are limited to ${JARVIS_RESEARCH_TOPIC_MAX_CHARS} characters.`,
    };
  }
  return { ok: true, topic: cleaned };
}

export function validateSaarthiHandoffTask(
  value: unknown,
): { ok: true; task: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "Enter a development task for JARVIS." };
  }
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .trim();
  if (!cleaned) {
    return { ok: false, error: "Enter a development task for JARVIS." };
  }
  if (cleaned.length > JARVIS_SAARTHI_TASK_MAX_CHARS) {
    return {
      ok: false,
      error: `Development tasks are limited to ${JARVIS_SAARTHI_TASK_MAX_CHARS} characters.`,
    };
  }
  return { ok: true, task: cleaned };
}

export function isValidConversationId(value: unknown): value is string {
  return typeof value === "string" && CONVERSATION_ID_PATTERN.test(value);
}

export function isValidHandoffId(value: unknown): value is string {
  return typeof value === "string" && CONVERSATION_ID_PATTERN.test(value);
}

export function buildJarvisPageContext(
  record: BrowserContextRecord,
): JarvisPageContext | null {
  if (!isBrowserContextRecord(record)) return null;
  const url = sanitizeUrl(record.url);
  if (!url) return null;
  return {
    pageTitle: sanitizeText(record.pageTitle || record.tab.title, PAGE_TITLE_MAX_CHARS),
    url,
    selectionText:
      typeof record.selectionText === "string"
        ? sanitizeText(record.selectionText, SELECTION_MAX_CHARS) || null
        : null,
    pageText:
      typeof record.pageText === "string"
        ? sanitizePageText(record.pageText, PAGE_TEXT_MAX_CHARS) || null
        : null,
  };
}

export function validateJarvisPageContext(
  value: unknown,
): value is JarvisPageContext {
  if (!isRecord(value)) return false;
  if (!hasExactKeys(value, ["pageTitle", "url", "selectionText", "pageText"])) {
    return false;
  }
  if (
    typeof value.pageTitle !== "string" ||
    value.pageTitle.length > PAGE_TITLE_MAX_CHARS
  ) {
    return false;
  }
  if (typeof value.url !== "string" || !sanitizeUrl(value.url)) return false;
  if (
    value.selectionText !== null &&
    (typeof value.selectionText !== "string" ||
      value.selectionText.length > SELECTION_MAX_CHARS)
  ) {
    return false;
  }
  if (
    value.pageText !== null &&
    (typeof value.pageText !== "string" ||
      value.pageText.length > PAGE_TEXT_MAX_CHARS)
  ) {
    return false;
  }
  return true;
}

export function validateJarvisResearchSources(
  value: unknown,
): value is JarvisPageContext[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= JARVIS_RESEARCH_MAX_SOURCES &&
    value.every(validateJarvisPageContext)
  );
}

export function validateJarvisHealthResponse(
  value: unknown,
): value is JarvisHealthResponse {
  if (!isRecord(value)) return false;
  if (!hasExactKeys(value, ["protocolVersion", "service", "status", "model"])) {
    return false;
  }
  return (
    value.protocolVersion === JARVIS_PROTOCOL_VERSION &&
    value.service === "jarvis" &&
    value.status === "ok" &&
    (value.model === null ||
      (typeof value.model === "string" && value.model.length <= 200))
  );
}

export function validateJarvisChatResponse(
  value: unknown,
  expectedConversationId: string,
): { ok: true; response: JarvisChatResponse } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: "JARVIS returned an invalid chat response." };
  }
  if (!hasExactKeys(value, ["protocolVersion", "conversationId", "reply", "createdAt"])) {
    return { ok: false, error: "JARVIS returned an invalid chat response." };
  }
  if (value.protocolVersion !== JARVIS_PROTOCOL_VERSION) {
    return { ok: false, error: "JARVIS returned an unsupported protocol version." };
  }
  if (
    !isValidConversationId(value.conversationId) ||
    value.conversationId !== expectedConversationId
  ) {
    return { ok: false, error: "JARVIS returned a mismatched conversation id." };
  }
  if (typeof value.reply !== "string") {
    return { ok: false, error: "JARVIS returned an invalid reply." };
  }
  const reply = sanitizeReplyText(value.reply, JARVIS_REPLY_MAX_CHARS);
  if (!reply) {
    return { ok: false, error: "JARVIS returned an empty reply." };
  }
  if (typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt))) {
    return { ok: false, error: "JARVIS returned an invalid timestamp." };
  }
  return {
    ok: true,
    response: {
      protocolVersion: JARVIS_PROTOCOL_VERSION,
      conversationId: value.conversationId,
      reply,
      createdAt: value.createdAt,
    },
  };
}

export function validateJarvisSaarthiHandoffResponse(
  value: unknown,
  expectedHandoffId: string,
): { ok: true; response: JarvisSaarthiHandoffResponse } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: "JARVIS returned an invalid handoff response." };
  }
  if (
    !hasExactKeys(value, [
      "protocolVersion",
      "handoffId",
      "accepted",
      "reply",
      "createdAt",
    ])
  ) {
    return { ok: false, error: "JARVIS returned an invalid handoff response." };
  }
  if (value.protocolVersion !== JARVIS_PROTOCOL_VERSION) {
    return { ok: false, error: "JARVIS returned an unsupported protocol version." };
  }
  if (
    !isValidHandoffId(value.handoffId) ||
    value.handoffId !== expectedHandoffId
  ) {
    return { ok: false, error: "JARVIS returned a mismatched handoff id." };
  }
  if (typeof value.accepted !== "boolean") {
    return { ok: false, error: "JARVIS returned an invalid handoff status." };
  }
  if (typeof value.reply !== "string") {
    return { ok: false, error: "JARVIS returned an invalid handoff reply." };
  }
  const reply = sanitizeReplyText(value.reply, JARVIS_REPLY_MAX_CHARS);
  if (!reply) {
    return { ok: false, error: "JARVIS returned an empty handoff reply." };
  }
  if (typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt))) {
    return { ok: false, error: "JARVIS returned an invalid timestamp." };
  }
  return {
    ok: true,
    response: {
      protocolVersion: JARVIS_PROTOCOL_VERSION,
      handoffId: value.handoffId,
      accepted: value.accepted,
      reply,
      createdAt: value.createdAt,
    },
  };
}
