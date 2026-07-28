import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { PUNK_CHORUS_MODEL, Punk, PunkApiResponseError, punkChorusChat } from "../src/index";
import type { AnthropicMessageStreamChunk, ChatContentPart, ChatStreamChunk, RouteExplanation, SideEffectRecord } from "../src/index";
import { createPunkAnthropicConfig } from "../src/anthropic";
import { createPunkLangChainConfig } from "../src/langchain";
import { createPunkOpenAIConfig } from "../src/openai";
import { createPunkOpenRouterConfig, openRouterChat, openRouterModel } from "../src/openrouter";
import {
  createPunkOpenAICompatibleConfig,
  createPunkVercelAIConfig,
} from "../src/vercel";

interface RecordedCall {
  url: string;
  init: RequestInit;
  body: any;
}

let calls: RecordedCall[] = [];
let responder: (url: string, init: RequestInit) => Response;
const originalFetch = globalThis.fetch;
const sdkEnvKeys = ["PUNK_BASE_URL", "PUNK_API_KEY", "PUNK_APP", "PUNK_AGENT", "PUNK_SUBJECT"] as const;
const originalSdkEnv = Object.fromEntries(sdkEnvKeys.map((key) => [key, process.env[key]])) as Record<
  (typeof sdkEnvKeys)[number],
  string | undefined
>;

function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function sse(frames: string[], init?: ResponseInit): Response {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(enc.encode(frame));
        controller.close();
      },
    }),
    {
      status: 200,
      headers: { "content-type": "text/event-stream" },
      ...init,
    },
  );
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

function samplePattern(overrides: Record<string, unknown> = {}) {
  return {
    id: "pat_123",
    tenantId: "tenant_default",
    appId: "support-triage",
    name: "Support triage",
    state: "shadowing",
    fingerprint: "fp_123",
    taskClass: "schema_deterministic",
    riskLevel: 0,
    runCount: 12,
    totalCostUsd: 0.12,
    avgCostUsd: 0.01,
    avgLatencyMs: 250,
    stabilityScore: 0.95,
    optimizableScore: 0.8,
    exampleRunIds: ["run_123"],
    createdAt: 1_800_000_000_000,
    updatedAt: 1_800_000_000_500,
    ...overrides,
  };
}

function sampleLearningReport(overrides: Record<string, unknown> = {}) {
  return {
    ranAt: 1_800_000_000_000,
    tenantId: "tenant_default",
    patternsDiscovered: 1,
    patternsCandidate: 1,
    artifactsSynthesized: 1,
    synthesisReports: [],
    replaysRun: 2,
    artifactsPassedReplay: 1,
    artifactsFailedReplay: 0,
    promotionsEligible: ["art_123"],
    autoPromoted: [],
    canaryAdvanced: [],
    degraded: [],
    quarantined: [],
    notes: [],
    topOpportunities: [],
    ...overrides,
  };
}

