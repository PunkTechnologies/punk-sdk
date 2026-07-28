import type { Artifact, ArtifactEvaluation, McpServerRecord, Pattern, PromotionGateStatus, RouteExplanation, Run, SavingsSummary, SideEffectRecord, TraceEvent } from "../types";
import type { ArtifactDetail, CacheStats, EvidencePacket, GatewayModel, LearningReport, PunkReceipt, RunDetail, RunListPage, WebActResult, WebFetchResult, WebSessionOpenResult, WebSessionSummary } from "../contracts";

export function malformedChatResponse(method: string, path: string, reason: string): Error {
  return new Error(`Punk API ${method} ${path} returned malformed chat response: ${reason}`);
}
export function malformedApiResponse(method: string, path: string, reason: string): Error {
  return new Error(`Punk API ${method} ${path} returned malformed response: ${reason}`);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function requireArrayProperty<T>(
  value: unknown,
  key: string,
  method: string,
  path: string,
): T[] {
  if (!isRecord(value) || !Array.isArray(value[key])) {
    throw malformedApiResponse(method, path, `missing ${key} array`);
  }
  return value[key] as T[];
}

export function requireObjectProperty<T>(
  value: unknown,
  key: string,
  method: string,
  path: string,
): T {
  if (!isRecord(value) || !isRecord(value[key])) {
    throw malformedApiResponse(method, path, `missing ${key} object`);
  }
  return value[key] as T;
}

export function requireWebFetchResult(value: unknown, method: string, path: string): WebFetchResult {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (!isRecord(value.som)) throw malformedApiResponse(method, path, "missing som object");
  if (typeof value.source !== "string" || value.source.length === 0) {
    throw malformedApiResponse(method, path, "missing source string");
  }
  if (typeof value.url !== "string" || value.url.length === 0) {
    throw malformedApiResponse(method, path, "missing url string");
  }
  if (typeof value.requestedUrl !== "string" || value.requestedUrl.length === 0) {
    throw malformedApiResponse(method, path, "missing requestedUrl string");
  }
  if (typeof value.cached !== "boolean") {
    throw malformedApiResponse(method, path, "missing cached boolean");
  }
  if (typeof value.context !== "string") {
    throw malformedApiResponse(method, path, "missing context string");
  }
  for (const key of ["htmlBytes", "somBytes", "tokensSavedEstimate"] as const) {
    if (typeof value[key] !== "number" || !Number.isFinite(value[key])) {
      throw malformedApiResponse(method, path, `missing finite ${key}`);
    }
  }
  return value as unknown as WebFetchResult;
}

export function requireWebSessionOpenResult(value: unknown, method: string, path: string): WebSessionOpenResult {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (typeof value.sessionId !== "string" || value.sessionId.length === 0) {
    throw malformedApiResponse(method, path, "missing sessionId string");
  }
  if (!isRecord(value.som)) throw malformedApiResponse(method, path, "missing som object");
  if (typeof value.source !== "string" || value.source.length === 0) {
    throw malformedApiResponse(method, path, "missing source string");
  }
  if (typeof value.context !== "string") {
    throw malformedApiResponse(method, path, "missing context string");
  }
  const session = requireWebSessionSummary(value.session, method, path, "session");
  if (session.id !== value.sessionId) {
    throw malformedApiResponse(method, path, "session.id does not match sessionId");
  }
  return value as unknown as WebSessionOpenResult;
}

export function requireWebActResult(
  value: unknown,
  method: string,
  path: string,
  expectedSessionId?: string,
): WebActResult {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (!isRecord(value.result)) throw malformedApiResponse(method, path, "missing result object");
  requireWebActionResult(value.result, method, path);
  if (!isRecord(value.som)) throw malformedApiResponse(method, path, "missing som object");
  if (value.diff !== undefined && !isRecord(value.diff)) {
    throw malformedApiResponse(method, path, "diff must be an object when present");
  }
  const session = requireWebSessionSummary(value.session, method, path, "session");
  if (typeof value.context !== "string") {
    throw malformedApiResponse(method, path, "missing context string");
  }
  if (expectedSessionId !== undefined && session.id !== expectedSessionId) {
    throw malformedApiResponse(method, path, "session.id does not match requested session");
  }
  return value as unknown as WebActResult;
}

export function requireWebActionResult(value: Record<string, unknown>, method: string, path: string): void {
  if (typeof value.ok !== "boolean") {
    throw malformedApiResponse(method, path, "result.ok must be boolean");
  }
  if (typeof value.action !== "string" || !["click", "type", "select", "submit"].includes(value.action)) {
    throw malformedApiResponse(method, path, "result.action must be click|type|select|submit");
  }
  if (typeof value.target !== "string" || value.target.length === 0) {
    throw malformedApiResponse(method, path, "result.target must be a non-empty string");
  }
  if (typeof value.url !== "string" || value.url.length === 0) {
    throw malformedApiResponse(method, path, "result.url must be a non-empty string");
  }
  if (value.resolved !== undefined && typeof value.resolved !== "string") {
    throw malformedApiResponse(method, path, "result.resolved must be a string when present");
  }
  if (value.navigated !== undefined && typeof value.navigated !== "boolean") {
    throw malformedApiResponse(method, path, "result.navigated must be boolean when present");
  }
  if (value.requestedUrl !== undefined && typeof value.requestedUrl !== "string") {
    throw malformedApiResponse(method, path, "result.requestedUrl must be a string when present");
  }
  if (value.error !== undefined && typeof value.error !== "string") {
    throw malformedApiResponse(method, path, "result.error must be a string when present");
  }
  if (value.posted !== undefined) {
    if (!isRecord(value.posted)) {
      throw malformedApiResponse(method, path, "result.posted must be an object when present");
    }
    for (const [key, postedValue] of Object.entries(value.posted)) {
      if (typeof postedValue !== "string") {
        throw malformedApiResponse(method, path, `result.posted.${key} must be a string`);
      }
    }
  }
}

export function requireWebSessionSummary(
  value: unknown,
  method: string,
  path: string,
  label: string,
): WebSessionSummary {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `missing ${label} object`);
  if (typeof value.id !== "string" || value.id.length === 0) {
    throw malformedApiResponse(method, path, `${label}.id must be a non-empty string`);
  }
  if (typeof value.url !== "string" || value.url.length === 0) {
    throw malformedApiResponse(method, path, `${label}.url must be a non-empty string`);
  }
  if (typeof value.source !== "string" || value.source.length === 0) {
    throw malformedApiResponse(method, path, `${label}.source must be a non-empty string`);
  }
  if (typeof value.openedAt !== "number" || !Number.isFinite(value.openedAt)) {
    throw malformedApiResponse(method, path, `${label}.openedAt must be finite`);
  }
  if (typeof value.ageMs !== "number" || !Number.isFinite(value.ageMs) || value.ageMs < 0) {
    throw malformedApiResponse(method, path, `${label}.ageMs must be a non-negative finite number`);
  }
  return value as unknown as WebSessionSummary;
}

