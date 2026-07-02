import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { PUNK_CHORUS_MODEL, Punk, punkChorusChat } from "../src/index";

interface RecordedCall {
  url: string;
  init: RequestInit;
  body: any;
}

let calls: RecordedCall[] = [];
let responder: (url: string, init: RequestInit) => Response;
const originalFetch = globalThis.fetch;

function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function headerOf(call: RecordedCall, name: string): string | undefined {
  const headers = (call.init.headers ?? {}) as Record<string, string>;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name.toLowerCase()) return v;
  }
  return undefined;
}

function traceCalls(): RecordedCall[] {
  return calls.filter((c) => c.url.endsWith("/api/v1/trace"));
}

function sampleRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run_123",
    tenantId: "tenant_default",
    appId: "support-triage",
    status: "completed",
    route: "live",
    requestHash: "hash_123",
    inputTokens: 12,
    outputTokens: 4,
    costUsd: 0.001,
    savedUsd: 0,
    ghostSavedUsd: 0,
    latencyMs: 25,
    startedAt: 1_800_000_000_000,
    completedAt: 1_800_000_000_025,
    ...overrides,
  };
}

function sampleArtifact(overrides: Record<string, unknown> = {}) {
  return {
    id: "art_123",
    tenantId: "tenant_default",
    patternId: "pat_123",
    version: 1,
    type: "ruleset_classifier",
    state: "shadowing",
    representation: { dslVersion: 1, kind: "ruleset_classifier" },
    provenance: { synthesizer: "test", sourceRunIds: ["run_123"], holdoutRunIds: [] },
    sideEffectLevel: 0,
    alpha: 3,
    beta: 1,
    confidence: 0.75,
    replayPasses: 2,
    replayFails: 0,
    shadowPasses: 1,
    shadowFails: 0,
    livePasses: 0,
    liveFails: 0,
    estCostUsd: 0,
    estLatencyMs: 1,
    createdAt: 1_800_000_000_000,
    ...overrides,
  };
}

