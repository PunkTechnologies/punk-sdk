import type { PolicyVerdict, SideEffectLevel, TraceEventType } from "../types";
import type { ToolDefinition, TracedTool } from "../contracts";
import { cleanIdentityValue } from "./config";
import { RunContext } from "./run-context";
import { classifySdkToolSideEffect, cleanOptionalCacheDimension, normalizeToolIdempotencyKey, normalizeTraceDecision, normalizeTtlSeconds, requireCleanToolName, toolCacheHitHasResult, toolCacheSkippedReason, toolErrorPayload, type ToolCacheCheckResult } from "./tool-policy";
import { HttpTransport } from "./transport";
import {
  cleanPathId,
  requireToolCacheCheckResult,
  requireToolCacheStoreResult,
} from "./validators";

interface ToolIdentity { app: string; agent?: string; subject?: string }

const MAX_IN_FLIGHT_TOOL_KEY_CHARS = 64 * 1024;

/**
 * Match the JSON identity the cache API will receive without retaining
 * unbounded caller input. Unsupported/circular inputs already fail open to a
 * normal tool execution because the cache transport cannot serialize them.
 */
function inFlightToolKey(args: unknown): string | undefined {
  try {
    const key = JSON.stringify(args);
    return typeof key === "string" && key.length <= MAX_IN_FLIGHT_TOOL_KEY_CHARS ? key : undefined;
  } catch {
    return undefined;
  }
}

const CLONE_FAILED = Symbol("clone_failed");

function cloneCoalescedResult<T>(result: T): T | typeof CLONE_FAILED {
  try {
    if (typeof structuredClone === "function") return structuredClone(result);
  } catch {
    // Fall through to the JSON-value path used by the cache transport.
  }
  try {
    const encoded = JSON.stringify(result);
    return encoded === undefined ? CLONE_FAILED : JSON.parse(encoded) as T;
  } catch {
    return CLONE_FAILED;
  }
}

/** Tool governance, trace evidence, and best-effort result-cache ownership. */
export class ToolClient {
  constructor(
    private readonly transport: HttpTransport,
    private readonly runContext: RunContext,
    private readonly identity: ToolIdentity,
  ) {}

  // -- tool tracing ---------------------------------------------------------