export function requireWebSessionsListResult(
  value: unknown,
  method: string,
  path: string,
): { sessions: WebSessionSummary[] } {
  const sessions = requireArrayProperty<Record<string, unknown>>(value, "sessions", method, path);
  for (let i = 0; i < sessions.length; i++) {
    requireWebSessionSummary(sessions[i]!, method, path, `sessions[${i}]`);
  }
  return value as { sessions: WebSessionSummary[] };
}

export function requireOkResult(value: unknown, method: string, path: string): { ok: true } {
  if (!isRecord(value) || value.ok !== true) {
    throw malformedApiResponse(method, path, "missing ok true");
  }
  return { ok: true };
}

export function requireToolCacheCheckResult(value: unknown, method: string, path: string): { hit: boolean; result?: unknown } {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (value.hit === false) return { hit: false };
  if (value.hit !== true) throw malformedApiResponse(method, path, "hit must be boolean");
  if (!Object.prototype.hasOwnProperty.call(value, "result") || value.result === undefined) {
    throw malformedApiResponse(method, path, "hit result is missing");
  }
  return { hit: true, result: value.result };
}

export function requireToolCacheStoreResult(
  value: unknown,
  method: string,
  path: string,
): { stored: boolean } {
  requireOkResult(value, method, path);
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (value.stored === undefined) return { stored: true };
  if (typeof value.stored !== "boolean") {
    throw malformedApiResponse(method, path, "stored must be boolean when present");
  }
  return { stored: value.stored };
}

export function requireNonNegativeIntegerProperty(
  value: Record<string, unknown>,
  key: string,
  method: string,
  path: string,
  label = key,
): number {
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    throw malformedApiResponse(method, path, `${label} must be a non-negative integer`);
  }
  return raw;
}

export function requireNonEmptyStringProperty(
  value: Record<string, unknown>,
  key: string,
  method: string,
  path: string,
  label = key,
): string {
  const raw = value[key];
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw malformedApiResponse(method, path, `${label} must be a non-empty string`);
  }
  return raw;
}