beforeEach(() => {
  calls = [];
  responder = () => json({ ok: true });
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    let body: any;
    if (init?.body && typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, init: init ?? {}, body });
    return responder(url, init ?? {});
  }) as any;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Punk.chat", () => {
  it("sends Authorization and X-Punk-* headers and stream:false", async () => {
    const punk = new Punk({
      apiKey: "sk-test-123",
      app: "support-triage",
      agent: "triage-bot",
      subject: "user-9",
    });
    responder = () =>
      json(
        { choices: [{ message: { content: "hi" } }] },
        { headers: { "x-punk-run-id": "run_1", "x-punk-route": "live" } },
      );

    await punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      temperature: 0,
      max_tokens: 128,
      max_completion_tokens: 64,
      top_p: 0.9,
      tools: [
        {
          type: "function",
          function: {
            name: "crm_lookup",
            description: "Look up an account",
            parameters: { type: "object" },
            sideEffectLevel: 1,
            ttlSeconds: 300,
          },
        },
      ],
    });

    expect(calls.length).toBe(1);
    const call = calls[0]!;
    expect(call.url).toBe("http://localhost:4100/v1/chat/completions");
    expect(call.init.method).toBe("POST");
    expect(headerOf(call, "Authorization")).toBe("Bearer sk-test-123");
    expect(headerOf(call, "X-Punk-App")).toBe("support-triage");
    expect(headerOf(call, "X-Punk-Agent")).toBe("triage-bot");
    expect(headerOf(call, "X-Punk-Subject")).toBe("user-9");
    expect(headerOf(call, "Content-Type")).toBe("application/json");
    expect(call.body.model).toBe("gpt-4o");
    expect(call.body.temperature).toBe(0);
    expect(call.body.max_tokens).toBe(128);
    expect(call.body.max_completion_tokens).toBe(64);
    expect(call.body.top_p).toBe(0.9);
    expect(call.body.tools[0].function.name).toBe("crm_lookup");
    expect(call.body.tools[0].function.sideEffectLevel).toBe(1);
    expect(call.body.stream).toBe(false);
  });

  it("defaults: baseUrl localhost:4100, app default-app, no Authorization", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({ model: "gpt-4o", messages: [] });

    const call = calls[0]!;
    expect(call.url.startsWith("http://localhost:4100/")).toBe(true);
    expect(headerOf(call, "X-Punk-App")).toBe("default-app");
    expect(headerOf(call, "Authorization")).toBeUndefined();
    expect(headerOf(call, "X-Punk-Agent")).toBeUndefined();
  });

  it("trims SDK identity options and drops blank optional identities", async () => {
    const punk = new Punk({
      apiKey: "  sk-test-123  ",
      app: " support-triage ",
      agent: "   ",
      subject: " user-9 ",
    });
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({ model: "gpt-4o", messages: [] });

    const call = calls[0]!;
    expect(headerOf(call, "Authorization")).toBe("Bearer sk-test-123");
    expect(headerOf(call, "X-Punk-App")).toBe("support-triage");
    expect(headerOf(call, "X-Punk-Agent")).toBeUndefined();
    expect(headerOf(call, "X-Punk-Subject")).toBe("user-9");
  });

  it("normalizes custom baseUrl before sending chat requests", async () => {
    const punk = new Punk({ baseUrl: " https://punk.example.test/// " });
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({ model: "gpt-4o", messages: [] });

    expect(calls[0]!.url).toBe("https://punk.example.test/v1/chat/completions");
  });

  it("falls back to localhost when baseUrl is blank", async () => {
    const punk = new Punk({ baseUrl: "   " });
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({ model: "gpt-4o", messages: [] });

    expect(calls[0]!.url).toBe("http://localhost:4100/v1/chat/completions");
  });

  it("parses content from choices and runId/route from response headers", async () => {
    const punk = new Punk();
    responder = () =>
      json(
        {
          id: "chatcmpl-1",
          choices: [{ message: { role: "assistant", content: "the answer" } }],
          usage: { prompt_tokens: 12, completion_tokens: 4 },
        },
        {
          headers: {
            "x-punk-run-id": "run_abc123",
            "x-punk-route": "exact_cache",
          },
        },
      );

    const result = await punk.chat({ model: "gpt-4o", messages: [] });

    expect(result.content).toBe("the answer");
    expect(result.runId).toBe("run_abc123");
    expect(result.route).toBe("exact_cache");
    expect(result.raw.usage.prompt_tokens).toBe(12);
    expect(result.toolCalls).toEqual([]);
  });

  it("does not invent a live route when route evidence is missing", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { role: "assistant", content: "ok" } }] });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] });

    expect(result.route).toBe("unknown");
    expect(result.runId).toBe("");
  });

  it("rejects malformed successful chat payloads instead of returning an empty answer", async () => {
    const punk = new Punk();
    responder = () => json({ id: "chatcmpl-bad", choices: [{ finish_reason: "stop" }] });

    await expect(punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] })).rejects.toThrow(
      /malformed chat response: missing choices\[0\]\.message/,
    );
  });

  it("surfaces refusal text when a compatible response uses null content", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { content: null, refusal: "I cannot help with that." } }] });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] });

    expect(result.content).toBe("I cannot help with that.");
  });

  it("parses text from OpenAI content-part response arrays", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        choices: [
          {
            message: {
              role: "assistant",
              content: [
                { type: "text", text: "first " },
                { type: "refusal", refusal: "not surfaced as answer text" },
                { text: "second" },
              ],
            },
          },
        ],
      });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] });

    expect(result.content).toBe("first second");
  });

  it("exposes OpenAI tool calls from live, plan-cache, or tool-plan artifact responses", async () => {
    const punk = new Punk();
    responder = () =>
      json(
        {
          id: "chatcmpl-1",
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: { name: "crm_lookup", arguments: "{\"account\":\"Acme\"}" },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        },
        {
          headers: {
            "x-punk-run-id": "run_plan",
            "x-punk-route": "plan_cache",
          },
        },
      );

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "find Acme" }] });

    expect(result.content).toBe("");
    expect(result.route).toBe("plan_cache");
    expect(result.toolCalls).toEqual([
      {
        id: "call_1",
        type: "function",
        function: { name: "crm_lookup", arguments: "{\"account\":\"Acme\"}" },
      },
    ]);
  });

  it("normalizes compatible-provider tool call argument objects", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  type: "function",
                  function: { name: "crm_lookup", arguments: { account: "Acme" } },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "find Acme" }] });

    expect(result.toolCalls).toEqual([
      {
        id: "call_0",
        type: "function",
        function: { name: "crm_lookup", arguments: "{\"account\":\"Acme\"}" },
      },
    ]);
  });

  it("reports successful non-JSON gateway responses with request context", async () => {
    const punk = new Punk();
    responder = () =>
      new Response("<html>maintenance</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });

    await expect(
      punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] }),
    ).rejects.toThrow(/Punk API POST \/v1\/chat\/completions returned non-JSON response: 200.*maintenance/);
  });

  it("forwards punk/chorus Chorus options in the OpenAI-style body", async () => {
    const punk = new Punk();
    responder = () =>
      json(
        { choices: [{ message: { content: "chorus answer" } }] },
        { headers: { "x-punk-run-id": "run_chorus", "x-punk-route": "chorus" } },
      );

    const result = await punk.chat(
      punkChorusChat({
        messages: [{ role: "user", content: "Compose an answer with receipts." }],
        temperature: 0,
        budget_limit_usd: 0.25,
        latency_mode: "balanced",
        quality_mode: "maximum_quality",
        policy_profile: "regulated-support",
        receipt_mode: "full",
        circuit_mode: "learn",
        shadow_mode: true,
        audit_level: "full",
        research_mode: "som",
        research_max_queries: 2,
        research_max_sources: 4,
        research_context_chars: 3200,
        live_synthesis_model: "claude-opus-4-8",
        live_synthesis_required: true,
        live_synthesis_max_tokens: 8000,
        local_only: false,
        allowed_model_classes: ["commercial", "frontier", "open_weight"],
        blocked_providers: ["example-blocked-provider"],
        chorus: {
          requestId: "req_123",
          workflowId: "wf_support",
          labels: ["support", "receipt-required"],
        },
      }),
    );

    expect(result.content).toBe("chorus answer");
    expect(result.runId).toBe("run_chorus");
    expect(result.route).toBe("chorus");

    const body = calls[0]!.body;
    expect(body.model).toBe(PUNK_CHORUS_MODEL);
    expect(body.stream).toBe(false);
    expect(body.budget_limit_usd).toBe(0.25);
    expect(body.latency_mode).toBe("balanced");
    expect(body.quality_mode).toBe("maximum_quality");
    expect(body.policy_profile).toBe("regulated-support");
    expect(body.receipt_mode).toBe("full");
    expect(body.circuit_mode).toBe("learn");
    expect(body.shadow_mode).toBe(true);
    expect(body.audit_level).toBe("full");
    expect(body.research_mode).toBe("som");
    expect(body.research_max_queries).toBe(2);
    expect(body.research_max_sources).toBe(4);
    expect(body.research_context_chars).toBe(3200);
    expect(body.live_synthesis_model).toBe("claude-opus-4-8");
    expect(body.live_synthesis_required).toBe(true);
    expect(body.live_synthesis_max_tokens).toBe(8000);
    expect(body.local_only).toBe(false);
    expect(body.allowed_model_classes).toEqual(["commercial", "frontier", "open_weight"]);
    expect(body.blocked_providers).toEqual(["example-blocked-provider"]);
    expect(body.chorus).toEqual({
      requestId: "req_123",
      workflowId: "wf_support",
      labels: ["support", "receipt-required"],
    });
  });

  it("reads receipt and evidence-packet endpoints", async () => {
    const punk = new Punk();
    responder = (url) => {
      if (url.endsWith("/api/v1/receipts/run_chorus")) {
        return json({
          punkReceipt: 1,
          exportedAt: 1_800_000_000_000,
          runId: "run_chorus",
          route: "chorus",
          receipt: { workflowId: "wf_support" },
          ledger: [],
          routeExplanation: null,
        });
      }
      if (url.endsWith("/api/v1/runs/run_chorus/evidence-packet")) {
        return json({
          punkEvidencePacket: 1,
          summary: { runId: "run_chorus" },
          run: sampleRun({ id: "run_chorus", route: "chorus" }),
          integrity: { runId: "run_chorus", valid: true },
          routeExplanation: null,
          chorus: { receipt: { workflowId: "wf_support" }, ledger: [] },
          replay: { available: false, reason: "served route" },
          sideEffects: [],
          auditEvents: [],
          events: [],
        });
      }
      return json({ ok: true });
    };

    await expect(punk.receipt("run_chorus")).resolves.toMatchObject({
      runId: "run_chorus",
      receipt: { workflowId: "wf_support" },
    });
    await expect(punk.evidencePacket("run_chorus")).resolves.toMatchObject({
      punkEvidencePacket: 1,
      summary: { runId: "run_chorus" },
      chorus: { receipt: { workflowId: "wf_support" }, ledger: [] },
    });
  });
});

