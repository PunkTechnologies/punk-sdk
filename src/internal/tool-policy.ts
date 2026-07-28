import type { PolicyVerdict, SideEffectLevel } from "../types";
import type { ChatParams, ChatTool } from "../contracts";
import { MAX_IDENTITY_HEADER_CHARS, MAX_TOOL_CACHE_DIMENSION_CHARS, MAX_TOOL_CACHE_TTL_SECONDS, MAX_TOOL_IDEMPOTENCY_KEY_CHARS } from "./constants";
import { isRecord } from "./validators";

export const TOOL_LEVEL_4 = new Set([
  "delete", "remove", "drop", "pay", "charge", "refund", "purchase", "subscribe",
  "unsubscribe", "transfer", "withdraw", "deposit", "revoke", "grant", "invite",
  "promote", "demote", "admin", "owner", "role", "permission", "permissions",
  "password", "secret", "token", "credential", "credentials", "terminate",
  "destroy", "disable", "deactivate", "suspend", "ban", "cancel", "deploy", "release",
  "rollback",
]);
export const TOOL_LEVEL_3 = new Set([
  "send", "post", "create", "write", "notify", "email", "slack", "ticket",
  "message", "sms", "comment", "reply", "publish", "submit", "approve", "merge",
  "webhook", "alert",
]);
export const TOOL_LEVEL_2 = new Set(["update", "upsert", "tag", "label"]);
export const TOOL_LEVEL_1 = new Set([
  "get", "list", "read", "search", "fetch", "lookup", "query",
]);
export const TOOL_LEVEL_0 = new Set(["format", "parse", "transform", "calc", "calculate"]);

export function toolNameTokens(toolName: string): string[] {
  return toolName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s._\-:/]+/)
    .map((token) => token.toLowerCase())
    .filter(Boolean);
}

export function normalizeSideEffectLevelValue(value: unknown): SideEffectLevel | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4
    ? (value as SideEffectLevel)
    : undefined;
}

export function inferSideEffectLevel(toolName: string): { level: SideEffectLevel; matched: boolean } {
  const tokens = toolNameTokens(toolName);
  if (
    tokens.includes("key") &&
    tokens.some((token) => token === "api" || token === "auth" || token === "secret" || token === "credential")
  ) {
    return { level: 4, matched: true };
  }
  if (tokens.some((token) => TOOL_LEVEL_4.has(token))) return { level: 4, matched: true };
  if (tokens.some((token) => TOOL_LEVEL_3.has(token))) return { level: 3, matched: true };
  if (tokens.some((token) => TOOL_LEVEL_2.has(token))) return { level: 2, matched: true };
  if (tokens.some((token) => TOOL_LEVEL_1.has(token))) return { level: 1, matched: true };
  if (tokens.some((token) => TOOL_LEVEL_0.has(token))) return { level: 0, matched: true };
  return { level: 3, matched: false };
}

export function classifySdkToolSideEffect(toolName: string, declared: unknown): SideEffectLevel {
  const inferred = inferSideEffectLevel(toolName);
  const validDeclared = normalizeSideEffectLevelValue(declared);
  if (validDeclared === undefined) return Math.max(3, inferred.level) as SideEffectLevel;
  return (inferred.matched ? Math.max(validDeclared, inferred.level) : validDeclared) as SideEffectLevel;
}

export function normalizeTtlSeconds(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error("Punk traceTool requires 'ttlSeconds' to be a positive integer when provided");
  }
  if (value > MAX_TOOL_CACHE_TTL_SECONDS) {
    throw new Error(`Punk traceTool requires 'ttlSeconds' to be ${MAX_TOOL_CACHE_TTL_SECONDS} or fewer`);
  }
  return value;
}