export function requireTrimmedNonEmptyStringProperty(
  value: Record<string, unknown>,
  key: string,
  method: string,
  path: string,
  label = key,
): string {
  const raw = requireNonEmptyStringProperty(value, key, method, path, label);
  if (raw !== raw.trim()) {
    throw malformedApiResponse(method, path, `${label} must not have leading or trailing whitespace`);
  }
  return raw;
}

const MAX_GATEWAY_MODELS = 256;
const MAX_GATEWAY_MODEL_FIELD_CHARS = 160;

export function requireGatewayModels(value: unknown, method: string, path: string): GatewayModel[] {
  if (!isRecord(value) || value.object !== "list") {
    throw malformedApiResponse(method, path, "object must be list");
  }
  const rows = requireArrayProperty<unknown>(value, "data", method, path);
  if (rows.length === 0) {
    throw malformedApiResponse(method, path, "data must include at least one model");
  }
  if (rows.length > MAX_GATEWAY_MODELS) {
    throw malformedApiResponse(method, path, `data must include at most ${MAX_GATEWAY_MODELS} models`);
  }

  const ids = new Set<string>();
  return rows.map((row, index) => {
    const label = `data[${index}]`;
    if (!isRecord(row)) throw malformedApiResponse(method, path, `${label} must be an object`);
    const id = requireTrimmedNonEmptyStringProperty(row, "id", method, path, `${label}.id`);
    const ownedBy = requireTrimmedNonEmptyStringProperty(row, "owned_by", method, path, `${label}.owned_by`);
    if (id.length > MAX_GATEWAY_MODEL_FIELD_CHARS) {
      throw malformedApiResponse(method, path, `${label}.id must be ${MAX_GATEWAY_MODEL_FIELD_CHARS} characters or fewer`);
    }
    if (ownedBy.length > MAX_GATEWAY_MODEL_FIELD_CHARS) {
      throw malformedApiResponse(method, path, `${label}.owned_by must be ${MAX_GATEWAY_MODEL_FIELD_CHARS} characters or fewer`);
    }
    if (row.object !== "model") {
      throw malformedApiResponse(method, path, `${label}.object must be model`);
    }
    const created = requireNonNegativeIntegerProperty(row, "created", method, path, `${label}.created`);
    if (ids.has(id)) throw malformedApiResponse(method, path, `${label}.id duplicates '${id}'`);
    ids.add(id);
    return { id, object: "model", created, owned_by: ownedBy };
  });
}

export function requireFiniteNonNegativeNumberProperty(
  value: Record<string, unknown>,
  key: string,
  method: string,
  path: string,
  label = key,
): number {
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    throw malformedApiResponse(method, path, `${label} must be a non-negative finite number`);
  }
  return raw;
}

export function requireOptionalFiniteNonNegativeNumberProperty(
  value: Record<string, unknown>,
  key: string,
  method: string,
  path: string,
  label = key,
): void {
  if (value[key] === undefined) return;
  requireFiniteNonNegativeNumberProperty(value, key, method, path, label);
}

export function requireUnitRateProperty(
  value: Record<string, unknown>,
  key: string,
  method: string,
  path: string,
  label = key,
): number {
  const raw = requireFiniteNonNegativeNumberProperty(value, key, method, path, label);
  if (raw > 1) {
    throw malformedApiResponse(method, path, `${label} must be between 0 and 1`);
  }
  return raw;
}

export function requireSavingsSummary(value: unknown, method: string, path: string): SavingsSummary {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  requireNonEmptyStringProperty(value, "tenantId", method, path);
  for (const key of ["totalRuns", "liveRuns", "optimizedRuns", "blockedRuns", "cacheHits", "artifactHits", "somTokensSaved"] as const) {
    requireNonNegativeIntegerProperty(value, key, method, path);
  }
  const failedRuns = value.failedRuns === undefined
    ? 0
    : requireNonNegativeIntegerProperty(value, "failedRuns", method, path);
  const runningRuns = value.runningRuns === undefined
    ? 0
    : requireNonNegativeIntegerProperty(value, "runningRuns", method, path);
  const unknownRuns = value.unknownRuns === undefined
    ? 0
    : requireNonNegativeIntegerProperty(value, "unknownRuns", method, path);
  const unknownStatusRuns = value.unknownStatusRuns === undefined
    ? 0
    : requireNonNegativeIntegerProperty(value, "unknownStatusRuns", method, path);
  for (const key of ["totalCostUsd", "totalSavedUsd", "ghostSavedUsd", "totalSavedMs"] as const) {
    requireFiniteNonNegativeNumberProperty(value, key, method, path);
  }
  requireUnitRateProperty(value, "cacheHitRate", method, path);
  requireUnitRateProperty(value, "artifactHitRate", method, path);
  const totalRuns = value.totalRuns as number;
  const accountedRuns = (value.liveRuns as number) + (value.optimizedRuns as number) +
    (value.blockedRuns as number) + failedRuns + runningRuns + unknownRuns + unknownStatusRuns;
  if (accountedRuns !== totalRuns) {
    throw malformedApiResponse(method, path, "run counters must add up to totalRuns");
  }
  if ((value.cacheHits as number) > (value.optimizedRuns as number)) {
    throw malformedApiResponse(method, path, "cacheHits cannot exceed optimizedRuns");
  }
  if ((value.artifactHits as number) > (value.optimizedRuns as number)) {
    throw malformedApiResponse(method, path, "artifactHits cannot exceed optimizedRuns");
  }
  return { ...value, failedRuns, runningRuns, unknownRuns, unknownStatusRuns } as unknown as SavingsSummary;
}