beforeEach(() => {
  for (const key of sdkEnvKeys) delete process.env[key];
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
  for (const key of sdkEnvKeys) {
    const value = originalSdkEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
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
      cacheBypass: true,
      temperature: 0,
      max_tokens: 128,
      max_completion_tokens: 64,
      top_p: 0.9,
      safety_identifier: "hashed-user-9",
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
    expect(call.url).toBe("https://app.punktechnologies.com/v1/chat/completions");
    expect(call.init.method).toBe("POST");
    expect(headerOf(call, "Authorization")).toBe("Bearer sk-test-123");
    expect(headerOf(call, "X-Punk-App")).toBe("support-triage");
    expect(headerOf(call, "X-Punk-Agent")).toBe("triage-bot");
    expect(headerOf(call, "X-Punk-Subject")).toBe("user-9");
    expect(headerOf(call, "X-Punk-Cache-Bypass")).toBe("true");
    expect(headerOf(call, "Content-Type")).toBe("application/json");
    expect(call.body.model).toBe("gpt-4o");
    expect(call.body.temperature).toBe(0);
    expect(call.body.max_tokens).toBe(128);
    expect(call.body.max_completion_tokens).toBe(64);
    expect(call.body.top_p).toBe(0.9);
    expect(call.body.safety_identifier).toBe("hashed-user-9");
    expect(call.body.tools[0].function.name).toBe("crm_lookup");
    expect(call.body.tools[0].function.sideEffectLevel).toBe(1);
    expect(call.body.cacheBypass).toBeUndefined();
    expect(call.body.stream).toBe(false);
  });

  it("sends typed OpenAI multimodal input parts unchanged", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { content: "inspected" } }] });
    const content: ChatContentPart[] = [
      { type: "text", text: "Inspect these inputs" },
      { type: "input_text", text: "Preserve provider-compatible aliases" },
      {
        type: "image_url",
        image_url: { url: "https://cdn.example.test/screenshot.png", detail: "high" },
      },
      { type: "input_image", image_url: "https://cdn.example.test/diagram.png" },
      { type: "image", file_id: "file_image_123" },
      { type: "input_file", file_id: "file_123" },
      { type: "file", file: { filename: "notes.txt", file_data: "bm90ZXM=" } },
      {
        type: "input_audio",
        input_audio: { data: "ZmFrZS1hdWRpbw==", format: "wav" },
      },
      { type: "audio", audio: { file_id: "file_audio_123" } },
    ];

    await punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content }],
    });

    expect(calls[0]!.body.messages[0].content).toEqual(content);
  });

  it("forwards cancellation to every model request without serializing the signal", async () => {
    const punk = new Punk();
    const controller = new AbortController();
    responder = (url, init) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/v1/messages")) {
        return body.stream
          ? sse(['event: message_stop\ndata: {"type":"message_stop"}\n\n'])
          : json({ content: [{ type: "text", text: "ok" }] });
      }
      return body.stream
        ? sse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', "data: [DONE]\n\n"])
        : json({ choices: [{ message: { content: "ok" } }] });
    };

    await punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "buffered OpenAI" }],
      signal: controller.signal,
    });
    for await (const _chunk of punk.streamChat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "streamed OpenAI" }],
      signal: controller.signal,
    })) {
      // Drain the stream so transport initialization and parsing both run.
    }
    await punk.messages({
      model: "claude-sonnet-4-6",
      max_tokens: 32,
      messages: [{ role: "user", content: "buffered Anthropic" }],
      signal: controller.signal,
    });
    for await (const _chunk of punk.streamMessages({
      model: "claude-sonnet-4-6",
      max_tokens: 32,
      messages: [{ role: "user", content: "streamed Anthropic" }],
      signal: controller.signal,
    })) {
      // Drain the stream so transport initialization and parsing both run.
    }

    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.init.signal).toBe(controller.signal);
      expect(call.body.signal).toBeUndefined();
    }
  });

  it("settles streaming cancellation before headers when a transport ignores abort and releases late bodies", async () => {
    const punk = new Punk();
    const openAIController = new AbortController();
    const anthropicController = new AbortController();
    const openAIReason = new Error("cancel OpenAI connection");
    const anthropicReason = new Error("cancel Anthropic connection");
    const receivedSignals: AbortSignal[] = [];
    const release: Array<(response: Response) => void> = [];
    let cancelled = 0;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignals.push(init?.signal as AbortSignal);
      return new Promise<Response>((resolve) => {
        release.push(resolve);
      });
    }) as typeof fetch;

    const consumeOpenAI = async () => {
      for await (const _chunk of punk.streamChat({
        model: "gpt-4o",
        messages: [{ role: "user", content: "cancel before headers" }],
        signal: openAIController.signal,
      })) {
        // No compatible response can arrive before cancellation.
      }
    };
    const consumeAnthropic = async () => {
      for await (const _chunk of punk.streamMessages({
        model: "claude-sonnet-4-6",
        max_tokens: 32,
        messages: [{ role: "user", content: "cancel before headers" }],
        signal: anthropicController.signal,
      })) {
        // No compatible response can arrive before cancellation.
      }
    };

    const startedAt = performance.now();
    const pending = [
      consumeOpenAI().then(() => null, (error) => error),
      consumeAnthropic().then(() => null, (error) => error),
    ];
    openAIController.abort(openAIReason);
    anthropicController.abort(anthropicReason);
    const failures = await Promise.all(pending);

    expect(performance.now() - startedAt).toBeLessThan(200);
    expect(failures).toEqual([openAIReason, anthropicReason]);
    expect(receivedSignals).toEqual([
      openAIController.signal,
      anthropicController.signal,
    ]);
    expect(receivedSignals.every((signal) => signal.aborted)).toBe(true);

    for (const settle of release) {
      settle(new Response(new ReadableStream<Uint8Array>({
        start() {},
        cancel() {
          cancelled++;
        },
      })));
    }
    await Bun.sleep(0);
    expect(cancelled).toBe(2);
  });

  it("settles streaming cancellation during stalled SSE bodies and keeps later streams healthy", async () => {
    const punk = new Punk();
    let cancelled = 0;
    responder = () => new Response(new ReadableStream<Uint8Array>({
      start() {},
      cancel() {
        cancelled++;
      },
    }), {
      headers: {
        "content-type": "text/event-stream",
        "x-punk-run-id": "run_stalled",
        "x-punk-route": "live",
      },
    });

    const openAIController = new AbortController();
    const anthropicController = new AbortController();
    const openAIReason = new Error("cancel OpenAI body");
    const anthropicReason = new Error("cancel Anthropic body");
    const consumeOpenAI = async () => {
      for await (const _chunk of punk.streamChat({
        model: "gpt-4o",
        messages: [{ role: "user", content: "cancel stalled body" }],
        signal: openAIController.signal,
      })) {
        // The body stalls before its first frame.
      }
    };
    const consumeAnthropic = async () => {
      for await (const _chunk of punk.streamMessages({
        model: "claude-sonnet-4-6",
        max_tokens: 32,
        messages: [{ role: "user", content: "cancel stalled body" }],
        signal: anthropicController.signal,
      })) {
        // The body stalls before its first frame.
      }
    };

    const startedAt = performance.now();
    const pending = [
      consumeOpenAI().then(() => null, (error) => error),
      consumeAnthropic().then(() => null, (error) => error),
    ];
    await Bun.sleep(0);
    openAIController.abort(openAIReason);
    anthropicController.abort(anthropicReason);
    const failures = await Promise.all(pending);

    expect(performance.now() - startedAt).toBeLessThan(200);
    expect(failures).toEqual([openAIReason, anthropicReason]);
    await Bun.sleep(0);
    expect(cancelled).toBe(2);

    responder = (url) => url.endsWith("/v1/messages")
      ? sse(['event: message_stop\ndata: {"type":"message_stop"}\n\n'])
      : sse(['data: {"choices":[{"delta":{"content":"recovered"}}]}\n\n', "data: [DONE]\n\n"]);
    const recoveredOpenAI: ChatStreamChunk[] = [];
    for await (const chunk of punk.streamChat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "healthy follow-up" }],
    })) recoveredOpenAI.push(chunk);
    const recoveredAnthropic: AnthropicMessageStreamChunk[] = [];
    for await (const chunk of punk.streamMessages({
      model: "claude-sonnet-4-6",
      max_tokens: 32,
      messages: [{ role: "user", content: "healthy follow-up" }],
    })) recoveredAnthropic.push(chunk);

    expect(recoveredOpenAI.map((chunk) => chunk.content).join("")).toBe("recovered");
    expect(recoveredOpenAI.at(-1)?.type).toBe("done");
    expect(recoveredAnthropic.at(-1)?.type).toBe("done");
  });

  it("settles streaming cancellation while reading stalled gateway error bodies", async () => {
    const punk = new Punk();
    let cancelled = 0;
    responder = () => new Response(new ReadableStream<Uint8Array>({
      start() {},
      cancel() {
        cancelled++;
      },
    }), { status: 503, statusText: "Service Unavailable" });
    const openAIController = new AbortController();
    const anthropicController = new AbortController();
    const openAIReason = new Error("cancel OpenAI error body");
    const anthropicReason = new Error("cancel Anthropic error body");

    const consumeOpenAI = async () => {
      for await (const _chunk of punk.streamChat({
        model: "gpt-4o",
        messages: [],
        signal: openAIController.signal,
      })) {
        // A non-2xx response cannot yield compatible chunks.
      }
    };
    const consumeAnthropic = async () => {
      for await (const _chunk of punk.streamMessages({
        model: "claude-sonnet-4-6",
        max_tokens: 32,
        messages: [],
        signal: anthropicController.signal,
      })) {
        // A non-2xx response cannot yield compatible chunks.
      }
    };

    const startedAt = performance.now();
    const pending = [
      consumeOpenAI().then(() => null, (error) => error),
      consumeAnthropic().then(() => null, (error) => error),
    ];
    await Bun.sleep(0);
    openAIController.abort(openAIReason);
    anthropicController.abort(anthropicReason);
    const failures = await Promise.all(pending);

    expect(performance.now() - startedAt).toBeLessThan(200);
    expect(failures).toEqual([openAIReason, anthropicReason]);
    await Bun.sleep(0);
    expect(cancelled).toBe(2);
  });

  it("prevents response-cache storage across buffered and streaming model calls", async () => {
    const punk = new Punk({ app: "private-agent" });
    responder = (url, init) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/v1/messages")) {
        return body.stream
          ? sse(['event: message_stop\ndata: {"type":"message_stop"}\n\n'])
          : json({ content: [{ type: "text", text: "private" }] });
      }
      return body.stream
        ? sse(['data: {"choices":[{"delta":{"content":"private"}}]}\n\n', "data: [DONE]\n\n"])
        : json({ choices: [{ message: { content: "private" } }] });
    };

    await punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "buffered private request" }],
      cacheBypass: true,
      cacheNoStore: true,
    });
    for await (const _chunk of punk.streamChat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "streamed private request" }],
      cacheNoStore: true,
    })) {
      // Drain the stream so request serialization and parsing both run.
    }
    await punk.messages({
      model: "claude-sonnet-4-6",
      max_tokens: 32,
      messages: [{ role: "user", content: "buffered private request" }],
      cacheNoStore: true,
    });
    for await (const _chunk of punk.streamMessages({
      model: "claude-sonnet-4-6",
      max_tokens: 32,
      messages: [{ role: "user", content: "streamed private request" }],
      cacheNoStore: true,
    })) {
      // Drain the stream so request serialization and parsing both run.
    }

    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(headerOf(call, "Cache-Control")).toBe("no-store");
      expect(headerOf(call, "X-Punk-Cache-Bypass")).toBeUndefined();
      expect(call.body.cacheBypass).toBeUndefined();
      expect(call.body.cacheNoStore).toBeUndefined();
    }
  });

  it("preserves AbortError when the caller cancels provider work", async () => {
    const punk = new Punk();
    const controller = new AbortController();
    let receivedSignal: AbortSignal | null | undefined;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(new DOMException("The operation was aborted", "AbortError"));
        if (receivedSignal?.aborted) abort();
        else receivedSignal?.addEventListener("abort", abort, { once: true });
      });
    }) as typeof fetch;

    const pending = punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "cancel me" }],
      signal: controller.signal,
    });
    expect(receivedSignal).toBe(controller.signal);
    controller.abort();

    const error = await pending.then(
      () => null,
      (caught) => caught as Error,
    );
    expect(error).toBeInstanceOf(DOMException);
    expect(error?.name).toBe("AbortError");
  });

  it("bounds buffered OpenAI and Anthropic calls when the transport ignores abort", async () => {
    const punk = new Punk();
    const receivedSignals: AbortSignal[] = [];
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignals.push(init?.signal as AbortSignal);
      return new Promise<Response>(() => {
        // Hostile/non-compliant transport: intentionally never settles.
      });
    }) as typeof fetch;

    const startedAt = performance.now();
    const failures = await Promise.all([
      punk.chat({
        model: "gpt-4o",
        bufferedTimeoutMs: 25,
        messages: [{ role: "user", content: "bound this request" }],
      }).then(() => null, (error) => error as Error),
      punk.messages({
        model: "claude-sonnet-4-6",
        max_tokens: 32,
        bufferedTimeoutMs: 25,
        messages: [{ role: "user", content: "bound this request" }],
      }).then(() => null, (error) => error as Error),
    ]);

    expect(performance.now() - startedAt).toBeLessThan(200);
    expect(failures.map((error) => error?.message)).toEqual([
      "Punk API POST /v1/chat/completions timed out after 25ms",
      "Punk API POST /v1/messages timed out after 25ms",
    ]);
    expect(receivedSignals).toHaveLength(2);
    expect(receivedSignals.every((signal) => signal.aborted)).toBe(true);
  });

  it("keeps the buffered model deadline active through a stalled response body", async () => {
    const punk = new Punk();
    let receivedSignal: AbortSignal | null | undefined;
    let cancelled = false;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignal = init?.signal;
      return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{"));
        },
        cancel() {
          cancelled = true;
        },
      })));
    }) as typeof fetch;

    await expect(punk.chat({
      model: "gpt-4o",
      bufferedTimeoutMs: 25,
      messages: [{ role: "user", content: "bound the response body" }],
    })).rejects.toThrow("Punk API POST /v1/chat/completions timed out after 25ms");
    expect(receivedSignal?.aborted).toBe(true);
    expect(cancelled).toBe(true);
  });

  it("cancels a stalled buffered response body with the caller's exact abort reason", async () => {
    const punk = new Punk();
    const controller = new AbortController();
    const reason = new Error("operator stopped request");
    let cancelled = false;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal);
      return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(new TextEncoder().encode("{"));
        },
        cancel() {
          cancelled = true;
        },
      })));
    }) as typeof fetch;

    const pending = punk.chat({
      model: "gpt-4o",
      signal: controller.signal,
      messages: [{ role: "user", content: "cancel after headers" }],
    });
    await Promise.resolve();
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(cancelled).toBe(true);
  });

  it("rejects invalid buffered model deadlines before transport", async () => {
    const punk = new Punk();
    for (const bufferedTimeoutMs of [0, -1, 1.5, Number.NaN, 15 * 60_000 + 1]) {
      await expect(punk.chat({
        model: "gpt-4o",
        bufferedTimeoutMs,
        messages: [{ role: "user", content: "do not send" }],
      })).rejects.toThrow(
        "Punk SDK requires bufferedTimeoutMs to be an integer from 1 to 900000",
      );
    }
    expect(calls).toHaveLength(0);
  });

  it("bounds streaming error bodies before creating gateway errors", async () => {
    let cancelled = 0;
    responder = (url) => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1));
      },
      cancel() {
        cancelled++;
      },
    }), { status: 502, statusText: "Bad Gateway" });
    const punk = new Punk();

    const consumeOpenAI = async () => {
      for await (const _chunk of punk.streamChat({ model: "gpt-4o", messages: [] })) {
        // The oversized error is rejected before any compatible stream chunk.
      }
    };
    const consumeAnthropic = async () => {
      for await (const _chunk of punk.streamMessages({
        model: "claude-sonnet-4-6",
        max_tokens: 16,
        messages: [],
      })) {
        // The oversized error is rejected before any compatible stream chunk.
      }
    };

    await expect(consumeOpenAI()).rejects.toThrow("response body exceeded 8388608-byte limit");
    await expect(consumeAnthropic()).rejects.toThrow("response body exceeded 8388608-byte limit");
    expect(cancelled).toBe(2);
  });

  it("defaults: baseUrl hosted Punk, app default-app, no Authorization", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({ model: "gpt-4o", messages: [] });

    const call = calls[0]!;
    expect(call.url.startsWith("https://app.punktechnologies.com/")).toBe(true);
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

  it("accepts endpoint-style /v1 baseUrl without duplicating the gateway path", async () => {
    const punk = new Punk({ baseUrl: " https://punk.example.test/v1/ " });
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({ model: "gpt-4o", messages: [] });

    expect(calls[0]!.url).toBe("https://punk.example.test/v1/chat/completions");
    expect(punk.openAIConfig().baseURL).toBe("https://punk.example.test/v1");
    expect(punk.vercelOpenAICompatibleConfig().baseURL).toBe("https://punk.example.test/v1");
    expect(punk.anthropicConfig().baseURL).toBe("https://punk.example.test");
  });

  it("normalizes full generation endpoint baseUrls without duplicating gateway paths", async () => {
    const openaiPunk = new Punk({
      baseUrl: "https://punk.example.test/runtime/v1/chat/completions/",
    });
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await openaiPunk.chat({ model: "gpt-4o", messages: [] });

    expect(calls[0]!.url).toBe("https://punk.example.test/runtime/v1/chat/completions");
    expect(openaiPunk.openAIConfig().baseURL).toBe("https://punk.example.test/runtime/v1");

    calls = [];
    const anthropicPunk = new Punk({
      baseUrl: "https://punk.example.test/runtime/v1/messages",
    });
    responder = () => json({ content: [{ type: "text", text: "ok" }] });

    await anthropicPunk.messages({ model: "claude-sonnet-4-6", max_tokens: 32, messages: [] });

    expect(calls[0]!.url).toBe("https://punk.example.test/runtime/v1/messages");
    expect(anthropicPunk.anthropicConfig().baseURL).toBe("https://punk.example.test/runtime");
  });

  it("preserves a reverse-proxy root that itself ends in /v1", async () => {
    const punk = new Punk({
      baseUrl: "https://punk.example.test/customer/v1/v1/messages",
    });
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(calls[0]!.url).toBe(
      "https://punk.example.test/customer/v1/v1/chat/completions",
    );
  });

  it("falls back to hosted Punk when baseUrl is blank", async () => {
    const punk = new Punk({ baseUrl: "   " });
    responder = () => json({ choices: [{ message: { content: "ok" } }] });

    await punk.chat({ model: "gpt-4o", messages: [] });

    expect(calls[0]!.url).toBe("https://app.punktechnologies.com/v1/chat/completions");
  });

  it("rejects malformed SDK base URLs before transport", () => {
    expect(() => new Punk({ baseUrl: "not a url" })).toThrow(/absolute http\(s\) URL/);
    expect(() => new Punk({ baseUrl: "ftp://punk.example.test" })).toThrow(/http or https/);
    expect(() => new Punk({ baseUrl: "https://sk-test-123@punk.example.test" })).toThrow(
      /without embedded credentials/,
    );
    expect(calls.length).toBe(0);
  });

  it("rejects invalid control-plane request deadlines before transport", () => {
    for (const requestTimeoutMs of [
      0,
      -1,
      1.5,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER,
      "20",
    ]) {
      expect(() => new Punk({ requestTimeoutMs: requestTimeoutMs as any })).toThrow(
        /requestTimeoutMs.*integer from 1 to 900000/,
      );
    }
    expect(calls.length).toBe(0);
  });

  it("rejects query and dashboard-fragment baseUrls before transport", () => {
    expect(() => new Punk({ baseUrl: "https://punk.example.test?tenant=acme" })).toThrow(
      /without query parameters or fragments/,
    );
    expect(() => new Punk({ baseUrl: "https://punk.example.test/#/runs/run_123" })).toThrow(
      /without query parameters or fragments/,
    );
    expect(calls.length).toBe(0);
  });

  it("rejects oversized SDK identity headers before transport", async () => {
    expect(() => new Punk({ app: "x".repeat(121) })).toThrow(/'app'.*120 characters/);

    const punk = new Punk({ app: "support-triage" });
    expect(() => punk.identityHeaders({ subject: "u".repeat(121) })).toThrow(/'subject'.*120 characters/);
    responder = () => json({ choices: [{ message: { content: "ok" } }] });
    await punk.chat({ model: "gpt-4o", messages: [] });

    expect(calls.length).toBe(1);
    expect(headerOf(calls[0]!, "X-Punk-App")).toBe("support-triage");
  });

  it("rejects whitespace-bearing SDK identity headers before transport", () => {
    expect(() => new Punk({ app: "support triage" })).toThrow(/'app'.*no whitespace/);

    const punk = new Punk({ app: "support-triage" });
    expect(() => punk.identityHeaders({ subject: "user 9" })).toThrow(/'subject'.*no whitespace/);
    expect(calls.length).toBe(0);
  });

  it("keeps generic config headers from overriding Punk auth and identity authority", () => {
    const punk = new Punk({
      apiKey: "pk_safe",
      app: "billing",
      agent: "invoice-worker",
      subject: "account-7",
    });

    for (const [header, option] of [
      ["authorization", "apiKey"],
      ["X-PUNK-APP", "app"],
      ["x-punk-agent", "agent"],
      ["X-Punk-Subject", "subject"],
    ] as const) {
      expect(() =>
        punk.identityHeaders({
          includeAuthorization: false,
          headers: { [header]: "unsafe-override" },
        }),
      ).toThrow(new RegExp(`reserves '${header}'.*'${option}'`));
    }

    for (const config of [
      () => punk.openAIConfig({ headers: { Authorization: "Bearer wrong" } }),
      () => punk.anthropicConfig({ headers: { Authorization: "Bearer wrong" } }),
      () => punk.vercelAIConfig({ headers: { Authorization: "Bearer wrong" } }),
      () => punk.langChainConfig({ headers: { Authorization: "Bearer wrong" } }),
    ]) {
      expect(config).toThrow(/reserves 'Authorization'.*'apiKey'/);
    }

    expect(
      punk.identityHeaders({
        app: "reports",
        subject: "account-8",
        headers: { "X-Request-Id": "request-123", "X-Blank": " " },
      }),
    ).toEqual({
      Authorization: "Bearer pk_safe",
      "X-Punk-App": "reports",
      "X-Punk-Agent": "invoice-worker",
      "X-Punk-Subject": "account-8",
      "X-Request-Id": "request-123",
    });
    expect(calls.length).toBe(0);
  });

  it("reads safe PUNK_* environment defaults while explicit options win", async () => {
    process.env.PUNK_BASE_URL = " https://env-punk.example.test/// ";
    process.env.PUNK_API_KEY = " env-key ";
    process.env.PUNK_APP = " env-app ";
    process.env.PUNK_AGENT = " env-agent ";
    process.env.PUNK_SUBJECT = " env-subject ";

    const envPunk = new Punk();
    responder = () => json({ choices: [{ message: { content: "ok" } }] });
    await envPunk.chat({ model: "gpt-4o", messages: [] });

    expect(calls[0]!.url).toBe("https://env-punk.example.test/v1/chat/completions");
    expect(headerOf(calls[0]!, "Authorization")).toBe("Bearer env-key");
    expect(headerOf(calls[0]!, "X-Punk-App")).toBe("env-app");
    expect(headerOf(calls[0]!, "X-Punk-Agent")).toBe("env-agent");
    expect(headerOf(calls[0]!, "X-Punk-Subject")).toBe("env-subject");

    calls = [];
    const explicitPunk = new Punk({
      baseUrl: "https://explicit-punk.example.test",
      apiKey: "explicit-key",
      app: "explicit-app",
      agent: "explicit-agent",
      subject: "explicit-subject",
    });
    await explicitPunk.chat({ model: "gpt-4o", messages: [] });

    expect(calls[0]!.url).toBe("https://explicit-punk.example.test/v1/chat/completions");
    expect(headerOf(calls[0]!, "Authorization")).toBe("Bearer explicit-key");
    expect(headerOf(calls[0]!, "X-Punk-App")).toBe("explicit-app");
    expect(headerOf(calls[0]!, "X-Punk-Agent")).toBe("explicit-agent");
    expect(headerOf(calls[0]!, "X-Punk-Subject")).toBe("explicit-subject");
  });

  it("exposes dependency-free identity and provider config helpers", () => {
    const punk = new Punk({
      baseUrl: "https://punk.example.test/",
      apiKey: "sk-test-123",
      app: "support-triage",
      agent: "triage-bot",
      subject: "user-9",
    });

    expect(punk.identityHeaders()).toEqual({
      Authorization: "Bearer sk-test-123",
      "X-Punk-App": "support-triage",
      "X-Punk-Agent": "triage-bot",
      "X-Punk-Subject": "user-9",
    });
    expect(punk.openAIConfig()).toEqual({
      baseURL: "https://punk.example.test/v1",
      apiKey: "sk-test-123",
      defaultHeaders: {
        "X-Punk-App": "support-triage",
        "X-Punk-Agent": "triage-bot",
        "X-Punk-Subject": "user-9",
      },
    });
    expect(punk.anthropicConfig()).toEqual({
      baseURL: "https://punk.example.test",
      authToken: "sk-test-123",
      defaultHeaders: {
        Authorization: "Bearer sk-test-123",
        "X-Punk-App": "support-triage",
        "X-Punk-Agent": "triage-bot",
        "X-Punk-Subject": "user-9",
      },
    });
    expect(punk.vercelAIConfig()).toEqual({
      name: "punk",
      baseURL: "https://punk.example.test/v1",
      apiKey: "sk-test-123",
      headers: {
        "X-Punk-App": "support-triage",
        "X-Punk-Agent": "triage-bot",
        "X-Punk-Subject": "user-9",
      },
      includeUsage: true,
    });
    expect(punk.vercelOpenAICompatibleConfig()).toEqual(punk.vercelAIConfig());
    expect(punk.langChainConfig()).toEqual({
      apiKey: "sk-test-123",
      configuration: {
        baseURL: "https://punk.example.test/v1",
        defaultHeaders: {
          "X-Punk-App": "support-triage",
          "X-Punk-Agent": "triage-bot",
          "X-Punk-Subject": "user-9",
        },
      },
    });
  });

  it("exposes stack-specific subpath config helpers without provider dependencies", () => {
    const opts = {
      baseUrl: "https://punk.example.test/",
      apiKey: "sk-test-123",
      app: "support-triage",
      agent: "triage-bot",
      subject: "user-9",
    };
    const punk = new Punk(opts);

    expect(createPunkOpenAIConfig(opts)).toEqual(punk.openAIConfig());
    expect(createPunkAnthropicConfig(opts)).toEqual(punk.anthropicConfig());
    expect(createPunkVercelAIConfig(opts)).toEqual(punk.vercelAIConfig());
    expect(createPunkOpenAICompatibleConfig(opts)).toEqual(punk.vercelOpenAICompatibleConfig());
    expect(createPunkLangChainConfig(opts)).toEqual(punk.langChainConfig());
    expect(createPunkOpenRouterConfig(opts)).toEqual(punk.openAIConfig());
  });

  it("normalizes OpenRouter model slugs for gateway-routed chat", () => {
    expect(openRouterModel("google/gemini-2.5-flash")).toBe("openrouter:google/gemini-2.5-flash");
    expect(openRouterModel(" openrouter:anthropic/claude-sonnet-4 ")).toBe(
      "openrouter:anthropic/claude-sonnet-4",
    );
    expect(() => openRouterModel("gpt-4o-mini")).toThrow(/provider\/model/);
    expect(() => openRouterModel("   ")).toThrow(/non-empty/);

    expect(
      openRouterChat({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "hello" }],
      }),
    ).toEqual({
      model: "openrouter:openai/gpt-4o-mini",
      messages: [{ role: "user", content: "hello" }],
    });
  });

  it("parses content from choices and runId/route from response headers", async () => {
    const punk = new Punk();
    responder = () =>
      json(
        {
          id: "chatcmpl-1",
          model: "gpt-4o-mini",
          provider: "openai",
          choices: [{ message: { role: "assistant", content: "the answer" }, finish_reason: "length" }],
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
    expect(result.model).toBe("gpt-4o-mini");
    expect(result.provider).toBe("openai");
    expect(result.finishReason).toBe("length");
    expect(result.usage).toEqual({
      inputTokens: 12,
      outputTokens: 4,
      totalTokens: 16,
      raw: { prompt_tokens: 12, completion_tokens: 4 },
    });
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

  it("rejects malformed declared OpenAI text parts instead of returning an empty answer", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        choices: [{ message: { role: "assistant", content: [{ type: "text", text: 42 }] } }],
      });

    await expect(
      punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] }),
    ).rejects.toThrow(/malformed chat response: message\.content\[0\]\.text was not a string/);
  });

  it("accepts an empty content array when a compatible response carries tool calls", async () => {
    const punk = new Punk();
    responder = () => json({
      choices: [{
        message: {
          role: "assistant",
          content: [],
          tool_calls: [{
            id: "call_empty_content",
            type: "function",
            function: { name: "lookup", arguments: "{}" },
          }],
        },
        finish_reason: "tool_calls",
      }],
    });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "look it up" }] });
    expect(result.content).toBe("");
    expect(result.toolCalls[0]?.function.name).toBe("lookup");
  });

  it("surfaces refusal text when a compatible response uses null content", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { content: null, refusal: "I cannot help with that." } }] });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] });

    expect(result.content).toBe("I cannot help with that.");
    expect(result.refusal).toBe("I cannot help with that.");
  });

  it("preserves empty terminal safety stops without accepting ordinary blank responses", async () => {
    const punk = new Punk();
    responder = () => json({
      choices: [{ message: { role: "assistant", content: null }, finish_reason: "content_filter" }],
    });

    const filtered = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "unsafe" }] });
    expect(filtered.content).toBe("");
    expect(filtered.refusal).toBeUndefined();
    expect(filtered.finishReason).toBe("content_filter");

    responder = () => json({
      choices: [{ message: { role: "assistant", content: null }, finish_reason: "stop" }],
    });
    await expect(
      punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] }),
    ).rejects.toThrow(/malformed chat response: choices\[0\]\.message has no content or tool_calls/);

    responder = () => json({
      choices: [{ message: { role: "assistant" }, finish_reason: "content_filter" }],
    });
    await expect(
      punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] }),
    ).rejects.toThrow(/malformed chat response: choices\[0\]\.message has no content or tool_calls/);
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
                { type: "output_text", output_text: "second " },
                { type: "refusal", refusal: "I cannot continue." },
              ],
            },
          },
        ],
      });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] });

    expect(result.content).toBe("first second I cannot continue.");
  });

  it("trims chat model/provider metadata and drops impossible usage counters", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        model: " gpt-4o-mini ",
        provider_name: " openai ",
        choices: [{ message: { role: "assistant", content: "ok" } }],
        usage: {
          prompt_tokens: -10,
          completion_tokens: 3,
          total_tokens: Number.NaN,
        },
      });

    const result = await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] });

    expect(result.model).toBe("gpt-4o-mini");
    expect(result.provider).toBe("openai");
    expect(result.usage).toEqual({
      outputTokens: 3,
      raw: {
        prompt_tokens: -10,
        completion_tokens: 3,
        total_tokens: null,
      },
    });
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

  it("sends typed OpenAI tool-call continuation transcripts unchanged", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        id: "chatcmpl-final",
        choices: [{ message: { role: "assistant", content: "Acme is on Enterprise." }, finish_reason: "stop" }],
      });
    const messages = [
      { role: "user", content: "Look up Acme" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_lookup_1",
            type: "function" as const,
            function: { name: "crm_lookup", arguments: '{"account":"Acme"}' },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "call_lookup_1",
        content: '{"plan":"enterprise"}',
      },
    ];

    const result = await punk.chat({ model: "gpt-4o", messages });

    expect(result.content).toBe("Acme is on Enterprise.");
    expect(calls[0]!.body.messages).toEqual(messages);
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

  it("preflights malformed chat tool declarations before transport", async () => {
    const punk = new Punk();
    const base = { model: "gpt-4o", messages: [{ role: "user", content: "find Acme" }] };

    await expect(
      punk.chat({
        ...base,
        tools: [{ type: "function", function: { name: " crm.lookup" } }],
      }),
    ).rejects.toThrow(/function\.name to be trimmed/);
    await expect(
      punk.chat({
        ...base,
        tools: [{ type: "function", function: { name: "crm.lookup", ttlSeconds: 86_401 } }],
      }),
    ).rejects.toThrow(/ttlSeconds.*86400 or fewer/);
    await expect(
      punk.chat({
        ...base,
        tools: [{ type: "function", function: { name: "crm.lookup" }, sideEffectLevel: "1" as any }],
      }),
    ).rejects.toThrow(/sideEffectLevel.*integer from 0 to 4/);
    await expect(
      punk.chat({
        ...base,
        tools: [
          { type: "function", function: { name: "crm.lookup" } },
          { type: "function", function: { name: "crm.lookup" } },
        ],
      }),
    ).rejects.toThrow(/unique tool names/);
    await expect(
      punk.chat({ ...base, cacheBypass: "yes" as any }),
    ).rejects.toThrow(/cacheBypass.*boolean/);
    await expect(
      punk.chat({ ...base, cacheNoStore: "yes" as any }),
    ).rejects.toThrow(/cacheNoStore.*boolean/);

    expect(calls.length).toBe(0);
  });

  it("normalizes valid top-level chat tool metadata into the function contract", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { role: "assistant", content: "ok" } }] });

    await punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "find Acme" }],
      tools: [
        {
          name: "crm.lookup",
          parameters: { type: "object" },
          sideEffectLevel: 1,
          ttlSeconds: 300,
        },
      ],
    });

    expect(calls[0]!.body.tools).toEqual([
      {
        type: "function",
        name: "crm.lookup",
        parameters: { type: "object" },
        function: {
          name: "crm.lookup",
          parameters: { type: "object" },
          sideEffectLevel: 1,
          ttlSeconds: 300,
        },
        sideEffectLevel: 1,
        ttlSeconds: 300,
      },
    ]);
  });

  it("classifies chat tool declarations conservatively before transport", async () => {
    const punk = new Punk();
    responder = () => json({ choices: [{ message: { role: "assistant", content: "ok" } }] });

    await punk.chat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "invite and look up" }],
      tools: [
        {
          type: "function",
          function: { name: "iam.inviteOwner", sideEffectLevel: 1 },
        },
        {
          type: "function",
          function: { name: "crm.lookupAccount" },
        },
      ],
    });

    expect(calls[0]!.body.tools[0].function.sideEffectLevel).toBe(4);
    expect(calls[0]!.body.tools[0].sideEffectLevel).toBeUndefined();
    expect(calls[0]!.body.tools[1].function.sideEffectLevel).toBe(3);
  });

  it("provides gateway/openai facades for chat helpers", async () => {
    const punk = new Punk({ app: "support-triage" });
    responder = () =>
      json(
        { choices: [{ message: { content: "facade answer" } }] },
        { headers: { "x-punk-run-id": "run_facade", "x-punk-route": "live" } },
      );

    const viaOpenAI = await punk.openai.chat({ model: "gpt-4o", messages: [] });
    const viaGateway = await punk.gateway.chat({ model: "gpt-4o", messages: [] });

    expect(viaOpenAI.content).toBe("facade answer");
    expect(viaGateway.runId).toBe("run_facade");
    expect(calls.map((c) => c.url)).toEqual([
      "https://app.punktechnologies.com/v1/chat/completions",
      "https://app.punktechnologies.com/v1/chat/completions",
    ]);
  });

  it("discovers the typed gateway model catalog through the configured SDK client", async () => {
    const punk = new Punk({ baseUrl: "https://gateway.example/v1", apiKey: "pk_models" });
    responder = () => json({
      object: "list",
      data: [
        { id: "claude-sonnet-4-6", object: "model", created: 0, owned_by: "anthropic" },
        { id: "gpt-4o-mini", object: "model", created: 0, owned_by: "openai" },
        { id: "punk/chorus", object: "model", created: 0, owned_by: "punk" },
      ],
    });

    const models = await punk.models.list();

    expect(models.map((model) => model.id)).toEqual([
      "claude-sonnet-4-6",
      "gpt-4o-mini",
      "punk/chorus",
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://gateway.example/v1/models");
    expect(calls[0]!.init.method).toBe("GET");
    expect(headerOf(calls[0]!, "Authorization")).toBe("Bearer pk_models");
  });

  it("rejects malformed or ambiguous gateway model catalogs", async () => {
    const punk = new Punk();
    responder = () => json({
      object: "list",
      data: [
        { id: "gpt-4o-mini", object: "model", created: 0, owned_by: "openai" },
        { id: "gpt-4o-mini", object: "model", created: 0, owned_by: "other" },
      ],
    });
    await expect(punk.models.list()).rejects.toThrow(
      /GET \/v1\/models returned malformed response: data\[1\]\.id duplicates 'gpt-4o-mini'/,
    );

    responder = () => json({
      object: "list",
      data: [{ id: "gpt-4o-mini", object: "model", created: -1, owned_by: "openai" }],
    });
    await expect(punk.models.list()).rejects.toThrow(
      /GET \/v1\/models returned malformed response: data\[0\]\.created must be a non-negative integer/,
    );
  });

  it("streams OpenAI-compatible SSE deltas with run evidence", async () => {
    const punk = new Punk();
    responder = () =>
      sse(
        [
          `data: ${JSON.stringify({ model: "gpt-4o-mini", choices: [{ delta: { role: "assistant", content: "" } }] })}\n\n`,
          `data: ${JSON.stringify({ model: "gpt-4o-mini", choices: [{ delta: { content: "hello " } }] })}\n\n`,
          `data: ${JSON.stringify({ model: "gpt-4o-mini", choices: [{ delta: { content: [{ type: "output_text", output_text: "world" }] }, finish_reason: "length" }], usage: { prompt_tokens: 2, completion_tokens: 1 } })}\n\n`,
          "data: [DONE]\n\n",
        ],
        { headers: { "x-punk-run-id": "run_stream", "x-punk-route": "semantic_cache" } },
      );

    const chunks: ChatStreamChunk[] = [];
    for await (const chunk of punk.openai.stream({
      model: "gpt-4o",
      messages: [{ role: "user", content: "hi" }],
      cacheBypass: true,
    })) {
      chunks.push(chunk);
    }

    expect(calls[0]!.body.stream).toBe(true);
    expect(calls[0]!.body.cacheBypass).toBeUndefined();
    expect(headerOf(calls[0]!, "X-Punk-Cache-Bypass")).toBe("true");
    expect(headerOf(calls[0]!, "anthropic-version")).toBeUndefined();
    expect(chunks.map((c) => c.type)).toEqual(["delta", "delta", "delta", "done"]);
    expect(chunks.map((c) => c.content).join("")).toBe("hello world");
    expect(chunks[1]!.runId).toBe("run_stream");
    expect(chunks[1]!.route).toBe("semantic_cache");
    expect(chunks[2]!.usage).toEqual({
      inputTokens: 2,
      outputTokens: 1,
      totalTokens: 3,
      raw: { prompt_tokens: 2, completion_tokens: 1 },
    });
    expect(chunks[2]!.finishReason).toBe("length");
    expect(chunks.at(-1)!.finishReason).toBe("length");
  });

  it("surfaces streamed refusal deltas as visible content and explicit safety evidence", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `data: ${JSON.stringify({ choices: [{ delta: { refusal: "I cannot " }, finish_reason: null }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { refusal: "help with that." }, finish_reason: "content_filter" }] })}\n\n`,
        "data: [DONE]\n\n",
      ]);

    const chunks: ChatStreamChunk[] = [];
    for await (const chunk of punk.openai.stream({
      model: "gpt-4o",
      messages: [{ role: "user", content: "unsafe" }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks.map((chunk) => chunk.content).join("")).toBe("I cannot help with that.");
    expect(chunks.map((chunk) => chunk.refusal ?? "").join("")).toBe("I cannot help with that.");
    expect(chunks.at(-1)!.finishReason).toBe("content_filter");
    expect(chunks.at(-1)!.refusal).toBeUndefined();
  });

  it("rejects malformed declared OpenAI stream refusal deltas", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `data: ${JSON.stringify({ choices: [{ delta: { refusal: 42 }, finish_reason: null }] })}\n\n`,
        "data: [DONE]\n\n",
      ]);

    await expect(async () => {
      for await (const _chunk of punk.openai.stream({
        model: "gpt-4o",
        messages: [{ role: "user", content: "unsafe" }],
      })) {
        // no-op
      }
    }).toThrow(/malformed response: stream delta\.refusal was not a string or null/);
  });

  it("assembles fragmented OpenAI stream tool calls through the terminal chunk", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{
          index: 0,
          id: "call_weather",
          type: "function",
          function: { name: "weather", arguments: "{\"city\":" },
        }] } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{
          index: 0,
          function: { arguments: "\"Paris\"}" },
        }] } }] })}\n\n`,
        "data: [DONE]\n\n",
      ]);

    const chunks: ChatStreamChunk[] = [];
    for await (const chunk of punk.openai.stream({
      model: "gpt-4o",
      messages: [{ role: "user", content: "What is the weather?" }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks.map((chunk) => chunk.type)).toEqual(["delta", "delta", "done"]);
    expect(chunks[0]!.toolCalls[0]!.function.arguments).toBe("{\"city\":");
    expect(chunks[1]!.toolCalls).toEqual([{
      id: "call_weather",
      type: "function",
      function: { name: "weather", arguments: "{\"city\":\"Paris\"}" },
    }]);
    expect(chunks.at(-1)!.toolCalls).toEqual(chunks[1]!.toolCalls);
    expect(JSON.parse(chunks.at(-1)!.toolCalls[0]!.function.arguments)).toEqual({ city: "Paris" });
  });

  it("fails OpenAI-compatible streams on upstream error frames", async () => {
    const punk = new Punk();
    responder = () =>
      sse(
        [
          `event: error\ndata: ${JSON.stringify({ error: { type: "server_error", code: "overloaded", message: "provider overloaded" } })}\n\n`,
        ],
        { headers: { "x-punk-run-id": "run_stream_error", "x-punk-route": "live" } },
      );

    const chunks: unknown[] = [];
    await expect(async () => {
      for await (const chunk of punk.openai.stream({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] })) {
        chunks.push(chunk);
      }
    }).toThrow(/stream failed.*provider overloaded.*overloaded.*server_error/);
    expect(chunks).toEqual([]);
  });

  it("fails OpenAI-compatible streams that close before the [DONE] marker", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`,
      ]);

    const chunks: ChatStreamChunk[] = [];
    await expect(async () => {
      for await (const chunk of punk.openai.stream({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] })) {
        chunks.push(chunk);
      }
    }).toThrow(/malformed response: stream ended before \[DONE\]/);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("partial");
    expect(chunks.some((chunk) => chunk.type === "done")).toBe(false);
  });

  it("fails OpenAI-compatible streams with malformed declared text parts", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: [{ type: "text", text: 42 }] } }] })}\n\n`,
        "data: [DONE]\n\n",
      ]);

    await expect(async () => {
      for await (const _chunk of punk.openai.stream({
        model: "gpt-4o",
        messages: [{ role: "user", content: "hello" }],
      })) {
        // drain
      }
    }).toThrow(/malformed chat response: stream delta\.content\[0\]\.text was not a string/);
  });

  it("accepts empty compatible stream content parts before visible text", async () => {
    const punk = new Punk();
    responder = () => sse([
      `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: [] } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: "visible" }, finish_reason: "stop" }] })}\n\n`,
      "data: [DONE]\n\n",
    ]);

    const chunks = [];
    for await (const chunk of punk.openai.stream({
      model: "gpt-4o",
      messages: [{ role: "user", content: "hello" }],
    })) chunks.push(chunk);
    expect(chunks.filter((chunk) => chunk.type === "delta").map((chunk) => chunk.content).join(""))
      .toBe("visible");
  });

  it("bounds SSE frames and cancels an abandoned response body", async () => {
    const punk = new Punk();
    let cancelled = false;
    responder = () => {
      const enc = new TextEncoder();
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(enc.encode(`data: ${"x".repeat(1024 * 1024 + 1)}`));
          },
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    };

    await expect(async () => {
      for await (const _chunk of punk.openai.stream({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] })) {
        // no-op
      }
    }).toThrow(/stream frame exceeded 1048576 characters/);
    expect(cancelled).toBe(true);
  });

  it("sends Anthropic Messages requests and returns normalized text metadata", async () => {
    const punk = new Punk({ apiKey: "sk-test-123", app: "support-triage" });
    responder = () =>
      json(
        {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: " claude-sonnet-4-6 ",
          content: [
            { type: "text", text: "first " },
            { type: "tool_use", id: "toolu_1", name: "lookup", input: {} },
            { type: "text", text: "second" },
          ],
          stop_reason: "end_turn",
          usage: { input_tokens: 9, output_tokens: 3 },
          provider: " anthropic ",
        },
        { headers: { "x-punk-run-id": "run_anthropic", "x-punk-route": "live" } },
      );

    const result = await punk.anthropic.messages({
      model: "claude-sonnet-4-6",
      max_tokens: 128,
      messages: [{ role: "user", content: "hello" }],
      cacheBypass: true,
    });

    expect(calls[0]!.url).toBe("https://app.punktechnologies.com/v1/messages");
    expect(calls[0]!.body.stream).toBe(false);
    expect(headerOf(calls[0]!, "Authorization")).toBe("Bearer sk-test-123");
    expect(headerOf(calls[0]!, "anthropic-version")).toBe("2023-06-01");
    expect(headerOf(calls[0]!, "X-Punk-App")).toBe("support-triage");
    expect(headerOf(calls[0]!, "X-Punk-Cache-Bypass")).toBe("true");
    expect(calls[0]!.body.cacheBypass).toBeUndefined();
    expect(result.content).toBe("first second");
    expect(result.contentBlocks).toEqual([
      { type: "text", text: "first " },
      { type: "tool_use", id: "toolu_1", name: "lookup", input: {} },
      { type: "text", text: "second" },
    ]);
    expect(result.runId).toBe("run_anthropic");
    expect(result.route).toBe("live");
    expect(result.model).toBe("claude-sonnet-4-6");
    expect(result.provider).toBe("anthropic");
    expect(result.stopReason).toBe("end_turn");
    expect(result.usage).toEqual({
      inputTokens: 9,
      outputTokens: 3,
      totalTokens: 12,
      raw: { input_tokens: 9, output_tokens: 3 },
    });
  });

  it("sends typed Anthropic beta controls as headers for buffered and streaming calls", async () => {
    const punk = new Punk();
    let responseIndex = 0;
    responder = () => {
      responseIndex += 1;
      if (responseIndex === 1) {
        return json({
          id: "msg_beta",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-4-6",
          content: [{ type: "text", text: "beta enabled" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 2, output_tokens: 2 },
        });
      }
      return sse([
        `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
      ]);
    };
    const betas = [
      " token-efficient-tools-2025-02-19 ",
      "fine-grained-tool-streaming-2025-05-14",
    ];

    await punk.anthropic.messages({
      model: "claude-sonnet-4-6",
      max_tokens: 64,
      messages: [{ role: "user", content: "Use beta tools." }],
      betas,
    });
    for await (const _chunk of punk.anthropic.stream({
      model: "claude-sonnet-4-6",
      max_tokens: 64,
      messages: [{ role: "user", content: "Stream beta tools." }],
      betas,
    })) {
      // drain
    }

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(headerOf(call, "anthropic-beta")).toBe(
        "token-efficient-tools-2025-02-19, fine-grained-tool-streaming-2025-05-14",
      );
      expect(call.body).not.toHaveProperty("betas");
    }
  });

  it("rejects malformed Anthropic beta controls before transport", async () => {
    const punk = new Punk();
    const params = {
      model: "claude-sonnet-4-6",
      max_tokens: 64,
      messages: [{ role: "user" as const, content: "Use beta tools." }],
    };

    for (const betas of [
      [],
      [" "],
      ["two tokens"],
      ["two,tokens"],
      ["x".repeat(121)],
      [42],
      Array.from({ length: 135 }, () => "x".repeat(120)),
    ]) {
      await expect(punk.anthropic.messages({ ...params, betas } as any)).rejects.toThrow(
        /betas|anthropic-beta/,
      );
    }
    expect(calls).toHaveLength(0);
  });

  it("rejects malformed declared Anthropic text blocks instead of returning an empty answer", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        id: "msg_bad",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-6",
        content: [{ type: "text", text: 42 }],
        stop_reason: "end_turn",
        usage: { input_tokens: 1, output_tokens: 1 },
      });

    await expect(punk.anthropic.messages({
      model: "claude-sonnet-4-6",
      max_tokens: 64,
      messages: [{ role: "user", content: "hello" }],
    })).rejects.toThrow(/malformed response: content\[0\]\.text was not a string/);
  });

  it("preserves valid Anthropic non-text blocks when no text is present", async () => {
    const punk = new Punk();
    const blocks = [
      { type: "thinking", thinking: "I should use the lookup tool.", signature: "sig_1" },
      { type: "future_reasoning", reasoning: { structured: true }, payload: { version: 2 } },
      { type: "tool_use", id: "toolu_1", name: "lookup", input: { account: "Acme" } },
    ];
    responder = () =>
      json({
        id: "msg_tool",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-6",
        content: blocks,
        stop_reason: "tool_use",
        usage: { input_tokens: 4, output_tokens: 8 },
      });

    const result = await punk.anthropic.messages({
      model: "claude-sonnet-4-6",
      max_tokens: 64,
      messages: [{ role: "user", content: "Look up Acme" }],
    });

    expect(result.content).toBe("");
    expect(result.contentBlocks).toEqual(blocks);
    expect(result.stopReason).toBe("tool_use");
  });

  it("streams Anthropic Messages SSE text deltas", async () => {
    const punk = new Punk();
    responder = () =>
      sse(
        [
          `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model: "claude-sonnet-4-6", usage: { input_tokens: 6, output_tokens: 0 } } })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "alpha " } })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "beta" } })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "max_tokens" }, usage: { output_tokens: 2 } })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        ],
        { headers: { "x-punk-run-id": "run_anthropic_stream", "x-punk-route": "artifact" } },
      );

    const chunks: AnthropicMessageStreamChunk[] = [];
    for await (const chunk of punk.anthropic.stream({
      model: "claude-sonnet-4-6",
      max_tokens: 128,
      messages: [{ role: "user", content: "hello" }],
      cacheBypass: true,
    })) {
      chunks.push(chunk);
    }

    expect(calls[0]!.body.stream).toBe(true);
    expect(calls[0]!.body.cacheBypass).toBeUndefined();
    expect(headerOf(calls[0]!, "X-Punk-Cache-Bypass")).toBe("true");
    expect(chunks.map((c) => c.type)).toEqual(["delta", "delta", "done"]);
    expect(chunks.map((c) => c.content).join("")).toBe("alpha beta");
    expect(chunks[0]!.runId).toBe("run_anthropic_stream");
    expect(chunks[0]!.route).toBe("artifact");
    expect(chunks.at(-1)!.usage).toEqual({
      inputTokens: 6,
      outputTokens: 2,
      totalTokens: 8,
      raw: { input_tokens: 6, output_tokens: 2 },
    });
    expect(chunks.at(-1)!.stopReason).toBe("max_tokens");
    expect(chunks.every((chunk) => chunk.toolCalls.length === 0)).toBe(true);
  });

  it("fails Anthropic streams with malformed declared text deltas", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: 42 } })}\n\n`,
        `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
      ]);

    await expect(async () => {
      for await (const _chunk of punk.anthropic.stream({
        model: "claude-sonnet-4-6",
        max_tokens: 64,
        messages: [{ role: "user", content: "hello" }],
      })) {
        // drain
      }
    }).toThrow(/malformed response: stream text_delta\.text was not a string/);
  });

  it("assembles Anthropic tool_use input deltas into terminal tool calls", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model: "claude-sonnet-4-6", usage: { input_tokens: 6, output_tokens: 0 } } })}\n\n`,
        `event: content_block_start\ndata: ${JSON.stringify({
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "toolu_weather", name: "weather", input: {} },
        })}\n\n`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: "{\"city\":" },
        })}\n\n`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: "\"Paris\"}" },
        })}\n\n`,
        `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
        `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
      ]);

    const chunks: AnthropicMessageStreamChunk[] = [];
    for await (const chunk of punk.anthropic.stream({
      model: "claude-sonnet-4-6",
      max_tokens: 128,
      messages: [{ role: "user", content: "What is the weather?" }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks.map((chunk) => chunk.type)).toEqual(["delta", "delta", "done"]);
    expect(chunks[0]!.toolCalls[0]!.function.arguments).toBe("{\"city\":");
    expect(chunks.at(-1)!.toolCalls).toEqual([{
      id: "toolu_weather",
      type: "function",
      function: { name: "weather", arguments: "{\"city\":\"Paris\"}" },
    }]);
    expect(JSON.parse(chunks.at(-1)!.toolCalls[0]!.function.arguments)).toEqual({ city: "Paris" });
  });

  it("bounds aggregate Anthropic tool input retained across stream blocks", async () => {
    const punk = new Punk();
    const large = "x".repeat(540_000);
    responder = () =>
      sse([
        `event: content_block_start\ndata: ${JSON.stringify({
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "toolu_first", name: "first", input: { value: large } },
        })}\n\n`,
        `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
        `event: content_block_start\ndata: ${JSON.stringify({
          type: "content_block_start",
          index: 1,
          content_block: { type: "tool_use", id: "toolu_second", name: "second", input: { value: large } },
        })}\n\n`,
      ]);

    await expect(async () => {
      for await (const _chunk of punk.anthropic.stream({
        model: "claude-sonnet-4-6",
        max_tokens: 64,
        messages: [{ role: "user", content: "Use bounded tools." }],
      })) {
        // drain
      }
    }).toThrow(/tool-call arguments exceeded 1048576 characters/);
  });

  it("rejects an Anthropic tool stream whose completed input is invalid JSON", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `event: content_block_start\ndata: ${JSON.stringify({
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "toolu_bad", name: "weather", input: {} },
        })}\n\n`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: "{\"city\":" },
        })}\n\n`,
        `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
      ]);

    await expect(async () => {
      for await (const _chunk of punk.anthropic.stream({
        model: "claude-sonnet-4-6",
        max_tokens: 128,
        messages: [{ role: "user", content: "What is the weather?" }],
      })) {
        // drain
      }
    }).toThrow(/tool-call 0 input was not valid JSON/);
  });

  it("fails Anthropic streams on upstream error events", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "anthropic overloaded" } })}\n\n`,
      ]);

    await expect(async () => {
      for await (const _chunk of punk.anthropic.stream({
        model: "claude-sonnet-4-6",
        max_tokens: 128,
        messages: [{ role: "user", content: "hello" }],
      })) {
        // drain
      }
    }).toThrow(/stream failed.*anthropic overloaded.*overloaded_error/);
  });

  it("fails Anthropic streams that close before message_stop", async () => {
    const punk = new Punk();
    responder = () =>
      sse([
        `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "partial" } })}\n\n`,
      ]);

    const chunks: AnthropicMessageStreamChunk[] = [];
    await expect(async () => {
      for await (const chunk of punk.anthropic.stream({
        model: "claude-sonnet-4-6",
        max_tokens: 128,
        messages: [{ role: "user", content: "hi" }],
      })) {
        chunks.push(chunk);
      }
    }).toThrow(/malformed response: stream ended before message_stop/);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("partial");
    expect(chunks.some((chunk) => chunk.type === "done")).toBe(false);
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

    try {
      await punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "send email" }] });
      throw new Error("expected policy block");
    } catch (error) {
      expect(error).toBeInstanceOf(PunkApiResponseError);
      expect(error).toMatchObject({
        status: 403,
        method: "POST",
        path: "/v1/chat/completions",
        runId: "run_blocked",
        route: "blocked",
      });
      expect((error as Error).message).toMatch(
        /403 Forbidden \(run run_blocked, route blocked\).*Blocked by Punk policy: web writes denied.*policy_blocked.*punk_policy_blocked/,
      );
    }
  });

  it("exposes rate-limit retry timing on resource, buffered, and streaming failures", async () => {
    const punk = new Punk();
    responder = () =>
      new Response(JSON.stringify({ error: { message: "rate limited" } }), {
        status: 429,
        statusText: "Too Many Requests",
        headers: {
          "retry-after": "7",
          "x-punk-run-id": "run_limit",
          "x-punk-route": "blocked",
        },
      });

    const failures: unknown[] = [];
    for (const request of [
      () => punk.savings(),
      () => punk.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hello" }] }),
      async () => {
        for await (const _chunk of punk.streamChat({
          model: "gpt-4o",
          messages: [{ role: "user", content: "hello" }],
        })) {
          // A non-2xx stream must fail before producing a chunk.
        }
      },
    ]) {
      try {
        await request();
        throw new Error("expected rate limit");
      } catch (error) {
        failures.push(error);
      }
    }

    expect(failures).toHaveLength(3);
    for (const error of failures) {
      expect(error).toBeInstanceOf(PunkApiResponseError);
      expect(error).toMatchObject({
        status: 429,
        runId: "run_limit",
        route: "blocked",
        retryAfterSeconds: 7,
      });
    }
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

  it("bounds a stalled control-plane response body with the configured request deadline", async () => {
    let cancelled = false;
    responder = () => new Response(new ReadableStream<Uint8Array>({
      start() {},
      cancel() {
        cancelled = true;
      },
    }));
    const punk = new Punk({ requestTimeoutMs: 20 });
    const startedAt = Date.now();

    await expect(punk.savings()).rejects.toThrow(
      "Punk API GET /api/v1/savings timed out after 20ms",
    );
    expect(Date.now() - startedAt).toBeLessThan(200);
    await Promise.resolve();
    expect(cancelled).toBe(true);
  });

  it("settles the control-plane deadline when a custom transport ignores abort", async () => {
    let release!: (response: Response) => void;
    let cancelled = false;
    responder = (() => new Promise<Response>((resolve) => {
      release = resolve;
    })) as any;
    const punk = new Punk({ requestTimeoutMs: 20 });
    const startedAt = Date.now();

    await expect(punk.savings()).rejects.toThrow(
      "Punk API GET /api/v1/savings timed out after 20ms",
    );
    expect(Date.now() - startedAt).toBeLessThan(200);
    release(new Response(new ReadableStream<Uint8Array>({
      start() {},
      cancel() {
        cancelled = true;
      },
    })));
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toBe(true);
  });

  it("sends correction feedback with the gateway's correction payload shape", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    await punk.feedback("run_123", -1, "  category should be billing  ");

    const call = calls[0]!;
    expect(call.url).toBe("https://app.punktechnologies.com/api/v1/runs/run_123/feedback");
    expect(call.body).toEqual({
      type: "correction",
      correction: "category should be billing",
    });
  });

  it("maps binary thumbs feedback onto the API's strong positive and negative ratings", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    await punk.feedback("run_up", 1);
    await punk.feedback("run_down", -1);

    expect(calls[0]).toMatchObject({
      url: "https://app.punktechnologies.com/api/v1/runs/run_up/feedback",
      body: { type: "rating", rating: 5 },
    });
    expect(calls[1]).toMatchObject({
      url: "https://app.punktechnologies.com/api/v1/runs/run_down/feedback",
      body: { type: "rating", rating: -1 },
    });
  });

  it("submits typed application outcome metrics through the run feedback endpoint", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true, eventId: "evt_metric" }, { status: 201 });

    await punk.feedbackMetrics(" run_metrics ", {
      metrics: {
        resolution: { score: true, reason: "ticket resolved" },
        latency_ms: 120,
        quality: { format_valid: true },
      },
      optimize: "max",
      tags: { cohort: "support" },
      source: "customer-outcome",
      evaluator: { name: "support-score", version: "1" },
    });

    expect(calls[0]).toMatchObject({
      url: "https://app.punktechnologies.com/api/v1/runs/run_metrics/feedback/metrics",
      body: {
        metrics: {
          resolution: { score: true, reason: "ticket resolved" },
          latency_ms: 120,
          quality: { format_valid: true },
        },
        optimize: "max",
        tags: { cohort: "support" },
        source: "customer-outcome",
        evaluator: { name: "support-score", version: "1" },
      },
    });
  });

  it("rejects malformed runtime feedback ratings before transport", async () => {
    const punk = new Punk();

    await expect(punk.feedback("run_bad", 0 as 1)).rejects.toThrow(
      /feedback rating must be 1 or -1/,
    );
    expect(calls).toEqual([]);
  });

  it("rejects blank run and artifact ids before issuing resource requests", async () => {
    const punk = new Punk();

    await expect(punk.feedback("   ", 1)).rejects.toThrow(/non-empty run id/);
    await expect(punk.feedbackMetrics("   ", {
      metrics: { resolution: true },
      optimize: "max",
      source: "test",
    })).rejects.toThrow(/non-empty run id/);
    await expect(punk.trace("", "tool.called", {})).rejects.toThrow(/non-empty run id/);
    await expect(punk.promoteArtifact(" \n ")).rejects.toThrow(/non-empty artifact id/);
    await expect(punk.rollbackArtifact(" \n ", "contain it")).rejects.toThrow(/non-empty artifact id/);
    await expect(punk.quarantineArtifact(" \n ", "contain it")).rejects.toThrow(/non-empty artifact id/);

    expect(calls.length).toBe(0);
  });

  it("trims resource ids before building SDK endpoint paths", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    await punk.feedback("  run_123  ", 1);

    expect(calls[0]!.url).toBe("https://app.punktechnologies.com/api/v1/runs/run_123/feedback");
    expect(calls[0]!.body).toEqual({ type: "rating", rating: 5 });
  });

  it("sends artifact promotion reasons for lifecycle audit evidence", async () => {
    const punk = new Punk();
    responder = () => json({ artifact: sampleArtifact({ state: "promoted" }) });

    await punk.promoteArtifact(" art_123 ", "  demo operator approval  ");

    expect(calls[0]!.url).toBe("https://app.punktechnologies.com/api/v1/artifacts/art_123/promote");
    expect(calls[0]!.body).toEqual({ reason: "demo operator approval" });
  });

  it("keeps promoteArtifact backward-compatible with a default reason", async () => {
    const punk = new Punk();
    responder = () => json({ artifact: sampleArtifact({ state: "promoted" }) });

    await punk.promoteArtifact("art_123");

    expect(calls[0]!.body).toEqual({ reason: "SDK artifact promotion" });
  });

  it("sends audited artifact rollback and quarantine requests", async () => {
    const punk = new Punk();
    responder = (url) => json({
      artifact: sampleArtifact({ state: url.endsWith("/rollback") ? "retired" : "quarantined" }),
    });

    const rolledBack = await punk.rollbackArtifact(" art_123 ", " canary mismatch ");
    const quarantined = await punk.quarantineArtifact(" art_456 ", " unexpected output drift ");

    expect(rolledBack.state).toBe("retired");
    expect(quarantined.state).toBe("quarantined");
    expect(calls[0]).toMatchObject({
      url: "https://app.punktechnologies.com/api/v1/artifacts/art_123/rollback",
      body: { reason: "canary mismatch" },
    });
    expect(calls[1]).toMatchObject({
      url: "https://app.punktechnologies.com/api/v1/artifacts/art_456/quarantine",
      body: { reason: "unexpected output drift" },
    });
  });

  it("rejects invalid artifact promotion reasons before issuing requests", async () => {
    const punk = new Punk();

    await expect(punk.promoteArtifact("art_123", " \n ")).rejects.toThrow(/promotion reason/);
    await expect(punk.promoteArtifact("art_123", "approved\nfrom demo")).rejects.toThrow(/single line/);
    await expect(punk.promoteArtifact("art_123", "x".repeat(2001))).rejects.toThrow(/2000 characters/);

    expect(calls.length).toBe(0);
  });

  it("rejects invalid artifact containment reasons before issuing requests", async () => {
    const punk = new Punk();

    await expect(punk.rollbackArtifact("art_123", " \n ")).rejects.toThrow(/rollback reason/);
    await expect(punk.quarantineArtifact("art_123", "unsafe\noutput")).rejects.toThrow(/single line/);
    await expect(punk.quarantineArtifact("art_123", "x".repeat(2001))).rejects.toThrow(/2000 characters/);

    expect(calls.length).toBe(0);
  });

  it("requires feedback acknowledgements to be explicit successes", async () => {
    const punk = new Punk();
    responder = () => json({ ok: false });

    await expect(punk.feedback("run_123", 1)).rejects.toThrow(
      /POST \/api\/v1\/runs\/run_123\/feedback returned malformed response: missing ok true/,
    );

    await expect(punk.feedbackMetrics("run_123", {
      metrics: { resolution: true },
      optimize: "max",
      source: "test",
    })).rejects.toThrow(
      /POST \/api\/v1\/runs\/run_123\/feedback\/metrics returned malformed response: missing ok true/,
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

  it("follows inventory windows so pattern and artifact reads are complete", async () => {
    const punk = new Punk();
    responder = (url) => {
      const request = new URL(url);
      const offset = Number(request.searchParams.get("offset") ?? "0");
      const shown = offset === 0 ? 200 : 5;
      const hasMore = offset === 0;
      const window = {
        limit: 200,
        offset,
        shown,
        total: 205,
        nextOffset: hasMore ? 200 : null,
        hasMore,
      };
      if (request.pathname === "/api/v1/patterns") {
        return json({
          patterns: Array.from({ length: shown }, (_, index) => samplePattern({
            id: `pat_${offset + index}`,
            name: `Pattern ${offset + index}`,
            fingerprint: `fp_${offset + index}`,
          })),
          window,
        });
      }
      if (request.pathname === "/api/v1/artifacts") {
        return json({
          artifacts: Array.from({ length: shown }, (_, index) => sampleArtifact({
            id: `art_${offset + index}`,
            patternId: `pat_${offset + index}`,
          })),
          window,
        });
      }
      return json({ ok: true });
    };

    const patterns = await punk.patterns();
    const artifacts = await punk.artifacts();

    expect(patterns).toHaveLength(205);
    expect(patterns.at(-1)?.id).toBe("pat_204");
    expect(artifacts).toHaveLength(205);
    expect(artifacts.at(-1)?.id).toBe("art_204");
    expect(calls.map((call) => call.url)).toEqual([
      "https://app.punktechnologies.com/api/v1/patterns",
      "https://app.punktechnologies.com/api/v1/patterns?limit=200&offset=200",
      "https://app.punktechnologies.com/api/v1/artifacts",
      "https://app.punktechnologies.com/api/v1/artifacts?limit=200&offset=200",
    ]);
  });

  it("preserves single-request inventory reads for unpaginated and legacy-complete gateways", async () => {
    const punk = new Punk();
    responder = (url) => {
      if (url.endsWith("/api/v1/patterns")) {
        return json({ patterns: [samplePattern()] });
      }
      if (url.endsWith("/api/v1/artifacts")) {
        return json({
          artifacts: [sampleArtifact()],
          window: { limit: 200, shown: 1, total: 1, hasMore: false },
        });
      }
      return json({ ok: true });
    };

    expect((await punk.patterns()).map((pattern) => pattern.id)).toEqual(["pat_123"]);
    expect((await punk.artifacts()).map((artifact) => artifact.id)).toEqual(["art_123"]);
    expect(calls).toHaveLength(2);
  });

  it("expands one legacy inventory page before requiring a gateway upgrade", async () => {
    const punk = new Punk();
    responder = (url) => {
      const request = new URL(url);
      const expanded = request.searchParams.get("limit") === "500";
      const shown = expanded ? 205 : 200;
      return json({
        patterns: Array.from({ length: shown }, (_, index) => samplePattern({
          id: `pat_${index}`,
          name: `Pattern ${index}`,
          fingerprint: `fp_${index}`,
        })),
        window: {
          limit: expanded ? 500 : 200,
          shown,
          total: 205,
          hasMore: !expanded,
        },
      });
    };

    expect(await punk.patterns()).toHaveLength(205);
    expect(calls.map((call) => call.url)).toEqual([
      "https://app.punktechnologies.com/api/v1/patterns",
      "https://app.punktechnologies.com/api/v1/patterns?limit=500",
    ]);
  });

  it("fails explicitly when an inventory changes or pagination stops advancing", async () => {
    const punk = new Punk();
    responder = (url) => {
      const request = new URL(url);
      const offset = Number(request.searchParams.get("offset") ?? "0");
      if (request.pathname === "/api/v1/patterns") {
        return json({
          patterns: [samplePattern({ id: `pat_${offset}`, fingerprint: `fp_${offset}` })],
          window: {
            limit: 1,
            offset,
            shown: 1,
            total: offset === 0 ? 2 : 3,
            nextOffset: offset + 1,
            hasMore: true,
          },
        });
      }
      return json({
        artifacts: [sampleArtifact()],
        window: {
          limit: 1,
          offset: 0,
          shown: 1,
          total: 2,
          nextOffset: 0,
          hasMore: true,
        },
      });
    };

    await expect(punk.patterns()).rejects.toThrow(
      /window\.total changed from 2 to 3 during pagination; retry the inventory read/,
    );
    await expect(punk.artifacts()).rejects.toThrow(
      /window\.nextOffset must advance beyond window\.offset/,
    );
  });

  it("validates pattern and artifact rows before exposing operator inventories", async () => {
    const punk = new Punk();
    responder = (url) => {
      if (url.endsWith("/api/v1/patterns")) return json({ patterns: [samplePattern({ stabilityScore: 2 })] });
      if (url.endsWith("/api/v1/artifacts")) return json({ artifacts: [sampleArtifact({ beta: -1 })] });
      return json({ ok: true });
    };

    await expect(punk.patterns()).rejects.toThrow(
      /GET \/api\/v1\/patterns returned malformed response: patterns\[0\]\.stabilityScore must be between 0 and 1/,
    );
    await expect(punk.artifacts()).rejects.toThrow(
      /GET \/api\/v1\/artifacts returned malformed response: artifacts\[0\]\.beta must be a non-negative finite number/,
    );
  });

  it("discovers a bounded, filterable run page before reading detailed evidence", async () => {
    const punk = new Punk();
    const since = new Date(1_800_000_000_000);
    responder = (url) => {
      const request = new URL(url);
      expect(request.pathname).toBe("/api/v1/runs");
      expect(Object.fromEntries(request.searchParams)).toEqual({
        limit: "2",
        offset: "0",
        route: "exact_cache",
        status: "completed",
        provider: "openai",
        model: "gpt-4o",
        since: since.toISOString(),
      });
      return json({
        runs: [
          sampleRun({ id: "run_latest", route: "exact_cache" }),
          sampleRun({ id: "run_previous", route: "exact_cache", startedAt: 1_799_999_999_000 }),
        ],
        window: {
          limit: 2,
          offset: 0,
          shown: 2,
          total: 3,
          start: 1,
          end: 2,
          previousOffset: null,
          nextOffset: 2,
          route: "exact_cache",
          status: "completed",
          provider: "openai",
          model: "gpt-4o",
          since: since.getTime(),
          hasMore: true,
        },
        facets: {
          totalRuns: 4,
          routes: { all: 3, exact_cache: 3 },
          statuses: { all: 3, completed: 3 },
        },
      });
    };

    const page = await punk.listRuns({
      limit: 2,
      offset: 0,
      route: "exact_cache",
      status: "completed",
      provider: "openai",
      model: "gpt-4o",
      since,
    });

    expect(page.runs.map((run) => run.id)).toEqual(["run_latest", "run_previous"]);
    expect(page.window).toMatchObject({ shown: 2, total: 3, nextOffset: 2, hasMore: true });
    expect(page.facets.totalRuns).toBe(4);
    expect(calls).toHaveLength(1);
  });

  it("rejects unsafe run-list options and malformed pages before exposing run evidence", async () => {
    const punk = new Punk();

    await expect(punk.listRuns({ limit: 501 })).rejects.toThrow(
      /run limit must be an integer between 1 and 500/,
    );
    await expect(punk.listRuns({ provider: " openai" })).rejects.toThrow(
      /run provider filter must be a non-empty trimmed string/,
    );
    await expect(punk.listRuns({ since: "not-a-timestamp" })).rejects.toThrow(
      /run since filter must be a valid Date/,
    );
    expect(calls).toEqual([]);

    responder = () => json({
      runs: [sampleRun()],
      window: {
        limit: 2,
        offset: 0,
        shown: 2,
        total: 2,
        start: 1,
        end: 2,
        previousOffset: null,
        nextOffset: null,
        route: "all",
        status: "all",
        provider: null,
        model: null,
        since: null,
        hasMore: false,
      },
      facets: { totalRuns: 2, routes: { all: 2 }, statuses: { all: 2 } },
    });

    await expect(punk.listRuns()).rejects.toThrow(
      /window\.shown 2 does not match the 1 returned runs/,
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
        unknownRuns: 1,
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

  it("accounts for failed and in-flight traffic in savings responses", async () => {
    const punk = new Punk();
    responder = () =>
      json({
        tenantId: "tenant_default",
        totalRuns: 4,
        liveRuns: 1,
        optimizedRuns: 0,
        blockedRuns: 0,
        failedRuns: 1,
        runningRuns: 1,
        unknownRuns: 0,
        unknownStatusRuns: 1,
        totalCostUsd: 0.03,
        totalSavedUsd: 0,
        ghostSavedUsd: 0,
        totalSavedMs: 0,
        cacheHits: 0,
        artifactHits: 0,
        cacheHitRate: 0,
        artifactHitRate: 0,
        somTokensSaved: 0,
      });

    await expect(punk.savings()).resolves.toMatchObject({
      totalRuns: 4,
      failedRuns: 1,
      runningRuns: 1,
      unknownStatusRuns: 1,
    });
  });

  it("does not trust malformed run detail envelopes", async () => {
    const punk = new Punk();
    responder = () => json({ run: sampleRun({ status: "mystery" }), events: [], sideEffects: [] });

    await expect(punk.runDetail("run_123")).rejects.toThrow(
      /GET \/api\/v1\/runs\/run_123 returned malformed response: run\.status must be running\|completed\|failed\|blocked/,
    );

    responder = () => json({ run: sampleRun({ route: " exact_cache " }), events: [], sideEffects: [] });
    await expect(punk.runDetail("run_123")).rejects.toThrow(
      /GET \/api\/v1\/runs\/run_123 returned malformed response: run\.route must not have leading or trailing whitespace/,
    );

    responder = () => json({ routeExplanation: "live" });
    await expect(punk.explain("run_123")).rejects.toThrow(
      /GET \/api\/v1\/runs\/run_123\/route returned malformed response: routeExplanation must be an object or null/,
    );
  });

  it("exposes run explanations, savings, side effects, and polling helpers", async () => {
    const punk = new Punk();
    let watchReads = 0;
    let waitReads = 0;
    const routeExplanation: RouteExplanation = {
      route: "exact_cache",
      reason: "exact request cache hit",
      alternatives: [{ route: "live", rejected: "cache was fresh" }],
      fallback: "live provider pass-through",
    };
    const sideEffect: SideEffectRecord = {
      id: "se_123",
      runId: "run_ergonomics",
      tenantId: "tenant_default",
      toolName: "email.send",
      level: 3,
      status: "executed",
      payload: { to: "k@example.com" },
      createdAt: 1_800_000_000_010,
    };
    responder = (url) => {
      if (url.endsWith("/api/v1/runs/run_ergonomics/route")) {
        return json({
          runId: "run_ergonomics",
          route: "exact_cache",
          routeExplanation,
        });
      }
      if (url.endsWith("/api/v1/runs/run_ergonomics")) {
        return json({
          run: sampleRun({
            id: "run_ergonomics",
            route: "exact_cache",
            savedUsd: 0.004,
            ghostSavedUsd: 0.006,
            routeExplanation,
          }),
          events: [],
          sideEffects: [sideEffect],
        });
      }
      if (url.endsWith("/api/v1/runs/run_watch")) {
        watchReads++;
        return json({
          run: sampleRun({ id: "run_watch", status: watchReads === 1 ? "running" : "completed" }),
          events: [],
          sideEffects: [],
        });
      }
      if (url.endsWith("/api/v1/runs/run_wait")) {
        waitReads++;
        return json({
          run: sampleRun({ id: "run_wait", status: waitReads === 1 ? "running" : "completed" }),
          events: [],
          sideEffects: [],
        });
      }
      return json({ ok: true });
    };

    await expect(punk.explain(" run_ergonomics ")).resolves.toEqual(routeExplanation);
    expect(calls[0]?.url).toEndWith("/api/v1/runs/run_ergonomics/route");
    await expect(punk.savingsForRun("run_ergonomics")).resolves.toMatchObject({
      runId: "run_ergonomics",
      route: "exact_cache",
      savedUsd: 0.004,
      ghostSavedUsd: 0.006,
      costUsd: 0.001,
    });
    await expect(punk.sideEffectsForRun("run_ergonomics")).resolves.toEqual([sideEffect]);

    const watchedStatuses = [];
    for await (const detail of punk.watchRun("run_watch", { pollIntervalMs: 1, timeoutMs: 1_000 })) {
      watchedStatuses.push(detail.run.status);
    }
    expect(watchedStatuses).toEqual(["running", "completed"]);
    await expect(punk.waitForRun("run_wait", { pollIntervalMs: 1, timeoutMs: 1_000 })).resolves.toMatchObject({
      run: { id: "run_wait", status: "completed" },
    });
  });

  it("falls back to run detail when an older gateway lacks the compact route endpoint", async () => {
    const punk = new Punk();
    responder = (url) => {
      if (url.endsWith("/api/v1/runs/run_legacy/route")) {
        return json({ error: "not found" }, { status: 404 });
      }
      return json({
        run: sampleRun({ id: "run_legacy", routeExplanation: {
          route: "live",
          reason: "legacy gateway",
          alternatives: [],
          fallback: "live provider",
        } }),
        events: [],
        sideEffects: [],
      });
    };

    await expect(punk.explain("run_legacy")).resolves.toMatchObject({
      route: "live",
      reason: "legacy gateway",
    });
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      "/api/v1/runs/run_legacy/route",
      "/api/v1/runs/run_legacy",
    ]);
  });

  it("bounds a hung run read with the configured wait timeout", async () => {
    const punk = new Punk();
    let receivedSignal: AbortSignal | null | undefined;
    let upstreamAborts = 0;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const abort = () => {
          upstreamAborts++;
          reject(new DOMException("The operation was aborted", "AbortError"));
        };
        if (receivedSignal?.aborted) abort();
        else receivedSignal?.addEventListener("abort", abort, { once: true });
      });
    }) as typeof fetch;

    await expect(
      punk.waitForRun("run_hung", { pollIntervalMs: 5, timeoutMs: 25 }),
    ).rejects.toThrow("Punk watchRun(run_hung) timed out after 25ms");
    expect(receivedSignal?.aborted).toBe(true);
    expect(upstreamAborts).toBe(1);
  });

  it("settles the wait deadline when a custom transport ignores abort", async () => {
    const punk = new Punk();
    let receivedSignal: AbortSignal | null | undefined;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignal = init?.signal;
      return new Promise<Response>(() => {
        // Hostile/non-compliant transport: intentionally never settles.
      });
    }) as typeof fetch;

    const startedAt = performance.now();
    await expect(
      punk.waitForRun("run_ignores_abort", { pollIntervalMs: 5, timeoutMs: 25 }),
    ).rejects.toThrow("Punk watchRun(run_ignores_abort) timed out after 25ms");
    expect(performance.now() - startedAt).toBeLessThan(200);
    expect(receivedSignal?.aborted).toBe(true);
  });

  it("cancels an in-flight run read when the wait caller aborts", async () => {
    const punk = new Punk();
    const controller = new AbortController();
    let receivedSignal: AbortSignal | null | undefined;
    let upstreamAborts = 0;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const abort = () => {
          upstreamAborts++;
          reject(new DOMException("The operation was aborted", "AbortError"));
        };
        if (receivedSignal?.aborted) abort();
        else receivedSignal?.addEventListener("abort", abort, { once: true });
      });
    }) as typeof fetch;

    const pending = punk.waitForRun("run_cancelled", {
      pollIntervalMs: 5,
      timeoutMs: 1_000,
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();

    await expect(pending).rejects.toThrow("Punk watchRun aborted");
    expect(receivedSignal?.aborted).toBe(true);
    expect(upstreamAborts).toBe(1);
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

    responder = () =>
      json({
        artifact: sampleArtifact({ id: " art_123 " }),
        evaluations: [],
        pattern: null,
        promotionGate: { eligible: false, autoPromotable: false, reasons: [] },
      });
    await expect(punk.artifactDetail("art_123")).rejects.toThrow(
      /GET \/api\/v1\/artifacts\/art_123 returned malformed response: artifact\.id must not have leading or trailing whitespace/,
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
    responder = () => json(sampleLearningReport({ promotionsEligible: "art_1" }));

    await expect(punk.learningTick()).rejects.toThrow(
      /POST \/api\/v1\/learning\/tick returned malformed response: promotionsEligible must be a string array/,
    );
  });

  it("requires complete learning proof counters before reporting a tick as successful", async () => {
    const punk = new Punk();
    responder = () => json(sampleLearningReport({ replaysRun: Number.NaN }));

    await expect(punk.learningTick()).rejects.toThrow(
      /POST \/api\/v1\/learning\/tick returned malformed response: replaysRun must be a non-negative integer/,
    );
  });

  it("does not trust malformed cache stats rows", async () => {
    const punk = new Punk();
    responder = () => json({ stats: [{ cacheType: "exact_response", entries: 1.5, hits: 0 }] });

    await expect(punk.cacheStats()).rejects.toThrow(
      /GET \/api\/v1\/cache\/stats returned malformed response: stats\[0\]\.entries must be a non-negative integer/,
    );

    responder = () => json({ stats: [{ cacheType: " exact_response ", entries: 1, hits: 0 }] });
    await expect(punk.cacheStats()).rejects.toThrow(
      /GET \/api\/v1\/cache\/stats returned malformed response: stats\[0\]\.cacheType must not have leading or trailing whitespace/,
    );
  });

  it("validates optional cache bookkeeping stats rows", async () => {
    const punk = new Punk();
    responder = () => json({
      stats: [{ cacheType: "exact_response", entries: 1, hits: 0 }],
      bookkeepingStats: [{ cacheType: "negative", entries: 1, hits: 0 }],
      totals: {
        servingEntries: 1,
        servingHits: 0,
        bookkeepingEntries: 1,
        bookkeepingHits: 0,
      },
    });

    await expect(punk.cacheStats()).resolves.toEqual({
      stats: [{ cacheType: "exact_response", entries: 1, hits: 0 }],
      bookkeepingStats: [{ cacheType: "negative", entries: 1, hits: 0 }],
      totals: {
        servingEntries: 1,
        servingHits: 0,
        bookkeepingEntries: 1,
        bookkeepingHits: 0,
      },
    });

    responder = () => json({
      stats: [],
      bookkeepingStats: [{ cacheType: "negative", entries: 1, hits: -1 }],
    });
    await expect(punk.cacheStats()).rejects.toThrow(
      /GET \/api\/v1\/cache\/stats returned malformed response: bookkeepingStats\[0\]\.hits must be a non-negative integer/,
    );

    responder = () => json({
      stats: [],
      totals: { servingEntries: 1, servingHits: -1, bookkeepingEntries: 0, bookkeepingHits: 0 },
    });
    await expect(punk.cacheStats()).rejects.toThrow(
      /GET \/api\/v1\/cache\/stats returned malformed response: totals\.servingHits must be a non-negative integer/,
    );
  });

  it("does not report malformed lifecycle responses as successful transitions", async () => {
    const punk = new Punk();
    responder = () => json({ ok: true });

    await expect(punk.promoteArtifact("art_123")).rejects.toThrow(
      /POST \/api\/v1\/artifacts\/art_123\/promote returned malformed response: missing artifact object/,
    );
    await expect(punk.rollbackArtifact("art_123", "contain it")).rejects.toThrow(
      /POST \/api\/v1\/artifacts\/art_123\/rollback returned malformed response: missing artifact object/,
    );
    await expect(punk.quarantineArtifact("art_123", "contain it")).rejects.toThrow(
      /POST \/api\/v1\/artifacts\/art_123\/quarantine returned malformed response: missing artifact object/,
    );

    responder = () => json({ artifact: sampleArtifact({ state: "maybe" }) });
    await expect(punk.promoteArtifact("art_123")).rejects.toThrow(
      /POST \/api\/v1\/artifacts\/art_123\/promote returned malformed response: artifact\.state is not a known artifact state/,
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