describe("Punk.traceTool", () => {
  it("short-circuits on a tool-cache hit and traces the cached invocation", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    responder = (url) => {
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
      execute: async (_args: { accountId: string }) => {
        executions++;
        return { plan: "live", seats: 0 };
      },
    });

    const result = await lookup({ accountId: "acct_1" }, { runId: "run_7" });

    expect(executions).toBe(0);
    expect(result).toEqual({ plan: "enterprise", seats: 42 });

    const checkCall = calls.find((c) =>
      c.url.endsWith("/api/v1/tool-cache/check"),
    )!;
    expect(checkCall.body.toolName).toBe("crm.lookupAccount");
    expect(checkCall.body.appId).toBe("support-triage");
    expect(checkCall.body.subject).toBe("user-1");
    expect(checkCall.body.args).toEqual({ accountId: "acct_1" });
    expect(checkCall.body.sideEffectLevel).toBe(1);
    expect(checkCall.body.schemaFp).toBe("schema_crm_v2");

    const traces = traceCalls();
    expect(traces.map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traces[0]!.body.runId).toBe("run_7");
    expect(traces[0]!.body.payload.args).toEqual({ accountId: "acct_1" });
    expect(traces[0]!.body.payload.schemaFp).toBe("schema_crm_v2");
    expect(traces[1]!.body.payload.cached).toBe(true);
    expect(traces[1]!.body.payload.sideEffectLevel).toBe(1);
    expect(traces[1]!.body.payload.schemaFp).toBe("schema_crm_v2");
    // no execution => nothing stored
    expect(calls.some((c) => c.url.endsWith("/api/v1/tool-cache/store"))).toBe(
      false,
    );
  });

  it("treats malformed tool-cache hits without a result as misses", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: true });
      return json({ ok: true });
    };

    let executions = 0;
    const lookup = punk.traceTool({
      name: "profile.nickname",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { id: string }) => {
        executions++;
        return null;
      },
    });

    const result = await lookup({ id: "user-1" }, { runId: "run_malformed_cache" });

    expect(result).toBeNull();
    expect(executions).toBe(1);
    expect(traceCalls().map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
    const store = calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body.result).toBeNull();
    expect(store.body.sideEffectLevel).toBe(1);
  });

  it("on cache miss: traces tool.called + tool.completed and stores the result", async () => {
    const punk = new Punk({ subject: "user-1" });
    responder = (url) => {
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

    const traces = traceCalls();
    expect(traces.map((t) => t.body.type)).toEqual([
      "tool.called",
      "tool.completed",
    ]);
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(1);

    const store = calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body.toolName).toBe("crm.lookupAccount");
    expect(store.body.appId).toBe("default-app");
    expect(store.body.subject).toBe("user-1");
    expect(store.body.result).toEqual({ id: "acct_2" });
    expect(store.body.ttlSeconds).toBe(300);
    expect(store.body.sideEffectLevel).toBe(1);
  });

  it("passes schema fingerprints through check, store, and completed traces on cache misses", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    responder = (url) => {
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

    const check = calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!;
    expect(check.body.schemaFp).toBe("schema_crm_lookup_v3");
    const store = calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body.schemaFp).toBe("schema_crm_lookup_v3");
    expect(traceCalls().at(-1)!.body.payload).toMatchObject({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      schemaFp: "schema_crm_lookup_v3",
      result: { id: "acct_3" },
    });
    expect(traceCalls()[0]!.body.payload.schemaFp).toBe("schema_crm_lookup_v3");
  });

  it("normalizes padded tool names before tracing and cache use", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    responder = (url) => {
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

    expect(traceCalls()[0]!.body.payload.name).toBe("crm.lookupAccount");
    expect(traceCalls()[1]!.body.payload.name).toBe("crm.lookupAccount");
    expect(calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!.body.toolName).toBe("crm.lookupAccount");
    expect(calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!.body.toolName).toBe("crm.lookupAccount");
  });

  it("trims run ids before policy checks, traces, and tool-cache eligibility", async () => {
    const punk = new Punk({ subject: "user-1" });
    responder = (url) => {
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

    expect(traceCalls().map((t) => t.body.runId)).toEqual(["run_trimmed", "run_trimmed"]);
    expect(calls.some((c) => c.url.endsWith("/api/v1/tool-cache/check"))).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/api/v1/tool-cache/store"))).toBe(true);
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
    expect(calls.length).toBe(0);
  });

  it("rejects malformed schema fingerprints before execution", async () => {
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
    expect(calls.length).toBe(0);
  });

  it("caps SDK tool-cache TTLs to the gateway maximum", async () => {
    const punk = new Punk({ subject: "user-1" });
    responder = (url) => {
      if (url.endsWith("/api/v1/tool-cache/check")) return json({ hit: false });
      return json({ ok: true });
    };

    const lookup = punk.traceTool({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      ttlSeconds: 999_999,
      execute: (args: { accountId: string }) => ({ id: args.accountId }),
    });

    await lookup({ accountId: "acct_2" }, { runId: "run_long_ttl" });

    const store = calls.find((c) => c.url.endsWith("/api/v1/tool-cache/store"))!;
    expect(store.body.ttlSeconds).toBe(86_400);
  });

  it("does not implicitly create tenant-global tool-cache entries without a subject", async () => {
    const punk = new Punk();
    responder = (url) => {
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
    expect(calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
    expect(traceCalls().map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
  });

  it("emits side_effect.planned and side_effect.executed around level >= 2 execution", async () => {
    const punk = new Punk();
    const order: string[] = [];
    responder = (url, init) => {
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

    const planned = traceCalls().find(
      (c) => c.body.type === "side_effect.planned",
    )!;
    expect(planned.body.payload).toEqual({
      toolName: "email.send",
      level: 3,
      payload: { to: "k@example.com" },
    });
    const executed = traceCalls().find(
      (c) => c.body.type === "side_effect.executed",
    )!;
    expect(executed.body.payload).toEqual({
      toolName: "email.send",
      level: 3,
      payload: { to: "k@example.com" },
    });
    // level 3 never touches the tool cache
    expect(calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("classifies destructive tool names conservatively before cache or execution", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    const destroy = punk.traceTool({
      name: "billing.cancelSubscription",
      sideEffectLevel: 0,
      ttlSeconds: 300,
      execute: async (_args: { accountId: string }) => ({ deleted: true }),
    });

    await destroy({ accountId: "acct_1" }, { runId: "run_delete" });

    const traces = traceCalls();
    expect(traces.map((t) => t.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(4);
    expect(traces.find((t) => t.body.type === "side_effect.planned")!.body.payload.level).toBe(4);
    expect(calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);

    calls = [];
    const accessChange = punk.traceTool({
      name: "iam.inviteOwner",
      sideEffectLevel: 1,
      ttlSeconds: 300,
      execute: async (_args: { email: string }) => ({ invited: true }),
    });

    await accessChange({ email: "owner@example.com" }, { runId: "run_invite" });

    const accessTraces = traceCalls();
    expect(accessTraces[0]!.body.payload.sideEffectLevel).toBe(4);
    expect(accessTraces.find((t) => t.body.type === "side_effect.planned")!.body.payload.level).toBe(4);
    expect(calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("treats invalid side-effect declarations as conservative and disables caching", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    const tool = punk.traceTool({
      name: "vendor.customAction",
      sideEffectLevel: "0" as any,
      ttlSeconds: 300,
      execute: async (_args: { id: string }) => ({ ok: true }),
    });

    await tool({ id: "job_1" }, { runId: "run_custom" });

    const traces = traceCalls();
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(3);
    expect(traces.map((t) => t.body.type)).toContain("side_effect.planned");
    expect(calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("treats missing side-effect declarations as conservative even for read-like names", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });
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
    const traces = traceCalls();
    expect(traces.map((t) => t.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
    expect(traces[0]!.body.payload.sideEffectLevel).toBe(3);
    expect(calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });

  it("records a failed wrapped tool invocation before rethrowing", async () => {
    const punk = new Punk();
    responder = (url) => {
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

    const traces = traceCalls();
    expect(traces.map((t) => t.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traces[1]!.body.payload).toEqual({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      error: { name: "Error", message: "CRM timeout" },
    });
    expect(calls.some((c) => c.url.endsWith("/api/v1/tool-cache/store"))).toBe(false);
  });

  it("records schema fingerprints on failed wrapped tool invocations", async () => {
    const punk = new Punk({ subject: "user-1" });
    responder = (url) => {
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

    expect(traceCalls()[0]!.body.payload.schemaFp).toBe("schema_crm_lookup_v4");
    expect(traceCalls()[1]!.body.payload).toMatchObject({
      name: "crm.lookupAccount",
      sideEffectLevel: 1,
      schemaFp: "schema_crm_lookup_v4",
      error: { name: "Error", message: "CRM timeout" },
    });
  });

  it("fails open when trace returns a malformed governance decision", async () => {
    const punk = new Punk();
    let executions = 0;
    responder = (url) => {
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
    expect(traceCalls().map((c) => c.body.type)).toEqual([
      "tool.called",
      "side_effect.planned",
      "side_effect.executed",
      "tool.completed",
    ]);
  });

  it("does not execute when Punk explicitly holds a side-effecting tool", async () => {
    const punk = new Punk();
    let executions = 0;
    responder = (url) => {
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
    expect(traceCalls().map((c) => c.body.type)).toEqual(["tool.called", "side_effect.suppressed", "tool.completed"]);
    const suppressed = traceCalls().at(-1)!;
    expect(suppressed.body.type).toBe("tool.completed");
    expect(suppressed.body.payload.error).toMatchObject({
      name: "PunkPolicyError",
      decision: "approval_required",
    });
    const suppressedSideEffect = traceCalls().find((c) => c.body.type === "side_effect.suppressed")!;
    expect(suppressedSideEffect.body.payload).toMatchObject({
      toolName: "email.send",
      level: 3,
      payload: { to: "k@example.com" },
      decision: "approval_required",
    });
  });

  it("preserves cached null tool results without executing", async () => {
    const punk = new Punk({ app: "support-triage", subject: "user-1" });
    responder = (url) => {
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
    expect(traceCalls().map((c) => c.body.type)).toEqual(["tool.called", "tool.completed"]);
    expect(traceCalls().at(-1)!.body.payload).toMatchObject({ cached: true, result: null });
    const check = calls.find((c) => c.url.endsWith("/api/v1/tool-cache/check"))!;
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
    expect(traceCalls().length).toBe(0);
  });

  it("does not read or populate the tool cache without a run id", async () => {
    const punk = new Punk();
    let executions = 0;
    responder = (url) => {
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
    expect(traceCalls()).toEqual([]);
    expect(calls.some((c) => c.url.includes("/api/v1/tool-cache/"))).toBe(false);
  });
});

describe("error handling", () => {
  it("throws an informative Error on non-2xx, including body text", async () => {
    const punk = new Punk();
    responder = () =>
      new Response("pattern store unavailable", {
        status: 503,
        statusText: "Service Unavailable",
      });

    await expect(punk.savings()).rejects.toThrow(
      /GET \/api\/v1\/savings failed: 503.*pattern store unavailable/,
    );
  });

  it("prefers structured gateway error messages over terse error codes", async () => {
    const punk = new Punk();
    responder = () =>
      new Response(
        JSON.stringify({
          error: "plan_limit",
          message: "Your free plan allows 1 workflow. Upgrade to add more.",
        }),
        {
          status: 403,
          statusText: "Forbidden",
        },
      );

    await expect(punk.learningTick()).rejects.toThrow(
      /403.*Your free plan allows 1 workflow\. Upgrade to add more\. \(plan_limit\)/,
    );
  });

  it("throws on non-2xx chat responses", async () => {
    const punk = new Punk({ apiKey: "sk-bad" });
    responder = () =>
      new Response(JSON.stringify({ error: "invalid api key" }), {
        status: 401,
        statusText: "Unauthorized",
      });

    await expect(
      punk.chat({ model: "gpt-4o", messages: [] }),
    ).rejects.toThrow(/401.*invalid api key/);
  });

  it("includes gateway run evidence headers on non-2xx errors", async () => {
    const punk = new Punk();
    responder = () =>
      new Response(
        JSON.stringify({
          error: {
            type: "punk_policy_blocked",
            code: "policy_blocked",
            message: "Blocked by Punk policy: web writes denied",
          },
        }),
        {
          status: 403,
          statusText: "Forbidden",
          headers: {
            "x-punk-run-id": "run_blocked",
            "x-punk-route": "blocked",
          },
        },
      );

    await expect(
      punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "send email" }] }),
    ).rejects.toThrow(
      /403 Forbidden \(run run_blocked, route blocked\).*Blocked by Punk policy: web writes denied/,
    );
  });

  it("wraps transport failures with method, path, and base URL context", async () => {
    const punk = new Punk({ baseUrl: "http://localhost:1" });
    globalThis.fetch = (async () => {
      throw new Error("ECONNREFUSED");
    }) as any;

    await expect(punk.savings()).rejects.toThrow(
      /Punk API GET \/api\/v1\/savings could not reach http:\/\/localhost:1: ECONNREFUSED/,
    );
  });

  it("sends correction feedback with the gateway's correction payload shape", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    await punk.feedback("run_123", -1, "  category should be billing  ");

    const call = calls[0]!;
    expect(call.url).toBe("http://localhost:4100/api/v1/runs/run_123/feedback");
    expect(call.body).toEqual({
      type: "correction",
      correction: "category should be billing",
    });
  });

  it("rejects blank run and artifact ids before issuing resource requests", async () => {
    const punk = new Punk();

    await expect(punk.feedback("   ", 1)).rejects.toThrow(/non-empty run id/);
    await expect(punk.trace("", "tool.called", {})).rejects.toThrow(/non-empty run id/);
    await expect(punk.promoteArtifact(" \n ")).rejects.toThrow(/non-empty artifact id/);

    expect(calls.length).toBe(0);
  });

  it("trims resource ids before building SDK endpoint paths", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    await punk.feedback("  run_123  ", 1);

    expect(calls[0]!.url).toBe("http://localhost:4100/api/v1/runs/run_123/feedback");
  });

  it("requires feedback acknowledgements to be explicit successes", async () => {
    const punk = new Punk();
    responder = () => json({ ok: false });

    await expect(punk.feedback("run_123", 1)).rejects.toThrow(
      /POST \/api\/v1\/runs\/run_123\/feedback returned malformed response: missing ok true/,
    );
  });

  it("does not turn malformed pattern/artifact lists into empty operator state", async () => {
    const punk = new Punk();
    responder = (url) => {
      if (url.endsWith("/api/v1/patterns")) return json({ ok: true });
      if (url.endsWith("/api/v1/artifacts")) return json({ artifacts: null });
      return json({ ok: true });
    };

    await expect(punk.patterns()).rejects.toThrow(
      /GET \/api\/v1\/patterns returned malformed response: missing patterns array/,
    );
    await expect(punk.artifacts()).rejects.toThrow(
      /GET \/api\/v1\/artifacts returned malformed response: missing artifacts array/,
    );
  });

  it("does not trust malformed savings rollups", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        tenantId: "tenant_default",
        totalRuns: 3,
        liveRuns: 1,
        optimizedRuns: 1,
        blockedRuns: 0,
        totalCostUsd: 0.01,
        totalSavedUsd: 0.02,
        ghostSavedUsd: 0,
        totalSavedMs: 25,
        cacheHits: 2,
        artifactHits: 0,
        cacheHitRate: 1.2,
        artifactHitRate: 0,
        somTokensSaved: 0,
      });

    await expect(punk.savings()).rejects.toThrow(
      /GET \/api\/v1\/savings returned malformed response: cacheHitRate must be between 0 and 1/,
    );
  });

  it("does not trust malformed run detail envelopes", async () => {
    const punk = new Punk();
    responder = () => json({ run: sampleRun({ status: "mystery" }), events: [], sideEffects: [] });

    await expect(punk.runDetail("run_123")).rejects.toThrow(
      /GET \/api\/v1\/runs\/run_123 returned malformed response: run\.status must be running\|completed\|failed\|blocked/,
    );
  });

  it("does not trust malformed artifact detail envelopes", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        artifact: sampleArtifact({ confidence: 1.4 }),
        evaluations: [],
        pattern: null,
        promotionGate: { eligible: false, autoPromotable: false, reasons: [] },
      });

    await expect(punk.artifactDetail("art_123")).rejects.toThrow(
      /GET \/api\/v1\/artifacts\/art_123 returned malformed response: artifact\.confidence must be between 0 and 1/,
    );
  });

  it("does not trust malformed receipt and evidence-packet envelopes", async () => {
    const punk = new Punk();
    responder = (url) => {
      if (url.endsWith("/api/v1/receipts/run_123")) {
        return json({ runId: "run_123", receipt: {}, ledger: [] });
      }
      return json({
        punkEvidencePacket: 1,
        summary: { runId: "run_123" },
        integrity: { valid: true },
        replay: { available: false },
        sideEffects: [],
        auditEvents: [],
        events: [],
      });
    };

    await expect(punk.receipt("run_123")).rejects.toThrow(
      /GET \/api\/v1\/receipts\/run_123 returned malformed response: missing punkReceipt marker/,
    );
    await expect(punk.evidencePacket("run_123")).rejects.toThrow(
      /GET \/api\/v1\/runs\/run_123\/evidence-packet returned malformed response: missing run object/,
    );
  });

  it("does not trust malformed learning tick responses", async () => {
    const punk = new Punk();
    responder = () => json({ artifactsSynthesized: 1, promotionsEligible: "art_1", autoPromoted: [] });

    await expect(punk.learningTick()).rejects.toThrow(
      /POST \/api\/v1\/learning\/tick returned malformed response: missing promotionsEligible array/,
    );
  });

  it("does not trust malformed cache stats rows", async () => {
    const punk = new Punk();
    responder = () => json({ stats: [{ cacheType: "exact_response", entries: 1.5, hits: 0 }] });

    await expect(punk.cacheStats()).rejects.toThrow(
      /GET \/api\/v1\/cache\/stats returned malformed response: stats\[0\]\.entries must be a non-negative integer/,
    );
  });

  it("does not report malformed promotion responses as successful promotions", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    await expect(punk.promoteArtifact("art_123")).rejects.toThrow(
      /POST \/api\/v1\/artifacts\/art_123\/promote returned malformed response: missing artifact object/,
    );
  });

  it("rejects malformed successful SOM fetch payloads", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        source: "builtin",
        cached: false,
        url: "https://example.com",
        requestedUrl: "https://example.com",
        htmlBytes: 100,
        somBytes: 20,
        tokensSavedEstimate: 10,
        context: "ctx",
      });

    await expect(punk.fetchSom("https://example.com")).rejects.toThrow(
      /POST \/api\/v1\/web\/fetch returned malformed response: missing som object/,
    );
  });

  it("preserves final and requested SOM URLs from web fetch responses", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        som: { regions: [], url: "https://example.com/final" },
        source: "builtin",
        cached: false,
        url: "https://example.com/final",
        requestedUrl: "https://example.com/start",
        htmlBytes: 100,
        somBytes: 20,
        tokensSavedEstimate: 20,
        context: "ctx",
      });

    const out = await punk.fetchSom("https://example.com/start");

    expect(out.requestedUrl).toBe("https://example.com/start");
    expect(out.url).toBe("https://example.com/final");
  });

  it("rejects successful SOM fetch payloads that omit URL identity", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        som: { regions: [], url: "https://example.com/final" },
        source: "builtin",
        cached: false,
        htmlBytes: 100,
        somBytes: 20,
        tokensSavedEstimate: 20,
        context: "ctx",
      });

    await expect(punk.fetchSom("https://example.com/start")).rejects.toThrow(
      /POST \/api\/v1\/web\/fetch returned malformed response: missing url string/,
    );
  });
});