export const RUN_STATUSES = new Set(["running", "completed", "failed", "blocked"]);
const RUN_LIST_ROUTES = new Set([
  "live", "exact_cache", "semantic_cache", "tool_cache", "som_cache", "plan_cache",
  "artifact", "hybrid_artifact", "model_substitution", "chorus", "blocked", "unknown", "all",
]);
const RUN_LIST_STATUSES = new Set([...RUN_STATUSES, "unknown", "all"]);
export const PATTERN_STATES = new Set(["observed", "candidate", "watchlisted", "synthesizing", "replay_tested", "shadowing", "promoted", "negative", "retired"]);
export const TASK_CLASSES = new Set(["deterministic", "schema_deterministic", "semantic", "preference", "open_ended", "high_risk"]);
export const ARTIFACT_STATES = new Set(["candidate", "replay_failed", "replay_passed", "shadowing", "shadow_failed", "approved", "promoted", "canary", "stable", "degraded", "quarantined", "retired"]);
export const ARTIFACT_TYPES = new Set(["static_response", "template", "deterministic_transform", "ruleset_classifier", "tool_plan", "web_extraction", "hybrid"]);

export function requireRunRecord(value: unknown, method: string, path: string, label = "run"): Run {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `missing ${label} object`);
  for (const key of ["id", "tenantId", "appId", "requestHash"] as const) {
    requireTrimmedNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  const status = requireNonEmptyStringProperty(value, "status", method, path, `${label}.status`);
  if (!RUN_STATUSES.has(status)) {
    throw malformedApiResponse(method, path, `${label}.status must be running|completed|failed|blocked`);
  }
  for (const key of ["inputTokens", "outputTokens"] as const) {
    requireNonNegativeIntegerProperty(value, key, method, path, `${label}.${key}`);
  }
  for (const key of ["costUsd", "savedUsd", "latencyMs", "startedAt"] as const) {
    requireFiniteNonNegativeNumberProperty(value, key, method, path, `${label}.${key}`);
  }
  requireOptionalFiniteNonNegativeNumberProperty(value, "ghostSavedUsd", method, path, `${label}.ghostSavedUsd`);
  requireOptionalFiniteNonNegativeNumberProperty(value, "completedAt", method, path, `${label}.completedAt`);
  if (value.route !== undefined) {
    if (typeof value.route !== "string" || value.route.trim().length === 0) {
      throw malformedApiResponse(method, path, `${label}.route must be a non-empty string when present`);
    }
    if (value.route !== value.route.trim()) {
      throw malformedApiResponse(method, path, `${label}.route must not have leading or trailing whitespace`);
    }
  }
  return value as unknown as Run;
}

function requireNullableNonNegativeInteger(
  value: unknown,
  method: string,
  path: string,
  label: string,
): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw malformedApiResponse(method, path, `${label} must be a non-negative integer or null`);
  }
  return value;
}

function requireCountMap(
  value: unknown,
  method: string,
  path: string,
  label: string,
): Record<string, number> {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `${label} must be an object`);
  for (const [key, count] of Object.entries(value)) {
    if (!key.trim() || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      throw malformedApiResponse(method, path, `${label} must contain non-negative integer counts`);
    }
  }
  return value as Record<string, number>;
}