  /**
   * Wrap a tool so every invocation is traced into the run it belongs to, and
   * explicitly declared read-only results (level <= 1 with a TTL) flow
   * through the tool-result cache. Tracing uses `ctx.runId` first, then an
   * active `withRun` id; without either the tool still executes, silently
   * untraced and uncached.
   */
  traceTool<TArgs, TResult>(
    def: ToolDefinition<TArgs, TResult>,
  ): TracedTool<TArgs, TResult> {
    const toolName = requireCleanToolName(def.name);
    const level = classifySdkToolSideEffect(toolName, def.sideEffectLevel);
    if (def.idempotencyKey !== undefined && typeof def.idempotencyKey !== "function") {
      throw new Error("Punk traceTool requires 'idempotencyKey' to be a function when provided");
    }
    if (def.idempotencyKey !== undefined && level < 2) {
      throw new Error("Punk traceTool idempotencyKey is only valid for side-effect levels 2 through 4");
    }
    const ttlSeconds = normalizeTtlSeconds(def.ttlSeconds);
    const schemaFp = cleanOptionalCacheDimension("schemaFp", def.schemaFp);
    const inFlight = new Map<string, Promise<{
      result: TResult;
      cached: boolean;
      cacheLookupFailed: boolean;
      cacheStored: boolean | undefined;
    }>>();

    return async (args: TArgs, ctx?: { runId?: string }): Promise<TResult> => {
      const runId = cleanIdentityValue(ctx?.runId) ?? this.runContext.current();
      const idempotencyKey = runId
        ? normalizeToolIdempotencyKey(def.idempotencyKey?.(args))
        : undefined;
      const cacheSkip = toolCacheSkippedReason(level, ttlSeconds, this.identity.subject);
      const cacheEligible = cacheSkip === undefined;
      const cacheable = cacheEligible && runId !== undefined;
      if (runId) {
        const decision = await this.tryTraceDecision(runId, "tool.called", {
          name: toolName,
          args,
          sideEffectLevel: level,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          ...(schemaFp ? { schemaFp } : {}),
        });
        const observeOnlyDecision =
          decision?.enforcement === "skipped (observe mode)";
        if (decision && decision.decision !== "allow" && !observeOnlyDecision) {
          const message = `Punk policy ${decision.decision}: ${decision.reason || "tool execution is not allowed"}`;
          if (level >= 2) {
            await this.tryTrace(runId, "side_effect.suppressed", {
              toolName,
              level,
              payload: args,
              ...(idempotencyKey ? { idempotencyKey } : {}),
              decision: decision.decision,
              reason: decision.reason,
            });
          }
          await this.tryTrace(runId, "tool.completed", {
            name: toolName,
            sideEffectLevel: level,
            ...(idempotencyKey ? { idempotencyKey } : {}),
            error: {
              name: "PunkPolicyError",
              message,
              decision: decision.decision,
              reason: decision.reason,
            },
          });
          throw new Error(message);
        }
      }

      const executionKey = cacheable ? inFlightToolKey(args) : undefined;
      let execution = executionKey ? inFlight.get(executionKey) : undefined;
      const joinedFlight = execution !== undefined;
      if (executionKey && !execution) {
        execution = (async () => {
          const cached = await this.tryToolCacheCheck(
            toolName,
            args,
            level,
            schemaFp,
          );
          if (toolCacheHitHasResult(cached)) {
            return {
              result: cached.result as TResult,
              cached: true,
              cacheLookupFailed: false,
              cacheStored: undefined,
            };
          }
          const cacheLookupFailed = cached.missReason === "lookup_failed";
          const result = await def.execute(args);
          const cacheStored = await this.tryToolCacheStore(
            toolName,
            args,
            result,
            ttlSeconds,
            level,
            schemaFp,
          );
          return { result, cached: false, cacheLookupFailed, cacheStored };
        })();
        inFlight.set(executionKey, execution);
      }

      if (!execution) {
        let cacheLookupFailed = false;
        if (cacheable) {
          const cached = await this.tryToolCacheCheck(toolName, args, level, schemaFp);
          if (toolCacheHitHasResult(cached)) {
            if (runId) {
              await this.tryTrace(runId, "tool.completed", {
                name: toolName,
                sideEffectLevel: level,
                result: cached.result,
                cacheEligible,
                cached: true,
                ...(schemaFp ? { schemaFp } : {}),
              });
            }
            return cached.result as TResult;
          }
          cacheLookupFailed = cached.missReason === "lookup_failed";
        }
        if (runId && level >= 2) {
          await this.tryTrace(runId, "side_effect.planned", {
            toolName,
            level,
            payload: args,
            ...(idempotencyKey ? { idempotencyKey } : {}),
          });
        }
        execution = (async () => {
          const result = await def.execute(args);
          const cacheStored = cacheable
            ? await this.tryToolCacheStore(
                toolName,
                args,
                result,
                ttlSeconds,
                level,
                schemaFp,
              )
            : undefined;
          return { result, cached: false, cacheLookupFailed, cacheStored };
        })();
      }

      let result: TResult;
      let cached = false;
      let cacheLookupFailed = false;
      let cacheStored: boolean | undefined;
      let cacheCoalesced = joinedFlight;
      try {
        const outcome = await execution;
        cached = outcome.cached;
        cacheLookupFailed = outcome.cacheLookupFailed;
        cacheStored = joinedFlight ? undefined : outcome.cacheStored;
        if (executionKey) {
          const cloned = cloneCoalescedResult(outcome.result);
          if (cloned === CLONE_FAILED && joinedFlight) {
            result = await def.execute(args);
            cached = false;
            cacheCoalesced = false;
          } else {
            result = cloned === CLONE_FAILED ? outcome.result : cloned;
          }
        } else {
          result = outcome.result;
        }
      } catch (err) {
        if (runId) {
          await this.tryTrace(runId, "tool.completed", {
            name: toolName,
            sideEffectLevel: level,
            ...(idempotencyKey ? { idempotencyKey } : {}),
            error: toolErrorPayload(err),
            ...(schemaFp ? { schemaFp } : {}),
          });
        }
        throw err;
      } finally {
        if (executionKey && !joinedFlight && inFlight.get(executionKey) === execution) {
          inFlight.delete(executionKey);
        }
      }

      if (runId) {
        if (level >= 2) {
          await this.tryTrace(runId, "side_effect.executed", {
            toolName,
            level,
            payload: args,
            ...(idempotencyKey ? { idempotencyKey } : {}),
          });
        }
        await this.tryTrace(runId, "tool.completed", {
          name: toolName,
          sideEffectLevel: level,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          result,
          cacheEligible,
          cached,
          ...(cacheSkip ? { cacheSkippedReason: cacheSkip } : {}),
          ...(cacheLookupFailed ? { cacheLookupFailed: true } : {}),
          ...(cacheStored !== undefined ? { cacheStored } : {}),
          ...(cacheCoalesced ? { cacheCoalesced: true } : {}),
          ...(schemaFp ? { schemaFp } : {}),
        });
      }
      return result;
    };
  }

