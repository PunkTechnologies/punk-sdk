import { describe, expect, it } from "bun:test";
import { Punk } from "../src/index";
import { headerOf, installSdkTestHarness, json, traceCalls } from "./sdk-test-harness";

const harness = installSdkTestHarness();

describe("Punk.traceTool", () => {
  it("short-circuits on a tool-cache hit and traces the cached invocation", async () => {
    const punk = new Punk({
      app: "support-triage",
      agent: "support-agent",
      subject: "user-1",
    });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) {
        return json({ hit: true, result: { plan: "enterprise", seats: 42 } });
      }
      return json({ ok: true });
    };

    let executions = 0;
    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      schemaFp: "schema_crm_v2",
      permissionScopeFp: "oauth-scope-v2",
      execute: async (_args: { accountId: string }) => {
        executions++;
        return { plan: "live", seats: 0 };
      },
    });

    const result = await lookup({ accountId: "acct_1" }, { runId: "run_7" });

    expect(executions).toBe(0);
    expect(result).toEqual({ plan: "enterprise", seats: 42 });

    const checkCall = harness.calls.find((c) =>
      c.url.endsWith("/api/v1/tool-cache/check"),
    )!;
    expect(checkCall.body.toolName).toBe("crm.lookupAccount");
    expect(checkCall.body.appId).toBeUndefined();
    expect(checkCall.body.subject).toBeUndefined();
    expect(checkCall.body.args).toEqual({ accountId: "acct_1" });
    expect(checkCall.body.sideEffectLevel).toBe(1);
    expect(checkCall.body.schemaFp).toBe("schema_crm_v2");
    expect(checkCall.body.permissionScopeFp).toBeUndefined();
    expect(headerOf(checkCall, "x-punk-app")).toBe("support-triage");
    expect(headerOf(checkCall, "x-punk-agent")).toBe("support-agent");
    expect(headerOf(checkCall, "x-punk-subject")).toBe("user-1");

    const traces = traceCalls(harness);
    expect(traces.map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traces[0]!.body.runId).toBe("run_7");
    expect(traces[0]!.body.payload.args).toEqual({ accountId: "acct_1" });
    expect(traces[0]!.body.payload.schemaFp).toBe("schema_crm_v2");
    expect(traces[0]!.body.payload.permissionScopeFp).toBeUndefined();
    expect(traces[1]!.body.payload.cacheEligible).toBe(true);
    expect(traces[1]!.body.payload.cached).toBe(true);
    expect(traces[1]!.body.payload.cacheStored).toBeUndefined();
    expect(traces[1]!.body.payload.sideEffectLevel).toBe(1);
    expect(traces[1]!.body.payload.schemaFp).toBe("schema_crm_v2");
    expect(traces[1]!.body.payload.permissionScopeFp).toBeUndefined();
    // no execution => nothing stored
    expect(harness.calls.some((c) => c.url.endsWith("/api/v1/tool-cache/store"))).toBe(
      false,
    );
  });

  it("treats malformed tool-cache hits without a result as misses", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: true });
      return json({ ok: true });
    };

    let executions = 0;
    const lookup = punk.traceTool({
      name: "profile.nickname",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      schemaFp: "schema_crm_v2",
      permissionScopeFp: "oauth-scope-v2",
      execute: async (_args: { id: string }) => {
        executions++;
        return null;
      },
    });

    const result = await lookup({ id: "user-1" }, { runId: "run_malformed_cache" });

    expect(result).toBeNull();
    expect(executions).toBe(1);
    expect(traceCalls(harness).map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traceCalls(harness).at(-1)!.body.payload.cacheLookupFailed).toBe(true);
    const store = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body.result).toBeNull();
    expect(store.body.sideEffectLevel).toBe(1);
    expect(store.body.schemaFp).toBe("schema_crm_v2");
    expect(store.body.permissionScopeFp).toBeUndefined();
  });

  it("treats malformed direct tool-cache check envelopes as misses", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: "yes", result: { plan: "cached" } });
      return json({ ok: true });
    };

    await expect(
      punk.toolCacheCheck("crm.lookupAccount", { accountId: "acct_1" }, 1, "schema_crm_v2"),
    ).resolves.toEqual({ hit: false });

    const check = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!;
    expect(check.body.toolName).toBe("crm.lookupAccount");
    expect(check.body.schemaFp).toBe("schema_crm_v2");
  });

  it("normalizes direct tool-cache helper inputs before gateway calls", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: true, result: { plan: "cached" } });
      return json({ ok: true });
    };

    await expect(
      punk.toolCacheCheck(
        " crm.lookupAccount ",
        { accountId: "acct_1" },
        1,
        "schema_crm_v2",
        "oauth-scope-v2",
      ),
    ).resolves.toEqual({ hit: true, result: { plan: "cached" } });
    await punk.toolCacheStore(
      " crm.lookupAccount ",
      { accountId: "acct_1" },
      { plan: "live" },
      300,
      1,
      "schema_crm_v2",
      "oauth-scope-v2",
    );

    const check = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!;
    expect(check.body).toMatchObject({
      toolName: "crm.lookupAccount",
      sideEffectLevel: 1,
      schemaFp: "schema_crm_v2",
    });
    expect(check.body.permissionScopeFp).toBeUndefined();
    const store = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body).toMatchObject({
      toolName: "crm.lookupAccount",
      ttlSeconds: 300,
      sideEffectLevel: 1,
      schemaFp: "schema_crm_v2",
    });
    expect(store.body.permissionScopeFp).toBeUndefined();
  });

  it("swallows malformed direct tool-cache store acknowledgements", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/store")) return json({ ok: "true" });
      return json({ ok: true });
    };

    await expect(
      punk.toolCacheStore("crm.lookupAccount", { accountId: "acct_1" }, { plan: "enterprise" }, 300, 1),
    ).resolves.toBeUndefined();

    expect(harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!.body).toMatchObject({
      toolName: "crm.lookupAccount",
      result: { plan: "enterprise" },
      ttlSeconds: 300,
      sideEffectLevel: 1,
    });
  });

  it("passes arbitrary JSON tool arguments through cache check and store", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupBatch",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: (args: ["acct_1", "acct_2"]) => ({ count: args.length }),
    });

    const result = await lookup(["acct_1", "acct_2"], { runId: "run_array_args" });

    expect(result).toEqual({ count: 2 });
    expect(harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!.body.args).toEqual(["acct_1", "acct_2"]);
    expect(harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!.body.args).toEqual(["acct_1", "acct_2"]);
  });

  it("on cache miss: traces tool.called + tool.completed and stores the result", async () => {
    const punk = new Punk({ subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: (args: { accountId: string }) => ({ id: args.accountId }),
    });

    const result = await lookup({ accountId: "acct_2" }, { runId: "run_8" });
    expect(result).toEqual({ id: "acct_2" });

    const traces = traceCalls(harness);
    expect(traces.map((t) => t.body.type)).toEqual([
      "tool.called",
      "tool.completed",
    ]);
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(1);
    expect(traces[1]!.body.payload).toMatchObject({
      cacheEligible: true,
      cached: false,
      cacheStored: true,
    });

    const store = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body.toolName).toBe("crm.lookupAccount");
    expect(store.body.appId).toBeUndefined();
    expect(store.body.subject).toBeUndefined();
    expect(headerOf(store, "x-punk-app")).toBe("default-app");
    expect(headerOf(store, "x-punk-subject")).toBe("user-1");
    expect(store.body.result).toEqual({ id: "acct_2" });
    expect(store.body.ttlSeconds).toBe(300);
    expect(store.body.sideEffectLevel).toBe(1);
  });

  it("coalesces identical concurrent read-only cache misses", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    let executions = 0;
    let release!: () => void;
    const executionGate = new Promise<void>((resolve) => { release = resolve; });
    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (args: { accountId: string }) => {
        executions++;
        await executionGate;
        return { accountId: args.accountId, plan: "enterprise" };
      },
    });

    const first = lookup({ accountId: "acct_1" }, { runId: "run_coalesce_1" });
    const second = lookup({ accountId: "acct_1" }, { runId: "run_coalesce_2" });
    await Bun.sleep(0);
    expect(executions).toBe(1);
    release();

    const results = await Promise.all([first, second]);
    expect(results).toEqual([
      { accountId: "acct_1", plan: "enterprise" },
      { accountId: "acct_1", plan: "enterprise" },
    ]);
    expect(results[0]).not.toBe(results[1]);
    results[0].plan = "mutated-by-first-caller";
    expect(results[1].plan).toBe("enterprise");
    expect(executions).toBe(1);
    expect(harness.calls.filter((call) => call.url.endsWith("/api/v1/tool-cache/store"))).toHaveLength(1);

    const completions = traceCalls(harness).filter((call) => call.body.type === "tool.completed");
    expect(completions).toHaveLength(2);
    expect(completions.map((call) => call.body.runId).sort()).toEqual(["run_coalesce_1", "run_coalesce_2"]);
    expect(completions.filter((call) => call.body.payload.cacheCoalesced === true)).toHaveLength(1);
    expect(completions.every((call) => call.body.payload.cached === false)).toBe(true);
  });

  it("coordinates before cache lookup so a stale slow miss still joins the leader", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    let checks = 0;
    let releaseStored!: () => void;
    const stored = new Promise<void>((resolve) => { releaseStored = resolve; });
    harness.responder = (async (url: string) => {
      if (url.endsWith("/api/v1/tool-cache/check")) {
        checks++;
        if (checks === 2) {
          await stored;
          await Bun.sleep(20);
        }
        return json({ hit: false });
      }
      if (url.endsWith("/api/v1/tool-cache/store")) releaseStored();
      return json({ ok: true });
    }) as any;

    let executions = 0;
    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async () => {
        executions++;
        await Bun.sleep(5);
        return { plan: "enterprise" };
      },
    });

    await Promise.all([
      lookup({ accountId: "acct_1" }, { runId: "run_skewed_1" }),
      lookup({ accountId: "acct_1" }, { runId: "run_skewed_2" }),
    ]);

    expect(executions).toBe(1);
    expect(harness.calls.filter((call) => call.url.endsWith("/api/v1/tool-cache/check"))).toHaveLength(1);
    expect(harness.calls.filter((call) => call.url.endsWith("/api/v1/tool-cache/store"))).toHaveLength(1);
  });

  it("keeps coalesced JSON results isolated when structuredClone is unavailable", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) =>
      url.endsWith("/api/v1/tool-cache/check") ? json({ hit: false }) : json({ ok: true });
    const savedClone = globalThis.structuredClone;
    globalThis.structuredClone = undefined as any;
    try {
      const lookup = punk.traceTool({
        name: "crm.lookupAccount",
        sideEffectLevel: 1,
        ttlSeconds: 300,
        execute: async () => {
          await Bun.sleep(5);
          return { nested: { plan: "enterprise" } };
        },
      });
      const [first, second] = await Promise.all([
        lookup({ accountId: "acct_1" }, { runId: "run_no_clone_1" }),
        lookup({ accountId: "acct_1" }, { runId: "run_no_clone_2" }),
      ]);
      first.nested.plan = "mutated";
      expect(second.nested.plan).toBe("enterprise");
    } finally {
      globalThis.structuredClone = savedClone;
    }
  });

  it("releases a failed coalesced miss so the next call can retry", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    let executions = 0;
    let release!: () => void;
    const executionGate = new Promise<void>((resolve) => { release = resolve; });
    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async () => {
        executions++;
        if (executions === 1) {
          await executionGate;
          throw new Error("temporary CRM outage");
        }
        return { recovered: true };
      },
    });

    const first = lookup({ accountId: "acct_1" }, { runId: "run_failed_coalesce_1" });
    const second = lookup({ accountId: "acct_1" }, { runId: "run_failed_coalesce_2" });
    await Bun.sleep(0);
    expect(executions).toBe(1);
    release();

    const failures = await Promise.allSettled([first, second]);
    expect(failures.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(executions).toBe(1);
    await expect(lookup({ accountId: "acct_1" }, { runId: "run_failed_coalesce_retry" }))
      .resolves.toEqual({ recovered: true });
    expect(executions).toBe(2);
  });

  it("does not coalesce distinct arguments or side-effecting tools", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    let readExecutions = 0;
    let writeExecutions = 0;
    let release!: () => void;
    const executionGate = new Promise<void>((resolve) => { release = resolve; });
    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (args: { accountId: string }) => {
        readExecutions++;
        await executionGate;
        return args.accountId;
      },
    });
    const update = punk.traceTool({
      name: "crm.updateAccount",
      sideEffectLevel: 2,
      ttlSeconds: 300,
      execute: async () => {
        writeExecutions++;
        await executionGate;
        return { ok: true };
      },
    });

    const work = [
      lookup({ accountId: "acct_1" }, { runId: "run_distinct_1" }),
      lookup({ accountId: "acct_2" }, { runId: "run_distinct_2" }),
      update({ accountId: "acct_1" }, { runId: "run_write_1" }),
      update({ accountId: "acct_1" }, { runId: "run_write_2" }),
    ];
    await Bun.sleep(0);
    expect(readExecutions).toBe(2);
    expect(writeExecutions).toBe(2);
    release();
    await Promise.all(work);

    expect(traceCalls(harness).filter((call) => call.body.payload.cacheCoalesced === true)).toHaveLength(0);
  });

  it("keeps tool execution successful when cache store fails and traces the skipped store", async () => {
    const punk = new Punk({ subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      if (url.endsWith("/api/v1/tool-cache/store")) return json({ ok: "true" });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: (args: { accountId: string }) => ({ id: args.accountId }),
    });

    await expect(lookup({ accountId: "acct_3" }, { runId: "run_store_skip" })).resolves.toEqual({ id: "acct_3" });

    const completed = traceCalls(harness).find((c) => c.body.type === "tool.completed")!;
    expect(completed.body.payload).toMatchObject({
      cacheEligible: true,
      cached: false,
      cacheStored: false,
      result: { id: "acct_3" },
    });
  });

  it("reports a server-declined cache store without treating it as transport failure", async () => {
    const punk = new Punk({ subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) {
        return json({
          hit: false,
          cacheEligible: false,
          reason: "permission_scope_unavailable",
        });
      }
      if (url.endsWith("/api/v1/tool-cache/store")) {
        return json({
          ok: true,
          stored: false,
          cacheEligible: false,
          reason: "permission_scope_unavailable",
        });
      }
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: (args: { accountId: string }) => ({ id: args.accountId }),
    });
    await expect(
      lookup({ accountId: "acct_no_grant" }, { runId: "run_no_grant" }),
    ).resolves.toEqual({ id: "acct_no_grant" });
    expect(traceCalls(harness).at(-1)!.body.payload.cacheStored).toBe(false);
  });

  it("passes schema fingerprints through check, store, and completed traces on cache misses", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      schemaFp: "schema_crm_lookup_v3",
      execute: (args: { accountId: string }) => ({ id: args.accountId }),
    });

    const result = await lookup({ accountId: "acct_3" }, { runId: "run_schema_scope" });
    expect(result).toEqual({ id: "acct_3" });

    const check = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!;
    expect(check.body.schemaFp).toBe("schema_crm_lookup_v3");
    const store = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body.schemaFp).toBe("schema_crm_lookup_v3");
    expect(traceCalls(harness).at(-1)!.body.payload).toMatchObject({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      schemaFp: "schema_crm_lookup_v3",
      result: { id: "acct_3" },
    });
    expect(traceCalls(harness)[0]!.body.payload.schemaFp).toBe("schema_crm_lookup_v3");
  });

  it("normalizes padded tool names before tracing and cache use", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: " crm.lookupAccount ",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: (args: { accountId: string }) => ({ id: args.accountId }),
    });

    await lookup({ accountId: "acct_2" }, { runId: "run_trimmed_tool" });

    expect(traceCalls(harness)[0]!.body.payload.name).toBe("crm.lookupAccount");
    expect(traceCalls(harness)[1]!.body.payload.name).toBe("crm.lookupAccount");
    expect(harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!.body.toolName).toBe("crm.lookupAccount");
    expect(harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!.body.toolName).toBe("crm.lookupAccount");
  });

  it("trims run ids before policy checks, traces, and tool-cache eligibility", async () => {
    const punk = new Punk({ subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: (args: { accountId: string }) => ({ id: args.accountId }),
    });

    await lookup({ accountId: "acct_4" }, { runId: "  run_trimmed  " });

    expect(traceCalls(harness).map((t) => t.body.runId)).toEqual(["run_trimmed", "run_trimmed"]);
    expect(harness.calls.some((c) => c.url.endsWith("/api/v1/tool-cache/check"))).toBe(true);
    expect(harness.calls.some((c) => c.url.endsWith("/api/v1/tool-cache/store"))).toBe(true);
  });

  it("uses withRun as the active trace context when ctx.runId is absent", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });
    const add = punk.traceTool({
      name: "math.add",
      sideEffectLevel: 0,
      execute: (args: { a: number; b: number }) => args.a + args.b,
    });

    expect(punk.currentRunId()).toBeUndefined();
    const result = await punk.withRun(" run_active ", async () => {
      expect(punk.currentRunId()).toBe("run_active");
      return add({ a: 2, b: 4 });
    });

    expect(result).toBe(6);
    expect(punk.currentRunId()).toBeUndefined();
    expect(traceCalls(harness).map((t) => t.body.runId)).toEqual(["run_active", "run_active"]);
    expect(traceCalls(harness).map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
  });

  it("isolates withRun trace context across concurrent requests", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });
    const add = punk.traceTool({
      name: "math.add",
      sideEffectLevel: 0,
      execute: (args: { a: number; b: number }) => args.a + args.b,
    });
    let releaseFirst!: () => void;
    const firstMayTrace = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let finishFirst!: () => void;
    const firstFinished = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });

    const first = punk.withRun("run_first", async () => {
      await firstMayTrace;
      try {
        return await add({ a: 1, b: 2 });
      } finally {
        finishFirst();
      }
    });
    const second = punk.withRun("run_second", async () => {
      releaseFirst();
      await firstFinished;
      return add({ a: 3, b: 4 });
    });

    await expect(Promise.all([first, second])).resolves.toEqual([3, 7]);
    expect(traceCalls(harness).map((t) => [t.body.type, t.body.runId])).toEqual([
      ["tool.called", "run_first"],
      ["tool.completed", "run_first"],
      ["tool.called", "run_second"],
      ["tool.completed", "run_second"],
    ]);
    expect(punk.currentRunId()).toBeUndefined();
  });

  it("restores the outer withRun context after a nested run", async () => {
    const punk = new Punk();
    const observed: Array<string | undefined> = [];

    await punk.withRun("run_outer", async () => {
      observed.push(punk.currentRunId());
      await punk.withRun("run_inner", async () => {
        observed.push(punk.currentRunId());
      });
      observed.push(punk.currentRunId());
    });

    expect(observed).toEqual(["run_outer", "run_inner", "run_outer"]);
    expect(punk.currentRunId()).toBeUndefined();
  });

  it("keeps explicit ctx.runId higher priority than an active withRun id", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });
    const add = punk.traceTool({
      name: "math.add",
      sideEffectLevel: 0,
      execute: (args: { a: number; b: number }) => args.a + args.b,
    });

    await punk.withRun("run_active", () => add({ a: 1, b: 1 }, { runId: " run_explicit " }));

    expect(traceCalls(harness).map((t) => t.body.runId)).toEqual(["run_explicit", "run_explicit"]);
  });

  it("rejects blank tool names before execution", async () => {
    const punk = new Punk();
    expect(() =>
      punk.traceTool({
        name: "   ",
        sideEffectLevel: 1,
        execute: () => ({ ok: true }),
      }),
    ).toThrow(/non-empty tool name/);
    expect(harness.calls.length).toBe(0);
  });

  it("rejects oversized tool names before tracing or cache use", async () => {
    const punk = new Punk();
    expect(() =>
      punk.traceTool({
        name: "x".repeat(121),
        sideEffectLevel: 1,
        ttlSeconds: 300,
        execute: () => ({ ok: true }),
      }),
    ).toThrow(/tool name 120 characters or fewer/);
    expect(harness.calls.length).toBe(0);
  });

  it("rejects malformed schema fingerprints and ignores deprecated permission-scope inputs", async () => {
    const punk = new Punk({ subject: "user-1" });
    expect(() =>
      punk.traceTool({
        name: "crm.lookupAccount",
        sideEffectLevel: 1,
        ttlSeconds: 300,
        schemaFp: " schema_crm ",
        execute: () => ({ ok: true }),
      }),
    ).toThrow(/schemaFp/);

    const deprecated = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      permissionScopeFp: " role-admin ",
      execute: () => ({ ok: true }),
    });
    await expect(
      deprecated({ id: 1 }, { runId: "run_deprecated_scope" }),
    ).resolves.toEqual({ ok: true });

    await expect(
      punk.toolCacheCheck("crm.lookupAccount", { id: 1 }, 1, "schema-v1", " role-admin "),
    ).resolves.toEqual({ hit: false });
    await expect(
      punk.toolCacheStore(
        "crm.lookupAccount",
        { id: 1 },
        { ok: true },
        300,
        1,
        "schema-v1",
        " role-admin ",
      ),
    ).resolves.toBeUndefined();
    const cacheCalls = harness.calls.filter((call) => call.url.includes("/tool-cache/"));
    expect(cacheCalls.length).toBeGreaterThan(0);
    expect(cacheCalls.every((call) => call.body.permissionScopeFp === undefined)).toBe(true);
  });

  it("rejects malformed or oversized SDK tool-cache TTLs before execution", async () => {
    const punk = new Punk({ subject: "user-1" });
    expect(() =>
      punk.traceTool({
        name: "crm.lookupAccount",
        sideEffectLevel: 1,
        ttlSeconds: 0,
        execute: () => ({ ok: true }),
      }),
    ).toThrow(/ttlSeconds.*positive integer/);

    expect(() =>
      punk.traceTool({
        name: "crm.lookupAccount",
        sideEffectLevel: 1,
        ttlSeconds: 999_999,
        execute: () => ({ ok: true }),
      }),
    ).toThrow(/ttlSeconds.*86400 or fewer/);

    expect(harness.calls.length).toBe(0);
  });

  it("does not implicitly create tenant-global tool-cache entries without a subject", async () => {
    const punk = new Punk();
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: true, result: { plan: "cached" } });
      return json({ ok: true });
    };
    let executions = 0;
    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { accountId: string }) => {
        executions++;
        return { plan: "live" };
      },
    });

    const result = await lookup({ accountId: "acct_2" }, { runId: "run_no_subject" });

    expect(result).toEqual({ plan: "live" });
    expect(executions).toBe(1);
    expect(harness.calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
    expect(traceCalls(harness).map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traceCalls(harness).at(-1)!.body.payload).toMatchObject({
      cacheEligible: false,
      cacheSkippedReason: "subject_not_configured",
      cached: false,
    });
  });

  it("emits side_effect.planned and side_effect.executed around level >= 2 execution", async () => {
    const punk = new Punk();
    const order: string[] = [];
    harness.responder = (url, init) => {
      if (url.endsWith("/api/v1/trace") && typeof init.body === "string") {
        order.push(JSON.parse(init.body).type);
      }
      return json({ ok: true });
    };

    const send = punk.traceTool({
      name: "email.send",
      sideEffectLevel: 3,
      execute: async (_args: { to: string }) => {
        order.push("EXECUTE");
        return { sent: true };
      },
    });

    await send({ to: "k@example.com" }, { runId: "run_9" });

    expect(order).toEqual([
      "tool.called",
      "side_effect.planned",
      "EXECUTE",
      "side_effect.executed",
      "tool.completed",
    ]);

    const planned = traceCalls(harness).find(
      (c) => c.body.type === "side_effect.planned",
    )!;
    expect(planned.body.payload).toEqual({
      toolName: "email.send",
      level: 3,
      payload: { to: "k@example.com" },
    });
    const executed = traceCalls(harness).find(
      (c) => c.body.type === "side_effect.executed",
    )!;
    expect(executed.body.payload).toEqual({
      toolName: "email.send",
      level: 3,
      payload: { to: "k@example.com" },
    });
    // level 3 never touches the tool cache
    expect(harness.calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("records resolved idempotency keys as structured write evidence", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });
    let resolverCalls = 0;

    const update = punk.traceTool({
      name: "crm.upsertAccount",
      sideEffectLevel: 2,
      idempotencyKey: (args: { requestId: string; accountId: string }) => {
        resolverCalls++;
        return args.requestId;
      },
      execute: async (args) => ({ accountId: args.accountId, updated: true }),
    });

    await expect(update({ requestId: "req_account_42", accountId: "acct_42" }, { runId: "run_idempotent" }))
      .resolves.toEqual({ accountId: "acct_42", updated: true });

    expect(resolverCalls).toBe(1);
    const traces = traceCalls(harness);
    expect(traces.map((call) => call.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
    expect(traces.every((call) => call.body.payload.idempotencyKey === "req_account_42")).toBe(true);
    expect(traces.find((call) => call.body.type === "side_effect.planned")!.body.payload).toMatchObject({
      toolName: "crm.upsertAccount",
      level: 2,
      idempotencyKey: "req_account_42",
    });
    expect(traces.find((call) => call.body.type === "side_effect.executed")!.body.payload).toMatchObject({
      toolName: "crm.upsertAccount",
      level: 2,
      idempotencyKey: "req_account_42",
    });
  });

  it("keeps idempotency evidence when policy suppresses a write or execution fails", async () => {
    const punk = new Punk();
    harness.responder = (url, init) => {
      if (url.endsWith("/api/v1/trace") && typeof init.body === "string") {
        const body = JSON.parse(init.body);
        if (body.runId === "run_suppressed_key" && body.type === "tool.called") {
          return json({ ok: true, decision: { decision: "deny", reason: "write denied" } });
        }
      }
      return json({ ok: true });
    };

    const update = punk.traceTool({
      name: "crm.updateAccount",
      sideEffectLevel: 2,
      idempotencyKey: (args: { requestId: string }) => args.requestId,
      execute: async (args) => {
        if (args.requestId === "req_failed") throw new Error("upstream timeout");
        return { updated: true };
      },
    });

    await expect(update({ requestId: "req_suppressed" }, { runId: "run_suppressed_key" })).rejects.toThrow(/policy deny/);
    await expect(update({ requestId: "req_failed" }, { runId: "run_failed_key" })).rejects.toThrow("upstream timeout");

    const traces = traceCalls(harness);
    const suppressed = traces.find((call) => call.body.type === "side_effect.suppressed")!;
    expect(suppressed.body.payload.idempotencyKey).toBe("req_suppressed");
    const failed = traces.find((call) =>
      call.body.runId === "run_failed_key" && call.body.type === "tool.completed"
    )!;
    expect(failed.body.payload).toMatchObject({
      idempotencyKey: "req_failed",
      error: { name: "Error", message: "upstream timeout" },
    });
  });

  it("rejects misleading or malformed idempotency configuration before execution", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });

    expect(() => punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      idempotencyKey: (_args: { accountId: string }) => "read_key",
      execute: async () => ({ ok: true }),
    })).toThrow(/only valid for side-effect levels 2 through 4/);

    expect(() => punk.traceTool({
      name: "crm.updateAccount",
      sideEffectLevel: 2,
      idempotencyKey: "fixed_key" as any,
      execute: async () => ({ ok: true }),
    })).toThrow(/idempotencyKey.*function when provided/);

    let executions = 0;
    const update = punk.traceTool({
      name: "crm.updateAccount",
      sideEffectLevel: 2,
      idempotencyKey: (_args: { accountId: string }) => " malformed ",
      execute: async () => {
        executions++;
        return { ok: true };
      },
    });

    await expect(update({ accountId: "acct_1" }, { runId: "run_bad_key" })).rejects.toThrow(/non-empty trimmed string/);
    expect(executions).toBe(0);
    expect(harness.calls).toHaveLength(0);

    // Without a run context there is no evidence to key. Preserve the SDK's
    // documented fail-open behavior and do not invoke an evidence-only
    // resolver that could prevent the customer's tool from executing.
    await expect(update({ accountId: "acct_2" })).resolves.toEqual({ ok: true });
    expect(executions).toBe(1);
    expect(harness.calls).toHaveLength(0);
  });

  it("classifies destructive tool names conservatively before cache or execution", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });

    const destroy = punk.traceTool({
      name: "billing.cancelSubscription",
      sideEffectLevel: 0,
      ttlSeconds: 300,
      execute: async (_args: { accountId: string }) => ({ deleted: true }),
    });

    await destroy({ accountId: "acct_1" }, { runId: "run_delete" });

    const traces = traceCalls(harness);
    expect(traces.map((t) => t.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(4);
    expect(traces.find((t) => t.body.type === "side_effect.planned")!.body.payload.level).toBe(4);
    expect(harness.calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);

    harness.calls = [];
    const accessChange = punk.traceTool({
      name: "iam.inviteOwner",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { email: string }) => ({ invited: true }),
    });

    await accessChange({ email: "owner@example.com" }, { runId: "run_invite" });

    const accessTraces = traceCalls(harness);
    expect(accessTraces[0]!.body.payload.sideEffectLevel).toBe(4);
    expect(accessTraces.find((t) => t.body.type === "side_effect.planned")!.body.payload.level).toBe(4);
    expect(harness.calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("treats invalid side-effect declarations as conservative and disables caching", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });

    const tool = punk.traceTool({
      name: "vendor.customAction",
      sideEffectLevel: "0" as any,
      ttlSeconds: 300,
      execute: async (_args: { id: string }) => ({ ok: true }),
    });

    await tool({ id: "job_1" }, { runId: "run_custom" });

    const traces = traceCalls(harness);
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(3);
    expect(traces.map((t) => t.body.type)).toContain("side_effect.planned");
    expect(harness.calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("treats missing side-effect declarations as conservative even for read-like names", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true });
    let executions = 0;

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      ttlSeconds: 300,
      execute: async (_args: { accountId: string }) => {
        executions++;
        return { plan: "enterprise" };
      },
    });

    await lookup({ accountId: "acct_1" }, { runId: "run_undeclared" });

    expect(executions).toBe(1);
    const traces = traceCalls(harness);
    expect(traces.map((t) => t.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(3);
    expect(harness.calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("records a failed wrapped tool invocation before rethrowing", async () => {
    const punk = new Punk();
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { accountId: string }) => {
        throw new Error("CRM timeout");
      },
    });

    await expect(lookup({ accountId: "acct_down" }, { runId: "run_fail" })).rejects.toThrow("CRM timeout");

    const traces = traceCalls(harness);
    expect(traces.map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traces[1]!.body.payload).toEqual({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      error: { name: "Error", message: "CRM timeout" },
    });
    expect(harness.calls.some((c) => c.url.endsWith("/api/v1/tool-cache/store"))).toBe(false);
  });

  it("records schema fingerprints on failed wrapped tool invocations", async () => {
    const punk = new Punk({ subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      schemaFp: "schema_crm_lookup_v4",
      execute: async (_args: { accountId: string }) => {
        throw new Error("CRM timeout");
      },
    });

    await expect(lookup({ accountId: "acct_down" }, { runId: "run_fail_schema" })).rejects.toThrow("CRM timeout");

    expect(traceCalls(harness)[0]!.body.payload.schemaFp).toBe("schema_crm_lookup_v4");
    expect(traceCalls(harness)[1]!.body.payload).toMatchObject({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      schemaFp: "schema_crm_lookup_v4",
      error: { name: "Error", message: "CRM timeout" },
    });
  });

  it("fails open when trace returns a malformed governance decision", async () => {
    const punk = new Punk();
    let executions = 0;
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/trace")) {
        return json({ ok: true, decision: { decision: "hold_forever", reason: "bad imported policy row" } });
      }
      return json({ ok: true });
    };

    const send = punk.traceTool({
      name: "email.send",
      sideEffectLevel: 3,
      execute: async (_args: { to: string }) => {
        executions++;
        return { sent: true };
      },
    });

    await expect(send({ to: "k@example.com" }, { runId: "run_malformed_decision" })).resolves.toEqual({ sent: true });

    expect(executions).toBe(1);
    expect(traceCalls(harness).map((c) => c.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
  });

  it("does not execute or consult cache when Punk denies a read tool", async () => {
    const punk = new Punk({ subject: "user-1" });
    let executions = 0;
    harness.responder = (url, init) => {
      if (url.endsWith("/api/v1/trace") && typeof init.body === "string") {
        const body = JSON.parse(init.body);
        if (body.type === "tool.called") {
          return json({
            ok: true,
            decision: {
              decision: "deny",
              reason: "read:crm is denied by tenant policy",
              sideEffectLevel: 1,
            },
          });
        }
      }
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookup",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { accountId: string }) => {
        executions++;
        return { plan: "live" };
      },
    });

    await expect(lookup({ accountId: "acct_1" }, { runId: "run_read_deny" })).rejects.toThrow(
      /policy deny/,
    );
    expect(executions).toBe(0);
    expect(harness.calls.some((call) => call.url.includes("/api/v1/tool-cache/"))).toBe(false);
    expect(traceCalls(harness).map((call) => call.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traceCalls(harness).at(-1)!.body.payload.error).toMatchObject({
      name: "PunkPolicyError",
      decision: "deny",
    });
  });

  it("records but does not enforce observe-mode policy denials for read tools", async () => {
    const punk = new Punk({ subject: "user-1" });
    let executions = 0;
    harness.responder = (url, init) => {
      if (url.endsWith("/api/v1/trace") && typeof init.body === "string") {
        const body = JSON.parse(init.body);
        if (body.type === "tool.called") {
          return json({
            ok: true,
            decision: {
              decision: "deny",
              reason: "read:crm is denied by tenant policy",
              sideEffectLevel: 1,
              enforcement: "skipped (observe mode)",
            },
          });
        }
      }
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookup",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (args: { accountId: string }) => {
        executions++;
        return { accountId: args.accountId };
      },
    });

    await expect(lookup({ accountId: "acct_1" }, { runId: "run_read_observe" })).resolves.toEqual({
      accountId: "acct_1",
    });
    expect(executions).toBe(1);
    expect(harness.calls.some((call) => call.url.endsWith("/api/v1/tool-cache/check"))).toBe(true);
    expect(harness.calls.some((call) => call.url.endsWith("/api/v1/tool-cache/store"))).toBe(true);
    expect(traceCalls(harness).map((call) => call.body.type)).toEqual(["tool.called", "tool.completed"]);
  });

  it("records but does not enforce observe-mode policy holds for side-effecting tools", async () => {
    const punk = new Punk();
    let executions = 0;
    harness.responder = (url, init) => {
      if (url.endsWith("/api/v1/trace") && typeof init.body === "string") {
        const body = JSON.parse(init.body);
        if (body.type === "tool.called") {
          return json({
            ok: true,
            decision: {
              decision: "approval_required",
              reason: "level 3 side effects require approval for unverified tier",
              sideEffectLevel: 3,
              enforcement: "skipped (observe mode)",
            },
          });
        }
      }
      return json({ ok: true });
    };

    const send = punk.traceTool({
      name: "email.send",
      sideEffectLevel: 3,
      execute: async (_args: { to: string }) => {
        executions++;
        return { sent: true };
      },
    });

    await expect(send({ to: "k@example.com" }, { runId: "run_write_observe" })).resolves.toEqual({
      sent: true,
    });
    expect(executions).toBe(1);
    expect(traceCalls(harness).map((call) => call.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
  });

  it("does not execute when Punk explicitly holds a side-effecting tool", async () => {
    const punk = new Punk();
    let executions = 0;
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/trace")) {
        return json({
          ok: true,
          decision: {
            decision: "approval_required",
            reason: "level 3 side effects require approval for unverified tier",
          },
        });
      }
      return json({ ok: true });
    };

    const send = punk.traceTool({
      name: "email.send",
      sideEffectLevel: 3,
      execute: async (_args: { to: string }) => {
        executions++;
        return { sent: true };
      },
    });

    await expect(send({ to: "k@example.com" }, { runId: "run_10" })).rejects.toThrow(
      /approval_required/,
    );
    expect(executions).toBe(0);
    expect(traceCalls(harness).map((c) => c.body.type)).toEqual(["tool.called", "side_effect.suppressed", "tool.completed"]);
    const suppressed = traceCalls(harness).at(-1)!;
    expect(suppressed.body.type).toBe("tool.completed");
    expect(suppressed.body.payload.error).toMatchObject({
      name: "PunkPolicyError",
      decision: "approval_required",
    });
    const suppressedSideEffect = traceCalls(harness).find((c) => c.body.type === "side_effect.suppressed")!;
    expect(suppressedSideEffect.body.payload).toMatchObject({
      toolName: "email.send",
      level: 3,
      payload: { to: "k@example.com" },
      decision: "approval_required",
    });
  });

  it("preserves cached null tool results without executing", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: true, result: null });
      return json({ ok: true });
    };

    let executions = 0;
    const lookup = punk.traceTool({
      name: "profile.nickname",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { id: string }) => {
        executions++;
        return "live";
      },
    });

    const result = await lookup({ id: "user-1" }, { runId: "run_cached_null" });

    expect(result).toBeNull();
    expect(executions).toBe(0);
    expect(traceCalls(harness).map((c) => c.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traceCalls(harness).at(-1)!.body.payload).toMatchObject({ cached: true, result: null });
    const check = harness.calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!;
    expect(check.body.sideEffectLevel).toBe(1);
  });

  it("skips all tracing when ctx.runId is absent, but still executes", async () => {
    const punk = new Punk();
    let executed = false;
    const tool = punk.traceTool({
      name: "math.add",
      sideEffectLevel: 0,
      execute: (args: { a: number; b: number }) => {
        executed = true;
        return args.a + args.b;
      },
    });

    const result = await tool({ a: 2, b: 3 });

    expect(result).toBe(5);
    expect(executed).toBe(true);
    expect(traceCalls(harness).length).toBe(0);
  });

  it("does not read or populate the tool cache without a run id", async () => {
    const punk = new Punk();
    let executions = 0;
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) {
        return json({ hit: true, result: { plan: "cached" } });
      }
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { accountId: string }) => {
        executions++;
        return { plan: "live" };
      },
    });

    const result = await lookup({ accountId: "acct_1" });

    expect(result).toEqual({ plan: "live" });
    expect(executions).toBe(1);
    expect(traceCalls(harness)).toEqual([]);
    expect(harness.calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });
});