export function requireRunListPage(value: unknown, method: string, path: string): RunListPage {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  const runs = requireArrayProperty<unknown>(value, "runs", method, path);
  runs.forEach((run, index) => requireRunRecord(run, method, path, `runs[${index}]`));

  const window = requireObjectProperty<Record<string, unknown>>(value, "window", method, path);
  for (const key of ["limit", "offset", "shown", "total", "start", "end"] as const) {
    requireNonNegativeIntegerProperty(window, key, method, path, `window.${key}`);
  }
  if (window.limit === 0 || (window.limit as number) > 500) {
    throw malformedApiResponse(method, path, "window.limit must be between 1 and 500");
  }
  if (window.shown !== runs.length) {
    throw malformedApiResponse(method, path, `window.shown ${window.shown} does not match the ${runs.length} returned runs`);
  }
  if ((window.shown as number) > (window.limit as number) || (window.shown as number) > (window.total as number)) {
    throw malformedApiResponse(method, path, "window.shown exceeds its limit or total");
  }
  const expectedStart = runs.length > 0 ? (window.offset as number) + 1 : 0;
  const expectedEnd = runs.length > 0 ? (window.offset as number) + runs.length : 0;
  if (window.start !== expectedStart || window.end !== expectedEnd) {
    throw malformedApiResponse(method, path, "window start/end do not match the returned run positions");
  }
  const previousOffset = requireNullableNonNegativeInteger(window.previousOffset, method, path, "window.previousOffset");
  const nextOffset = requireNullableNonNegativeInteger(window.nextOffset, method, path, "window.nextOffset");
  if (typeof window.hasMore !== "boolean") {
    throw malformedApiResponse(method, path, "window.hasMore must be boolean");
  }
  if (window.hasMore !== ((window.end as number) < (window.total as number))) {
    throw malformedApiResponse(method, path, "window.hasMore does not match window.end and window.total");
  }
  if ((window.hasMore && (nextOffset === null || nextOffset <= (window.offset as number))) ||
      (!window.hasMore && nextOffset !== null)) {
    throw malformedApiResponse(method, path, "window.nextOffset does not match window.hasMore");
  }
  if (previousOffset !== null && previousOffset >= (window.offset as number)) {
    throw malformedApiResponse(method, path, "window.previousOffset must precede window.offset");
  }
  if (typeof window.route !== "string" || !RUN_LIST_ROUTES.has(window.route)) {
    throw malformedApiResponse(method, path, "window.route must be a known route filter");
  }
  if (typeof window.status !== "string" || !RUN_LIST_STATUSES.has(window.status)) {
    throw malformedApiResponse(method, path, "window.status must be a known status filter");
  }
  for (const key of ["provider", "model"] as const) {
    if (window[key] !== null &&
        (typeof window[key] !== "string" || !window[key].trim() || window[key] !== window[key].trim())) {
      throw malformedApiResponse(method, path, `window.${key} must be a non-empty string or null`);
    }
  }
  if (window.since !== null &&
      (typeof window.since !== "number" || !Number.isSafeInteger(window.since) || window.since <= 0)) {
    throw malformedApiResponse(method, path, "window.since must be a positive integer or null");
  }
  if (window.requestedOffset !== undefined) {
    requireNonNegativeIntegerProperty(window, "requestedOffset", method, path, "window.requestedOffset");
  }

  const facets = requireObjectProperty<Record<string, unknown>>(value, "facets", method, path);
  requireNonNegativeIntegerProperty(facets, "totalRuns", method, path, "facets.totalRuns");
  requireCountMap(facets.routes, method, path, "facets.routes");
  requireCountMap(facets.statuses, method, path, "facets.statuses");
  return value as unknown as RunListPage;
}

export function requireTraceEventRecord(value: unknown, method: string, path: string, label: string): TraceEvent {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `${label} must be an object`);
  for (const key of ["id", "runId", "tenantId", "type"] as const) {
    requireTrimmedNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  requireFiniteNonNegativeNumberProperty(value, "ts", method, path, `${label}.ts`);
  if (!isRecord(value.payload)) {
    throw malformedApiResponse(method, path, `${label}.payload must be an object`);
  }
  return value as unknown as TraceEvent;
}

export function requireSideEffectRecord(value: unknown, method: string, path: string, label: string): SideEffectRecord {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `${label} must be an object`);
  for (const key of ["id", "runId", "tenantId", "toolName", "status"] as const) {
    requireNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  const level = requireNonNegativeIntegerProperty(value, "level", method, path, `${label}.level`);
  if (level > 4) throw malformedApiResponse(method, path, `${label}.level must be between 0 and 4`);
  requireFiniteNonNegativeNumberProperty(value, "createdAt", method, path, `${label}.createdAt`);
  return value as unknown as SideEffectRecord;
}