  /** Append a trace event to a run. */
  async trace(
    runId: string,
    type: TraceEventType | string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const id = cleanPathId("run id", runId);
    await this.transport.request<{ ok: boolean }>("POST", "/api/v1/trace", {
      runId: id,
      type,
      payload,
    });
  }

  // -- tool-result cache ----------------------------------------------------

  /** Best-effort cache lookup; network failures degrade to a miss. */
  async toolCacheCheck(
    toolName: string,
    args: unknown,
    sideEffectLevel?: SideEffectLevel,
    schemaFp?: string,
    /** @deprecated Permission scope is server-owned; this argument is ignored. */
    _permissionScopeFp?: string,
  ): Promise<{ hit: boolean; result?: unknown }> {
    const result = await this.tryToolCacheCheck(
      toolName,
      args,
      sideEffectLevel,
      schemaFp,
    );
    return toolCacheHitHasResult(result) ? { hit: true, result: result.result } : { hit: false };
  }

  private async tryToolCacheCheck(
    toolName: string,
    args: unknown,
    sideEffectLevel?: SideEffectLevel,
    schemaFp?: string,
  ): Promise<ToolCacheCheckResult> {
    const method = "POST";
    const path = "/api/v1/tool-cache/check";
    try {
      const cleanToolName = requireCleanToolName(toolName);
      const level = classifySdkToolSideEffect(cleanToolName, sideEffectLevel);
      const cleanSchemaFp = cleanOptionalCacheDimension("schemaFp", schemaFp);
      const body = await this.transport.request<unknown>(
        method,
        path,
        {
          toolName: cleanToolName,
          args,
          sideEffectLevel: level,
          schemaFp: cleanSchemaFp,
        },
        { headers: this.toolCacheIdentityHeaders() },
      );
      const parsed = requireToolCacheCheckResult(body, method, path);
      return parsed.hit ? { hit: true, result: parsed.result } : { hit: false };
    } catch {
      return { hit: false, missReason: "lookup_failed" };
    }
  }

  /** Best-effort cache store; failures are swallowed. */
  async toolCacheStore(
    toolName: string,
    args: unknown,
    result: unknown,
    ttlSeconds?: number,
    sideEffectLevel?: SideEffectLevel,
    schemaFp?: string,
    /** @deprecated Permission scope is server-owned; this argument is ignored. */
    _permissionScopeFp?: string,
  ): Promise<void> {
    await this.tryToolCacheStore(
      toolName,
      args,
      result,
      ttlSeconds,
      sideEffectLevel,
      schemaFp,
    );
  }

  private async tryToolCacheStore(
    toolName: string,
    args: unknown,
    result: unknown,
    ttlSeconds?: number,
    sideEffectLevel?: SideEffectLevel,
    schemaFp?: string,
  ): Promise<boolean> {
    const method = "POST";
    const path = "/api/v1/tool-cache/store";
    try {
      const cleanToolName = requireCleanToolName(toolName);
      const level = classifySdkToolSideEffect(cleanToolName, sideEffectLevel);
      const cleanTtlSeconds = normalizeTtlSeconds(ttlSeconds);
      const cleanSchemaFp = cleanOptionalCacheDimension("schemaFp", schemaFp);
      const body = await this.transport.request<unknown>(method, path, {
        toolName: cleanToolName,
        args,
        result,
        ttlSeconds: cleanTtlSeconds,
        sideEffectLevel: level,
        schemaFp: cleanSchemaFp,
      }, { headers: this.toolCacheIdentityHeaders() });
      return requireToolCacheStoreResult(body, method, path).stored;
    } catch {
      // caching is an optimization, never a failure mode
      return false;
    }
  }

  // -- internals --------------------------------------------------------------

  private toolCacheIdentityHeaders(): Record<string, string | undefined> {
    return {
      "X-Punk-App": this.identity.app,
      "X-Punk-Agent": this.identity.agent,
      "X-Punk-Subject": this.identity.subject,
    };
  }

  /** Tracing is observability, not control flow — failures are swallowed. */
  private async tryTrace(
    runId: string,
    type: TraceEventType | string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.trace(runId, type, payload);
    } catch {
      // never let telemetry break the tool call
    }
  }

  /**
   * Trace a tool call and return Punk's governance decision when one is
   * provided. Transport/API failures still fail open so telemetry outages do
   * not break tools; explicit deny/approval decisions remain control flow.
   */
  private async tryTraceDecision(
    runId: string,
    type: TraceEventType | string,
    payload: Record<string, unknown>,
  ): Promise<PolicyVerdict | null> {
    try {
      const res = await this.transport.request<{ ok: boolean; decision?: PolicyVerdict }>("POST", "/api/v1/trace", {
        runId,
        type,
        payload,
      });
      return normalizeTraceDecision(res.decision);
    } catch {
      return null;
    }
  }}
