import type { Artifact, McpServerRecord, McpTestResult, Pattern, RouteExplanation, SavingsSummary, SideEffectRecord, TrustLane, WebActionIntent } from "../types";
import type { ArtifactDetail, CacheStats, EvidencePacket, FeedbackMetricsInput, GatewayModel, LearningReport, PunkReceipt, RunDetail, RunListOptions, RunListPage, RunSavings, RunWaitOptions, WebActResult, WebFetchResult, WebSessionOpenResult, WebSessionSummary } from "../contracts";
import { PunkApiResponseError } from "../errors";
import { DEFAULT_WAIT_POLL_INTERVAL_MS, DEFAULT_WAIT_TIMEOUT_MS } from "./constants";
import { checkedDelay, checkedWaitOperation, isTerminalRunStatus, linkedWaitSignal } from "./run-polling";
import { HttpTransport } from "./transport";
import { cleanArtifactLifecycleReason, cleanPathId, malformedApiResponse, requireArrayProperty, requireArtifactDetailResult, requireArtifactRecord, requireCacheStatsResult, requireEvidencePacketResult, requireGatewayModels, requireLearningReport, requireMcpServerCreateResult, requireMcpServerList, requireObjectProperty, requireOkResult, requirePatternRecord, requireReceiptResult, requireRouteExplanationResult, requireRunDetailResult, requireRunListPage, requireSavingsSummary, requireWebActResult, requireWebFetchResult, requireWebSessionOpenResult, requireWebSessionsListResult, type ArtifactLifecycleAction } from "./validators";

const MAX_INVENTORY_PAGES = 100;
const MAX_INVENTORY_PAGE_LIMIT = 500;
const MAX_RUN_LIST_OFFSET = 10_000;
const MAX_RUN_FILTER_CHARS = 120;
const RUN_LIST_ROUTES = new Set([
  "live", "exact_cache", "semantic_cache", "tool_cache", "som_cache", "plan_cache",
  "artifact", "hybrid_artifact", "model_substitution", "chorus", "blocked", "unknown", "all",
]);
const RUN_LIST_STATUSES = new Set(["running", "completed", "failed", "blocked", "unknown", "all"]);

interface InventoryWindow {
  limit: number;
  offset?: number;
  shown: number;
  total: number;
  nextOffset: number | null;
  hasMore: boolean;
  legacy: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireNonNegativeSafeInteger(
  value: unknown,
  method: string,
  path: string,
  label: string,
): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw malformedApiResponse(method, path, `${label} must be a non-negative safe integer`);
  }
  return value;
}

function inventoryWindow(
  body: unknown,
  rowCount: number,
  method: string,
  path: string,
): InventoryWindow | null {
  if (!isRecord(body) || body.window === undefined) return null;
  if (!isRecord(body.window)) {
    throw malformedApiResponse(method, path, "window must be an object when present");
  }
  const window = body.window;
  const limit = requireNonNegativeSafeInteger(window.limit, method, path, "window.limit");
  if (limit === 0) throw malformedApiResponse(method, path, "window.limit must be positive");
  const shown = requireNonNegativeSafeInteger(window.shown, method, path, "window.shown");
  const total = requireNonNegativeSafeInteger(window.total, method, path, "window.total");
  if (shown !== rowCount) {
    throw malformedApiResponse(method, path, `window.shown ${shown} does not match the ${rowCount} returned rows`);
  }
  if (typeof window.hasMore !== "boolean") {
    throw malformedApiResponse(method, path, "window.hasMore must be boolean");
  }
  if (window.offset === undefined && window.nextOffset === undefined) {
    return {
      limit,
      shown,
      total,
      nextOffset: null,
      hasMore: window.hasMore,
      legacy: true,
    };
  }
  const offset = requireNonNegativeSafeInteger(window.offset, method, path, "window.offset");
  let nextOffset: number | null = null;
  if (window.hasMore) {
    nextOffset = requireNonNegativeSafeInteger(window.nextOffset, method, path, "window.nextOffset");
    if (nextOffset <= offset) {
      throw malformedApiResponse(method, path, "window.nextOffset must advance beyond window.offset");
    }
  } else if (window.nextOffset !== null && window.nextOffset !== undefined) {
    throw malformedApiResponse(method, path, "window.nextOffset must be null when window.hasMore is false");
  }
  return { limit, offset, shown, total, nextOffset, hasMore: window.hasMore, legacy: false };
}