export function requirePatternRecord(value: unknown, method: string, path: string, label = "pattern"): Pattern {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `missing ${label} object`);
  for (const key of ["id", "tenantId", "appId", "fingerprint"] as const) {
    requireTrimmedNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  for (const key of ["name", "state", "taskClass"] as const) {
    requireNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  if (!PATTERN_STATES.has(String(value.state))) {
    throw malformedApiResponse(method, path, `${label}.state is not a known pattern state`);
  }
  if (!TASK_CLASSES.has(String(value.taskClass))) {
    throw malformedApiResponse(method, path, `${label}.taskClass is not a known task class`);
  }
  const riskLevel = requireNonNegativeIntegerProperty(value, "riskLevel", method, path, `${label}.riskLevel`);
  if (riskLevel > 4) throw malformedApiResponse(method, path, `${label}.riskLevel must be between 0 and 4`);
  for (const key of ["runCount"] as const) {
    requireNonNegativeIntegerProperty(value, key, method, path, `${label}.${key}`);
  }
  for (const key of ["totalCostUsd", "avgCostUsd", "avgLatencyMs", "stabilityScore", "optimizableScore", "createdAt", "updatedAt"] as const) {
    requireFiniteNonNegativeNumberProperty(value, key, method, path, `${label}.${key}`);
  }
  for (const key of ["stabilityScore", "optimizableScore"] as const) {
    if ((value[key] as number) > 1) throw malformedApiResponse(method, path, `${label}.${key} must be between 0 and 1`);
  }
  if (!Array.isArray(value.exampleRunIds) || value.exampleRunIds.some((id) => typeof id !== "string" || id.length === 0)) {
    throw malformedApiResponse(method, path, `${label}.exampleRunIds must be a string array`);
  }
  return value as unknown as Pattern;
}

export function requireRunDetailResult(value: unknown, method: string, path: string): RunDetail {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  requireRunRecord(value.run, method, path);
  const events = requireArrayProperty<unknown>(value, "events", method, path);
  events.forEach((event, index) => requireTraceEventRecord(event, method, path, `events[${index}]`));
  const sideEffects = requireArrayProperty<unknown>(value, "sideEffects", method, path);
  sideEffects.forEach((sideEffect, index) => requireSideEffectRecord(sideEffect, method, path, `sideEffects[${index}]`));
  return value as unknown as RunDetail;
}

export function requireRouteExplanationResult(
  value: unknown,
  method: string,
  path: string,
): RouteExplanation | null {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (value.routeExplanation === null) return null;
  if (!isRecord(value.routeExplanation)) {
    throw malformedApiResponse(method, path, "routeExplanation must be an object or null");
  }
  return value.routeExplanation as unknown as RouteExplanation;
}

export function requireArtifactRecord(value: unknown, method: string, path: string, label = "artifact"): Artifact {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `missing ${label} object`);
  for (const key of ["id", "tenantId", "patternId"] as const) {
    requireTrimmedNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  for (const key of ["state", "type"] as const) {
    requireNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  if (!ARTIFACT_STATES.has(String(value.state))) {
    throw malformedApiResponse(method, path, `${label}.state is not a known artifact state`);
  }
  if (!ARTIFACT_TYPES.has(String(value.type))) {
    throw malformedApiResponse(method, path, `${label}.type is not a known artifact type`);
  }
  if (!isRecord(value.representation)) throw malformedApiResponse(method, path, `${label}.representation must be an object`);
  if (!isRecord(value.provenance)) throw malformedApiResponse(method, path, `${label}.provenance must be an object`);
  requireNonNegativeIntegerProperty(value, "version", method, path, `${label}.version`);
  const sideEffectLevel = requireNonNegativeIntegerProperty(value, "sideEffectLevel", method, path, `${label}.sideEffectLevel`);
  if (sideEffectLevel > 4) throw malformedApiResponse(method, path, `${label}.sideEffectLevel must be between 0 and 4`);
  for (const key of ["replayPasses", "replayFails", "shadowPasses", "shadowFails", "livePasses", "liveFails"] as const) {
    requireNonNegativeIntegerProperty(value, key, method, path, `${label}.${key}`);
  }
  for (const key of ["alpha", "beta", "confidence", "estCostUsd", "estLatencyMs", "createdAt"] as const) {
    requireFiniteNonNegativeNumberProperty(value, key, method, path, `${label}.${key}`);
  }
  if ((value.confidence as number) > 1) throw malformedApiResponse(method, path, `${label}.confidence must be between 0 and 1`);
  requireOptionalFiniteNonNegativeNumberProperty(value, "promotedAt", method, path, `${label}.promotedAt`);
  requireOptionalFiniteNonNegativeNumberProperty(value, "lastEvaluatedAt", method, path, `${label}.lastEvaluatedAt`);
  return value as unknown as Artifact;
}

export function requireArtifactEvaluationRecord(value: unknown, method: string, path: string, label: string): ArtifactEvaluation {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `${label} must be an object`);
  for (const key of ["id", "artifactId", "tenantId"] as const) {
    requireTrimmedNonEmptyStringProperty(value, key, method, path, `${label}.${key}`);
  }
  requireNonEmptyStringProperty(value, "kind", method, path, `${label}.kind`);
  if (!["replay", "shadow", "live"].includes(String(value.kind))) {
    throw malformedApiResponse(method, path, `${label}.kind must be replay|shadow|live`);
  }
  for (const key of ["pass", "structuralPass", "sideEffectPass"] as const) {
    if (typeof value[key] !== "boolean") throw malformedApiResponse(method, path, `${label}.${key} must be boolean`);
  }
  requireUnitRateProperty(value, "semanticScore", method, path, `${label}.semanticScore`);
  requireFiniteNonNegativeNumberProperty(value, "createdAt", method, path, `${label}.createdAt`);
  return value as unknown as ArtifactEvaluation;
}

export function requirePromotionGateStatus(value: unknown, method: string, path: string): PromotionGateStatus {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "promotionGate must be an object");
  if (typeof value.eligible !== "boolean") throw malformedApiResponse(method, path, "promotionGate.eligible must be boolean");
  if (typeof value.autoPromotable !== "boolean") throw malformedApiResponse(method, path, "promotionGate.autoPromotable must be boolean");
  if (!Array.isArray(value.reasons) || value.reasons.some((reason) => typeof reason !== "string")) {
    throw malformedApiResponse(method, path, "promotionGate.reasons must be a string array");
  }
  return value as unknown as PromotionGateStatus;
}