describe("Punk.web sessions", () => {
  it("openSession POSTs the url with auth headers", async () => {
    const punk = new Punk({ apiKey: "sk-test-123" });
    responder = () =>
      json({
        sessionId: "wsess_abc",
        som: { regions: [] },
        source: "builtin",
        session: {
          id: "wsess_abc",
          url: "https://example.com/pricing",
          source: "builtin",
          openedAt: 20,
          ageMs: 1,
        },
        context: "ctx",
      });

    const out = await punk.web.openSession("https://example.com/pricing");

    expect(out.sessionId).toBe("wsess_abc");
    expect(out.source).toBe("builtin");
    expect(out.session.url).toBe("https://example.com/pricing");
    const call = calls.find((c) => c.url.endsWith("/api/v1/web/sessions"))!;
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ url: "https://example.com/pricing" });
    expect(headerOf(call, "authorization")).toBe("Bearer sk-test-123");
  });

  it("rejects malformed successful openSession payloads", async () => {
    const punk = new Punk();
    responder = () => json({ som: { regions: [] }, source: "builtin", context: "ctx" });

    await expect(punk.web.openSession("https://example.com")).rejects.toThrow(
      /POST \/api\/v1\/web\/sessions returned malformed response: missing sessionId string/,
    );
  });

  it("act POSTs the intent to the session-scoped act endpoint", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        result: { ok: true, action: "click", target: "e_123", navigated: true, url: "https://x/y" },
        som: { regions: [] },
        session: { id: "wsess_abc", url: "https://x/y", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "ctx",
      });

    const out = await punk.web.act("wsess_abc", { action: "click", target: "e_123" });

    expect(out.result.ok).toBe(true);
    expect(out.session.url).toBe("https://x/y");
    const call = calls.find((c) => c.url.endsWith("/api/v1/web/sessions/wsess_abc/act"))!;
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ intent: { action: "click", target: "e_123" } });
  });

  it("rejects web action responses for the wrong session", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        result: { ok: true, action: "click", target: "e_123", navigated: true, url: "https://x/y" },
        som: { regions: [] },
        session: { id: "wsess_other", url: "https://x/y", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "ctx",
      });

    await expect(punk.web.act("wsess_abc", { action: "click", target: "e_123" })).rejects.toThrow(
      /session\.id does not match requested session/,
    );
  });

  it("rejects blank web session ids before issuing action requests", async () => {
    const punk = new Punk();

    await expect(punk.web.act("  ", { action: "click", target: "e_123" })).rejects.toThrow(
      /non-empty web session id/,
    );
    await expect(punk.web.closeSession("")).rejects.toThrow(/non-empty web session id/);

    expect(calls.length).toBe(0);
  });

  it("rejects malformed successful web action payloads", async () => {
    const punk = new Punk();
    responder = () => json({ result: { ok: true }, som: { regions: [] }, session: { id: "wsess_abc", url: "https://x", source: "builtin", openedAt: 20, ageMs: 1 }, context: "ctx" });

    await expect(punk.web.act("wsess_abc", { action: "click", target: "e_123" })).rejects.toThrow(
      /POST \/api\/v1\/web\/sessions\/wsess_abc\/act returned malformed response: result.action must be click\|type\|select\|submit/,
    );
  });

  it("act exposes posted form fields from submit results", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        result: {
          ok: true,
          action: "submit",
          target: "r_form",
          navigated: true,
          url: "https://x/thanks",
          posted: { email: "kc@example.com", plan: "pro" },
        },
        som: { regions: [] },
        session: { id: "wsess_abc", url: "https://x/thanks", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "ctx",
      });

    const out = await punk.web.act("wsess_abc", { action: "submit", target: "r_form" });

    expect(out.result.posted?.email).toBe("kc@example.com");
    expect(out.result.posted?.plan).toBe("pro");
  });

  it("act carries the value for type/select intents", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        result: { ok: true, action: "type", target: "e_email", url: "https://x/form" },
        som: { regions: [] },
        session: { id: "wsess_abc", url: "https://x/form", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "",
      });

    await punk.web.act("wsess_abc", { action: "type", target: "e_email", value: "k@g.co" });

    const call = calls.at(-1)!;
    expect(call.body.intent).toEqual({ action: "type", target: "e_email", value: "k@g.co" });
  });

  it("closeSession issues DELETE and listSessions issues GET", async () => {
    const punk = new Punk();
    responder = (url) => (url.endsWith("/api/v1/web/sessions") ? json({
      sessions: [
        {
          id: "wsess_new",
          url: "https://example.com/new",
          source: "builtin",
          openedAt: 20,
          ageMs: 1,
        },
      ],
    }) : json({ ok: true }));

    await punk.web.closeSession("wsess_abc");
    const del = calls.at(-1)!;
    expect(del.init.method).toBe("DELETE");
    expect(del.url.endsWith("/api/v1/web/sessions/wsess_abc")).toBe(true);

    const listed = await punk.web.listSessions();
    expect(listed.sessions[0]!.id).toBe("wsess_new");
    expect(calls.at(-1)!.init.method).toBe("GET");
  });

  it("rejects malformed successful closeSession payloads", async () => {
    const punk = new Punk();
    responder = () => json({ ok: false });

    await expect(punk.web.closeSession("wsess_abc")).rejects.toThrow(
      /DELETE \/api\/v1\/web\/sessions\/wsess_abc returned malformed response: missing ok true/,
    );
  });

  it("rejects malformed successful session lists", async () => {
    const punk = new Punk();
    responder = () => json({ sessions: [{ id: "wsess_bad", source: "builtin", openedAt: 20, ageMs: 1 }] });

    await expect(punk.web.listSessions()).rejects.toThrow(
      /GET \/api\/v1\/web\/sessions returned malformed response: sessions\[0\]\.url must be a non-empty string/,
    );
  });

  it("surfaces policy 403s from governed submits", async () => {
    const punk = new Punk();
    responder = () =>
      new Response(JSON.stringify({ error: "Blocked by Punk policy: web writes denied" }), {
        status: 403,
        statusText: "Forbidden",
      });

    await expect(
      punk.web.act("wsess_abc", { action: "submit", target: "r_form" }),
    ).rejects.toThrow(/403.*Blocked by Punk policy/);
  });
});

describe("Punk.mcp", () => {
  it("validates MCP server list and create responses instead of masking malformed state", async () => {
    const punk = new Punk();
    responder = (url) => {
      if (url.endsWith("/api/v1/mcp/servers") && calls.at(-1)?.init.method === "POST") {
        return json({ server: { id: "", name: "GitHub", transport: "http" } });
      }
      return json({ ok: true });
    };

    await expect(punk.mcp.listServers()).rejects.toThrow(
      /GET \/api\/v1\/mcp\/servers returned malformed response: missing servers array/,
    );
    await expect(
      punk.mcp.createServer({ name: "GitHub", transport: "http", url: "https://example.com/mcp" }),
    ).rejects.toThrow(
      /POST \/api\/v1\/mcp\/servers returned malformed response: server\.id must be a non-empty string/,
    );
  });

  it("trims MCP server ids before testing connections", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true, tools: [] });

    await punk.mcp.testServer("  mcp_123  ");

    expect(calls[0]!.url).toBe("http://localhost:4100/api/v1/mcp/servers/mcp_123/test");
  });
});