function runListPath(options: RunListOptions): string {
  const query = new URLSearchParams();
  const integer = (value: unknown, name: "limit" | "offset", min: number, max: number) => {
    if (value === undefined) return;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(`Punk SDK run ${name} must be an integer between ${min} and ${max}`);
    }
    query.set(name, String(value));
  };
  const enumFilter = (value: unknown, name: "route" | "status", allowed: Set<string>) => {
    if (value === undefined) return;
    if (typeof value !== "string" || !allowed.has(value)) {
      throw new Error(`Punk SDK run ${name} filter is not supported`);
    }
    query.set(name, value);
  };
  const textFilter = (value: unknown, name: "provider" | "model") => {
    if (value === undefined) return;
    if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > MAX_RUN_FILTER_CHARS) {
      throw new Error(`Punk SDK run ${name} filter must be a non-empty trimmed string up to ${MAX_RUN_FILTER_CHARS} characters`);
    }
    query.set(name, value);
  };

  integer(options.limit, "limit", 1, MAX_INVENTORY_PAGE_LIMIT);
  integer(options.offset, "offset", 0, MAX_RUN_LIST_OFFSET);
  enumFilter(options.route, "route", RUN_LIST_ROUTES);
  enumFilter(options.status, "status", RUN_LIST_STATUSES);
  textFilter(options.provider, "provider");
  textFilter(options.model, "model");
  if (options.since !== undefined) {
    const since = options.since instanceof Date
      ? Number.isFinite(options.since.getTime()) ? options.since.toISOString() : ""
      : typeof options.since === "number"
        ? Number.isSafeInteger(options.since) && options.since > 0 ? String(options.since) : ""
        : typeof options.since === "string" && options.since.trim() === options.since
          && (/^\d+$/.test(options.since)
            ? Number.isSafeInteger(Number(options.since)) && Number(options.since) > 0
            : Number.isFinite(Date.parse(options.since)))
          ? options.since
          : "";
    if (!since) throw new Error("Punk SDK run since filter must be a valid Date, positive integer timestamp, or trimmed ISO timestamp");
    query.set("since", since);
  }
  const encoded = query.toString();
  return `/api/v1/runs${encoded ? `?${encoded}` : ""}`;
}

/** Typed clients for Punk's runtime, evidence, learning, web, MCP, and feedback resources. */
export class RuntimeResources {
  constructor(private readonly transport: HttpTransport) {}

  // -- feedback ---------------------------------------------------------------

  async feedback(
    runId: string,
    rating: 1 | -1,
    correction?: string,
  ): Promise<void> {
    if (rating !== 1 && rating !== -1) {
      throw new Error("Punk SDK feedback rating must be 1 or -1");
    }
    const id = cleanPathId("run id", runId);
    const path = `/api/v1/runs/${encodeURIComponent(id)}/feedback`;
    const trimmedCorrection = typeof correction === "string" ? correction.trim() : "";
    const body = trimmedCorrection
      ? { type: "correction", correction: trimmedCorrection }
      // The SDK keeps its binary thumbs contract while the API stores ratings
      // on a 1–5 scale. A thumbs-up must be the strong-positive endpoint of
      // that scale; sending 1 would be interpreted as a negative review.
      : { type: "rating", rating: rating === 1 ? 5 : -1 };
    requireOkResult(await this.transport.request<unknown>("POST", path, body), "POST", path);
  }

  async feedbackMetrics(
    runId: string,
    feedback: FeedbackMetricsInput,
  ): Promise<void> {
    const id = cleanPathId("run id", runId);
    const path = `/api/v1/runs/${encodeURIComponent(id)}/feedback/metrics`;
    requireOkResult(await this.transport.request<unknown>("POST", path, feedback), "POST", path);
  }

  // -- semantic web (Plasmate SOM) --------------------------------------------

  async fetchSom(
    url: string,
    opts?: { bypassCache?: boolean },
  ): Promise<WebFetchResult> {
    const path = "/api/v1/web/fetch";
    return requireWebFetchResult(await this.transport.request<unknown>("POST", path, {
      url,
      ...(opts?.bypassCache ? { bypassCache: true } : {}),
    }), "POST", path);
  }