export function requireArtifactDetailResult(value: unknown, method: string, path: string): ArtifactDetail {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  requireArtifactRecord(value.artifact, method, path);
  const evaluations = requireArrayProperty<unknown>(value, "evaluations", method, path);
  evaluations.forEach((evaluation, index) => requireArtifactEvaluationRecord(evaluation, method, path, `evaluations[${index}]`));
  if (value.pattern !== null && value.pattern !== undefined && !isRecord(value.pattern)) {
    throw malformedApiResponse(method, path, "pattern must be an object or null");
  }
  if (value.promotionGate !== undefined) requirePromotionGateStatus(value.promotionGate, method, path);
  return value as unknown as ArtifactDetail;
}

export function requireReceiptResult(value: unknown, method: string, path: string): PunkReceipt {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (value.punkReceipt !== 1) throw malformedApiResponse(method, path, "missing punkReceipt marker");
  requireNonEmptyStringProperty(value, "runId", method, path);
  if (!isRecord(value.receipt)) throw malformedApiResponse(method, path, "missing receipt object");
  if (!Array.isArray(value.ledger)) throw malformedApiResponse(method, path, "missing ledger array");
  return value as PunkReceipt;
}

export function requireEvidencePacketResult(value: unknown, method: string, path: string): EvidencePacket {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  if (value.punkEvidencePacket !== 1) throw malformedApiResponse(method, path, "missing punkEvidencePacket marker");
  if (!isRecord(value.summary)) throw malformedApiResponse(method, path, "missing summary object");
  requireRunRecord(value.run, method, path);
  for (const key of ["events", "sideEffects", "auditEvents"] as const) {
    if (!Array.isArray(value[key])) throw malformedApiResponse(method, path, `missing ${key} array`);
  }
  if (!isRecord(value.integrity)) throw malformedApiResponse(method, path, "missing integrity object");
  if (!isRecord(value.replay)) throw malformedApiResponse(method, path, "missing replay object");
  return value as EvidencePacket;
}

export function requireLearningReport(value: unknown, method: string, path: string): LearningReport {
  if (!isRecord(value)) throw malformedApiResponse(method, path, "missing response object");
  requireFiniteNonNegativeNumberProperty(value, "ranAt", method, path);
  requireNonEmptyStringProperty(value, "tenantId", method, path);
  for (const key of [
    "patternsDiscovered",
    "patternsCandidate",
    "artifactsSynthesized",
    "replaysRun",
    "artifactsPassedReplay",
    "artifactsFailedReplay",
  ] as const) {
    requireNonNegativeIntegerProperty(value, key, method, path);
  }
  for (const key of ["promotionsEligible", "autoPromoted", "degraded", "quarantined", "notes"] as const) {
    if (!Array.isArray(value[key]) || value[key].some((entry) => typeof entry !== "string")) {
      throw malformedApiResponse(method, path, `${key} must be a string array`);
    }
  }
  if (!Array.isArray(value.synthesisReports) || value.synthesisReports.some((entry) => !isRecord(entry))) {
    throw malformedApiResponse(method, path, "synthesisReports must be an object array");
  }
  if (!Array.isArray(value.canaryAdvanced) || value.canaryAdvanced.some((entry) => {
    if (!isRecord(entry)) return true;
    if (typeof entry.artifactId !== "string" || entry.artifactId.length === 0) return true;
    return entry.rung !== "stable" && (typeof entry.rung !== "number" || !Number.isSafeInteger(entry.rung) || entry.rung < 0);
  })) {
    throw malformedApiResponse(method, path, "canaryAdvanced must be an artifact/rung array");
  }
  if (!Array.isArray(value.topOpportunities) || value.topOpportunities.some((entry) => !isRecord(entry))) {
    throw malformedApiResponse(method, path, "topOpportunities must be an object array");
  }
  return value as unknown as LearningReport;
}