export function requireCleanChatToolName(value: unknown, index: number): string {
  if (typeof value !== "string") {
    throw new Error(`Punk chat tool declarations require tools[${index}].function.name to be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`Punk chat tool declarations require tools[${index}].function.name to be non-empty`);
  }
  if (trimmed !== value) {
    throw new Error(`Punk chat tool declarations require tools[${index}].function.name to be trimmed`);
  }
  if (trimmed.length > MAX_IDENTITY_HEADER_CHARS) {
    throw new Error(`Punk chat tool declarations require tools[${index}].function.name to be ${MAX_IDENTITY_HEADER_CHARS} characters or fewer`);
  }
  return trimmed;
}

export function normalizeChatToolTtlSeconds(value: unknown, index: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`Punk chat tool declarations require tools[${index}].function.ttlSeconds to be a positive integer when provided`);
  }
  if (value > MAX_TOOL_CACHE_TTL_SECONDS) {
    throw new Error(`Punk chat tool declarations require tools[${index}].function.ttlSeconds to be ${MAX_TOOL_CACHE_TTL_SECONDS} or fewer`);
  }
  return value;
}

export function normalizeChatToolSideEffectLevel(value: unknown, index: number): SideEffectLevel | undefined {
  if (value === undefined) return undefined;
  const level = normalizeSideEffectLevelValue(value);
  if (level === undefined) {
    throw new Error(`Punk chat tool declarations require tools[${index}].function.sideEffectLevel to be an integer from 0 to 4 when provided`);
  }
  return level;
}

export function normalizeChatTools(tools: ChatParams["tools"]): ChatParams["tools"] {
  if (tools === undefined) return undefined;
  if (!Array.isArray(tools)) {
    throw new Error("Punk chat tool declarations require 'tools' to be an array when provided");
  }
  const seen = new Set<string>();
  return tools.map((tool, index) => {
    if (!isRecord(tool)) {
      throw new Error(`Punk chat tool declarations require tools[${index}] to be an object`);
    }
    if (tool.type !== undefined && tool.type !== "function") {
      throw new Error(`Punk chat tool declarations require tools[${index}].type to be 'function' when provided`);
    }
    const fn = isRecord(tool.function) ? tool.function : tool;
    const name = requireCleanChatToolName(fn.name, index);
    if (seen.has(name)) {
      throw new Error(`Punk chat tool declarations require unique tool names; '${name}' is duplicated`);
    }
    seen.add(name);
    if (fn.parameters !== undefined && !isRecord(fn.parameters)) {
      throw new Error(`Punk chat tool declarations require tools[${index}].function.parameters to be an object when provided`);
    }

    const declaredSideEffectLevel = normalizeChatToolSideEffectLevel(fn.sideEffectLevel ?? tool.sideEffectLevel, index);
    const sideEffectLevel = classifySdkToolSideEffect(name, declaredSideEffectLevel);
    const ttlSeconds = normalizeChatToolTtlSeconds(fn.ttlSeconds ?? tool.ttlSeconds, index);
    const normalizedFunction: NonNullable<ChatTool["function"]> = { ...fn, name };
    normalizedFunction.sideEffectLevel = sideEffectLevel;
    if (ttlSeconds !== undefined) normalizedFunction.ttlSeconds = ttlSeconds;
    const normalized: ChatTool = { ...tool, type: "function", function: normalizedFunction };
    if (tool.sideEffectLevel !== undefined) normalized.sideEffectLevel = sideEffectLevel;
    if (ttlSeconds !== undefined && tool.ttlSeconds !== undefined) normalized.ttlSeconds = ttlSeconds;
    return normalized;
  });
}

export function normalizeChatParams(params: ChatParams): ChatParams {
  const tools = normalizeChatTools(params.tools);
  return tools === undefined ? params : { ...params, tools };
}

export function normalizeGatewayCacheBypass(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new Error("Punk gateway calls require 'cacheBypass' to be a boolean when provided");
  }
  return value;
}

export function normalizeGatewayCacheNoStore(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new Error("Punk gateway calls require 'cacheNoStore' to be a boolean when provided");
  }
  return value;
}

export function gatewayCacheHeaders(bypassRequested: boolean, noStoreRequested: boolean): Record<string, string> {
  if (noStoreRequested) return { "Cache-Control": "no-store" };
  return bypassRequested ? { "X-Punk-Cache-Bypass": "true" } : {};
}

export function cleanOptionalCacheDimension(label: string, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error(`Punk traceTool requires '${label}' to be a string when provided`);
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed !== value ||
    /\s/.test(trimmed) ||
    trimmed.length > MAX_TOOL_CACHE_DIMENSION_CHARS
  ) {
    throw new Error(`Punk traceTool requires '${label}' to be a non-empty trimmed string ${MAX_TOOL_CACHE_DIMENSION_CHARS} characters or fewer`);
  }
  return trimmed;
}

export function requireCleanToolName(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Punk traceTool requires a string tool name");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error("Punk traceTool requires a non-empty tool name");
  }
  if (trimmed.length > MAX_TOOL_CACHE_DIMENSION_CHARS) {
    throw new Error(`Punk traceTool requires a tool name ${MAX_TOOL_CACHE_DIMENSION_CHARS} characters or fewer`);
  }
  if (/\s/.test(trimmed)) {
    throw new Error("Punk traceTool requires a tool name without whitespace");
  }
  return trimmed;
}

export function normalizeToolIdempotencyKey(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error("Punk traceTool idempotencyKey resolver must return a string or undefined");
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value) {
    throw new Error("Punk traceTool idempotencyKey resolver must return a non-empty trimmed string");
  }
  if (value.length > MAX_TOOL_IDEMPOTENCY_KEY_CHARS) {
    throw new Error(`Punk traceTool idempotencyKey resolver must return ${MAX_TOOL_IDEMPOTENCY_KEY_CHARS} characters or fewer`);
  }
  return value;
}

export function toolErrorPayload(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
    };
  }
  return { message: String(err) };
}

export type ToolCacheCheckResult =
  | { hit: true; result: unknown }
  | { hit: false; missReason?: "lookup_failed" };

export function toolCacheHitHasResult(hit: ToolCacheCheckResult): hit is { hit: true; result: unknown } {
  return hit.hit === true && Object.prototype.hasOwnProperty.call(hit, "result") && hit.result !== undefined;
}

export function toolCacheSkippedReason(level: SideEffectLevel, ttlSeconds: number | undefined, subject: string | undefined): string | undefined {
  if (level > 1) return `side_effect_level_${level}`;
  if (ttlSeconds === undefined) return "ttl_not_configured";
  if (subject === undefined) return "subject_not_configured";
  return undefined;
}

export function normalizeTraceDecision(value: unknown): PolicyVerdict | null {
  if (!isRecord(value)) return null;
  const decision = value.decision;
  if (decision !== "allow" && decision !== "deny" && decision !== "approval_required") return null;
  return {
    ...((value as unknown) as Omit<PolicyVerdict, "decision" | "reason">),
    decision,
    reason: typeof value.reason === "string" ? value.reason : "",
  };
}