  /**
   * Web sessions & actions — the perception→action loop. Open a session,
   * act on SOM element ids (click/type/select/submit), close it. Actions are
   * policy-governed server-side: type/select and read-only clicks are
   * "read:web" (side-effect level 0–1); submit and submit-button clicks are
   * "write:web" at level 3 and can be denied/held by policy (403).
   * Observe-mode keys cannot perform web writes.
   */
  readonly web = {
    openSession: async (url: string): Promise<WebSessionOpenResult> => {
      const path = "/api/v1/web/sessions";
      return requireWebSessionOpenResult(await this.transport.request<unknown>("POST", path, { url }), "POST", path);
    },

    act: async (sessionId: string, intent: WebActionIntent): Promise<WebActResult> => {
      const id = cleanPathId("web session id", sessionId);
      const path = `/api/v1/web/sessions/${encodeURIComponent(id)}/act`;
      return requireWebActResult(await this.transport.request<unknown>("POST", path, { intent }), "POST", path, id);
    },

    closeSession: async (sessionId: string): Promise<{ ok: true }> => {
      const id = cleanPathId("web session id", sessionId);
      const path = `/api/v1/web/sessions/${encodeURIComponent(id)}`;
      return requireOkResult(await this.transport.request<unknown>("DELETE", path), "DELETE", path);
    },

    listSessions: async (): Promise<{
      sessions: WebSessionSummary[];
    }> => {
      const path = "/api/v1/web/sessions";
      return requireWebSessionsListResult(await this.transport.request<unknown>("GET", path), "GET", path);
    },
  };

  // -- external MCP servers (registry + connection testing) -------------------

  /**
   * The gateway's external-MCP registry: register servers (admin), test
   * connections (connect + list_tools), and let workflow tool_call nodes use
   * them. Note: stdio servers execute their command on the GATEWAY host —
   * registration is an operator-level action.
   */
  readonly mcp = {
    listServers: async (): Promise<McpServerRecord[]> => {
      const path = "/api/v1/mcp/servers";
      return requireMcpServerList(await this.transport.request<unknown>("GET", path), "GET", path);
    },

    createServer: async (server: {
      name: string;
      transport: "stdio" | "http";
      command?: string;
      args?: string[];
      url?: string;
      /** Values may be cred:<credentialId> references (resolved at connect time). */
      env?: Record<string, string>;
      headers?: Record<string, string>;
      enabled?: boolean;
    }): Promise<McpServerRecord> => {
      const path = "/api/v1/mcp/servers";
      return requireMcpServerCreateResult(await this.transport.request<unknown>("POST", path, server), "POST", path);
    },

    /** Connect + list_tools (throwaway connection); persists the server's status. */
    testServer: (id: string): Promise<McpTestResult> =>
      this.transport.request<McpTestResult>(
        "POST",
        `/api/v1/mcp/servers/${encodeURIComponent(cleanPathId("MCP server id", id))}/test`,
      ),
  };

  // -- memory quarantine (trust-lane influence declaration) -------------------

  /**
   * Declare what memory/context influenced a run, tagged with its trust lane.
   * Recording is ALWAYS allowed (cheap, useful telemetry). When the tenant
   * enables memory quarantine, low-trust influence (untrusted/observed) on a
   * run gates that run's high-impact (side-effect ≥ threshold) actions to
   * approval_required — "untrusted web content can't trigger a payment".
   */
  readonly memory = {
    recordInfluence: (
      runId: string,
      influence: { source: string; trustLane: TrustLane; contentHash?: string },
    ): Promise<{ ok: boolean; influence: { id: string; runId: string; source: string; trustLane: TrustLane } }> =>
      this.transport.request(
        "POST",
        `/api/v1/runs/${encodeURIComponent(cleanPathId("run id", runId))}/memory`,
        influence,
      ),
  };

  // -- prompt side-loading (Punk Runtime Engine ingest) -----------------------

  /**
   * Ingest an externally-handled prompt (Claude Code / Claude app / any
   * client) as a completed OBSERVED run: $0 cost, model "external", redaction
   * honored. Returns the created run id.
   */
  async ingestPrompt(
    source: string,
    prompt: string,
    opts?: { sessionId?: string; metadata?: Record<string, unknown> },
  ): Promise<{ runId: string }> {
    return this.transport.request<{ runId: string }>("POST", "/api/v1/ingest/prompt", {
      source,
      prompt,
      ...(opts?.sessionId ? { sessionId: opts.sessionId } : {}),
      ...(opts?.metadata ? { metadata: opts.metadata } : {}),
    });
  }

  // -- read APIs ---------------------------------------------------------------

  async listModels(): Promise<GatewayModel[]> {
    const path = "/v1/models";
    return requireGatewayModels(await this.transport.request<unknown>("GET", path), "GET", path);
  }

  async savings(): Promise<SavingsSummary> {
    const path = "/api/v1/savings";
    return requireSavingsSummary(await this.transport.request<unknown>("GET", path), "GET", path);
  }

  async patterns(): Promise<Pattern[]> {
    return this.completeInventory(
      "/api/v1/patterns",
      "patterns",
      (pattern, path, index) => requirePatternRecord(pattern, "GET", path, `patterns[${index}]`),
    );
  }