export function requireCacheStatsResult(value: unknown, method: string, path: string): CacheStats {
  const validateRows = (key: "stats" | "bookkeepingStats") => {
    const stats = key === "stats"
      ? requireArrayProperty<Record<string, unknown>>(value, key, method, path)
      : isRecord(value) && value[key] !== undefined
        ? requireArrayProperty<Record<string, unknown>>(value, key, method, path)
        : [];
    for (let i = 0; i < stats.length; i++) {
      const stat = stats[i]!;
      if (!isRecord(stat)) {
        throw malformedApiResponse(method, path, `${key}[${i}] must be an object`);
      }
      if (typeof stat.cacheType !== "string" || stat.cacheType.trim().length === 0) {
        throw malformedApiResponse(method, path, `${key}[${i}].cacheType must be a non-empty string`);
      }
      if (stat.cacheType !== stat.cacheType.trim()) {
        throw malformedApiResponse(method, path, `${key}[${i}].cacheType must not have leading or trailing whitespace`);
      }
      requireNonNegativeIntegerProperty(stat, "entries", method, path, `${key}[${i}].entries`);
      requireNonNegativeIntegerProperty(stat, "hits", method, path, `${key}[${i}].hits`);
    }
  };
  validateRows("stats");
  validateRows("bookkeepingStats");
  if (isRecord(value) && value.totals !== undefined) {
    if (!isRecord(value.totals)) {
      throw malformedApiResponse(method, path, "totals must be an object");
    }
    for (const key of ["servingEntries", "servingHits", "bookkeepingEntries", "bookkeepingHits"]) {
      requireNonNegativeIntegerProperty(value.totals, key, method, path, `totals.${key}`);
    }
  }
  return value as CacheStats;
}

export function requireMcpServerRecord(value: unknown, method: string, path: string, label: string): McpServerRecord {
  if (!isRecord(value)) throw malformedApiResponse(method, path, `${label} must be an object`);
  if (typeof value.id !== "string" || value.id.length === 0) {
    throw malformedApiResponse(method, path, `${label}.id must be a non-empty string`);
  }
  if (typeof value.name !== "string" || value.name.length === 0) {
    throw malformedApiResponse(method, path, `${label}.name must be a non-empty string`);
  }
  if (typeof value.transport !== "string" || !["stdio", "http"].includes(value.transport)) {
    throw malformedApiResponse(method, path, `${label}.transport must be stdio|http`);
  }
  return value as unknown as McpServerRecord;
}

export function requireMcpServerList(value: unknown, method: string, path: string): McpServerRecord[] {
  const servers = requireArrayProperty<unknown>(value, "servers", method, path);
  return servers.map((server, index) => requireMcpServerRecord(server, method, path, `servers[${index}]`));
}

export function requireMcpServerCreateResult(value: unknown, method: string, path: string): McpServerRecord {
  return requireMcpServerRecord(requireObjectProperty<unknown>(value, "server", method, path), method, path, "server");
}

export function cleanPathId(label: string, value: string): string {
  if (typeof value !== "string") {
    throw new Error(`Punk SDK requires a string ${label}`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`Punk SDK requires a non-empty ${label}`);
  }
  return trimmed;
}

export type ArtifactLifecycleAction = "promote" | "rollback" | "quarantine";

export function cleanArtifactLifecycleReason(action: ArtifactLifecycleAction, reason: string): string {
  const label = action === "promote" ? "promotion" : action;
  if (typeof reason !== "string") throw new Error(`${label} reason must be a non-empty string`);
  const trimmed = reason.trim();
  if (!trimmed) throw new Error(`${label} reason must be a non-empty string`);
  if (/[\r\n]/.test(trimmed)) throw new Error(`${label} reason must be a single line`);
  if (trimmed.length > 2000) throw new Error(`${label} reason must be 2000 characters or fewer`);
  return trimmed;
}