  async artifacts(): Promise<Artifact[]> {
    return this.completeInventory(
      "/api/v1/artifacts",
      "artifacts",
      (artifact, path, index) => requireArtifactRecord(artifact, "GET", path, `artifacts[${index}]`),
    );
  }

  async listRuns(options: RunListOptions = {}): Promise<RunListPage> {
    const path = runListPath(options);
    return requireRunListPage(
      await this.transport.request<unknown>("GET", path),
      "GET",
      path,
    );
  }

  private async completeInventory<T extends { id: string }>(
    basePath: string,
    key: "patterns" | "artifacts",
    validate: (value: unknown, path: string, index: number) => T,
  ): Promise<T[]> {
    const rows: T[] = [];
    const seenIds = new Set<string>();
    let expectedOffset = 0;
    let expectedTotal: number | undefined;
    let path = basePath;

    for (let page = 0; page < MAX_INVENTORY_PAGES; page++) {
      const body = await this.transport.request<unknown>("GET", path);
      const rawRows = requireArrayProperty<unknown>(body, key, "GET", path);
      const pageRows = rawRows.map((row, index) => validate(row, path, expectedOffset + index));
      const window = inventoryWindow(body, pageRows.length, "GET", path);

      if (window === null) {
        if (page > 0) {
          throw malformedApiResponse("GET", path, "pagination window disappeared before the inventory completed");
        }
        return pageRows;
      }
      if (window.legacy) {
        if (!window.hasMore) {
          if (pageRows.length !== window.total) {
            throw malformedApiResponse(
              "GET",
              path,
              `completed legacy inventory returned ${pageRows.length} rows but window.total is ${window.total}`,
            );
          }
          return pageRows;
        }
        if (path !== basePath || window.limit >= MAX_INVENTORY_PAGE_LIMIT) {
          throw malformedApiResponse(
            "GET",
            path,
            "gateway reports additional inventory rows without offset pagination; upgrade the Punk gateway",
          );
        }
        path = `${basePath}?limit=${MAX_INVENTORY_PAGE_LIMIT}`;
        continue;
      }
      if (window.offset !== expectedOffset) {
        throw malformedApiResponse(
          "GET",
          path,
          `window.offset ${window.offset} does not match requested offset ${expectedOffset}`,
        );
      }
      if (expectedTotal === undefined) expectedTotal = window.total;
      else if (window.total !== expectedTotal) {
        throw malformedApiResponse(
          "GET",
          path,
          `window.total changed from ${expectedTotal} to ${window.total} during pagination; retry the inventory read`,
        );
      }

      for (const row of pageRows) {
        if (seenIds.has(row.id)) {
          throw malformedApiResponse("GET", path, `duplicate ${key} id '${row.id}' across inventory pages`);
        }
        seenIds.add(row.id);
        rows.push(row);
      }

      if (!window.hasMore) {
        if (rows.length !== window.total) {
          throw malformedApiResponse(
            "GET",
            path,
            `completed inventory returned ${rows.length} rows but window.total is ${window.total}`,
          );
        }
        return rows;
      }

      expectedOffset = window.nextOffset!;
      path = `${basePath}?limit=${window.limit}&offset=${expectedOffset}`;
    }

    throw malformedApiResponse(
      "GET",
      path,
      `inventory exceeded the ${MAX_INVENTORY_PAGES}-page SDK safety limit`,
    );
  }

  async artifactDetail(id: string): Promise<ArtifactDetail> {
    const path = `/api/v1/artifacts/${encodeURIComponent(cleanPathId("artifact id", id))}`;
    return requireArtifactDetailResult(await this.transport.request<unknown>("GET", path), "GET", path);
  }

  async runDetail(id: string): Promise<RunDetail> {
    return this.fetchRunDetail(id);
  }

  private async fetchRunDetail(id: string, signal?: AbortSignal): Promise<RunDetail> {
    const path = `/api/v1/runs/${encodeURIComponent(cleanPathId("run id", id))}`;
    return requireRunDetailResult(
      await this.transport.request<unknown>("GET", path, undefined, { signal }),
      "GET",
      path,
    );
  }

  async explain(runId: string): Promise<RouteExplanation | null> {
    const cleanedRunId = cleanPathId("run id", runId);
    const path = `/api/v1/runs/${encodeURIComponent(cleanedRunId)}/route`;
    try {
      return requireRouteExplanationResult(
        await this.transport.request<unknown>("GET", path),
        "GET",
        path,
      );
    } catch (error) {
      // Keep new SDKs compatible with gateways released before the compact
      // route-proof endpoint. Other failures remain authoritative.
      if (!(error instanceof PunkApiResponseError) || (error.status !== 404 && error.status !== 405)) {
        throw error;
      }
      return this.runDetail(cleanedRunId).then((detail) => detail.run.routeExplanation ?? null);
    }
  }

  async savingsForRun(runId: string): Promise<RunSavings> {
    const detail = await this.runDetail(runId);
    return {
      runId: detail.run.id,
      route: detail.run.route,
      status: detail.run.status,
      costUsd: detail.run.costUsd,
      savedUsd: detail.run.savedUsd,
      ghostSavedUsd: detail.run.ghostSavedUsd ?? 0,
      latencyMs: detail.run.latencyMs,
      inputTokens: detail.run.inputTokens,
      outputTokens: detail.run.outputTokens,
    };
  }

  async sideEffectsForRun(runId: string): Promise<SideEffectRecord[]> {
    return this.runDetail(runId).then((detail) => detail.sideEffects);
  }

  async waitForRun(runId: string, opts: RunWaitOptions = {}): Promise<RunDetail> {
    for await (const detail of this.watchRun(runId, opts)) {
      if (isTerminalRunStatus(detail.run.status)) return detail;
    }
    throw new Error(`Punk waitForRun(${cleanPathId("run id", runId)}) ended before the run reached a terminal status`);
  }

  async *watchRun(runId: string, opts: RunWaitOptions = {}): AsyncIterable<RunDetail> {
    const id = cleanPathId("run id", runId);
    const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_WAIT_POLL_INTERVAL_MS;
    const timeoutMs = opts.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
    const wait = linkedWaitSignal(opts.signal, timeoutMs);
    const throwWaitError = () => {
      if (opts.signal?.aborted) throw new Error("Punk watchRun aborted");
      if (wait.timedOut()) throw new Error(`Punk watchRun(${id}) timed out after ${timeoutMs}ms`);
    };
    try {
      while (true) {
        throwWaitError();
        const detail = await checkedWaitOperation(this.fetchRunDetail(id, wait.signal), wait.signal);
        yield detail;
        if (isTerminalRunStatus(detail.run.status)) return;
        await checkedDelay(pollIntervalMs, wait.signal);
      }
    } catch (error) {
      if (wait.signal.aborted) throwWaitError();
      throw error;
    } finally {
      wait.cleanup();
    }
  }

  async receipt(id: string): Promise<PunkReceipt> {
    const path = `/api/v1/receipts/${encodeURIComponent(cleanPathId("receipt id", id))}`;
    return requireReceiptResult(await this.transport.request<unknown>("GET", path), "GET", path);
  }

  async evidencePacket(runId: string): Promise<EvidencePacket> {
    const path = `/api/v1/runs/${encodeURIComponent(cleanPathId("run id", runId))}/evidence-packet`;
    return requireEvidencePacketResult(await this.transport.request<unknown>("GET", path), "GET", path);
  }

  async cacheStats(): Promise<CacheStats> {
    const path = "/api/v1/cache/stats";
    const body = await this.transport.request<unknown>("GET", path);
    return requireCacheStatsResult(body, "GET", path);
  }

  // -- learning lifecycle -------------------------------------------------------

  async learningTick(): Promise<LearningReport> {
    const path = "/api/v1/learning/tick";
    return requireLearningReport(await this.transport.request<unknown>("POST", path), "POST", path);
  }

  async promoteArtifact(id: string, reason = "SDK artifact promotion"): Promise<Artifact> {
    return this.transitionArtifact(id, "promote", reason);
  }

  /** Retire a serving artifact and return its owning pattern to watchlisted. */
  async rollbackArtifact(id: string, reason: string): Promise<Artifact> {
    return this.transitionArtifact(id, "rollback", reason);
  }

  /** Immediately remove a suspect serving artifact from the routing path. */
  async quarantineArtifact(id: string, reason: string): Promise<Artifact> {
    return this.transitionArtifact(id, "quarantine", reason);
  }

  private async transitionArtifact(
    id: string,
    action: ArtifactLifecycleAction,
    reason: string,
  ): Promise<Artifact> {
    const path = `/api/v1/artifacts/${encodeURIComponent(cleanPathId("artifact id", id))}/${action}`;
    const trimmedReason = cleanArtifactLifecycleReason(action, reason);
    const body = await this.transport.request<{ artifact: Artifact }>(
      "POST",
      path,
      { reason: trimmedReason },
    );
    return requireArtifactRecord(
      requireObjectProperty<unknown>(body, "artifact", "POST", path),
      "POST",
      path,
      "artifact",
    );
  }

}
