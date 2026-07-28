import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import * as sdk from "../src/index";
import * as anthropic from "../src/anthropic";
import * as langchain from "../src/langchain";
import * as openai from "../src/openai";
import * as openrouter from "../src/openrouter";
import * as vercel from "../src/vercel";
import { parseSseFrame } from "../src/internal/protocols";
import { RunContext } from "../src/internal/run-context";
import { HttpTransport } from "../src/internal/transport";
import { MAX_SDK_RESPONSE_BODY_BYTES } from "../src/internal/constants";

describe("SDK module boundaries", () => {
  it("preserves the root and subpath runtime export surfaces", () => {
    expect(Object.keys(sdk).sort()).toEqual([
      "PUNK_CHORUS_MODEL",
      "PUNK_MODEL",
      "Punk",
      "PunkApiResponseError",
      "default",
      "punkChorusChat",
      "punkModelChat",
    ]);
    expect(Object.keys(openai).sort()).toEqual(["Punk", "createPunkOpenAIConfig"]);
    expect(Object.keys(anthropic).sort()).toEqual(["Punk", "createPunkAnthropicConfig"]);
    expect(Object.keys(vercel).sort()).toEqual([
      "Punk",
      "createPunkOpenAICompatibleConfig",
      "createPunkVercelAIConfig",
    ]);
    expect(Object.keys(langchain).sort()).toEqual(["Punk", "createPunkLangChainConfig"]);
    expect(Object.keys(openrouter).sort()).toEqual([
      "Punk",
      "createPunkOpenRouterConfig",
      "openRouterChat",
      "openRouterModel",
    ]);
  });

  it("keeps internal modules pointed at leaf contracts instead of the facade", async () => {
    const internalDir = new URL("../src/internal/", import.meta.url);
    const glob = new Bun.Glob("*.ts");
    for await (const name of glob.scan({ cwd: fileURLToPath(internalDir) })) {
      const source = await readFile(new URL(name, internalDir), "utf8");
      expect(source).not.toContain('from "../index"');
    }
  });
});

describe("extracted protocol and transport contracts", () => {
  it("parses multiline SSE data without losing event identity", () => {
    expect(parseSseFrame("event: message\ndata: {\"a\":1}\ndata: tail\n")).toEqual({
      event: "message",
      data: '{"a":1}\ntail',
    });
    expect(parseSseFrame(": heartbeat\n\n")).toBeNull();
  });

  it("normalizes headers and structured gateway errors in one transport owner", () => {
    const transport = new HttpTransport("https://punk.test", "pk_test");
    expect(transport.headers({ "X-Punk-App": "support", Empty: "" })).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer pk_test",
      "X-Punk-App": "support",
    });
    const response = new Response('{"error":{"message":"denied","code":"policy"}}', {
      status: 403,
      statusText: "Forbidden",
      headers: { "x-punk-run-id": "run_1", "x-punk-route": "blocked" },
    });
    const error = transport.toError("POST", "/v1/messages", response, '{"error":{"message":"denied","code":"policy"}}');
    expect(error.message).toContain("run run_1, route blocked");
    expect(error).toMatchObject({ status: 403, runId: "run_1", route: "blocked" });
  });

  it("normalizes delta-seconds and HTTP-date Retry-After evidence", () => {
    const transport = new HttpTransport("https://punk.test");
    const delta = transport.toError(
      "POST",
      "/v1/chat/completions",
      new Response("limited", { status: 429, headers: { "retry-after": "17" } }),
      "limited",
    );
    const future = new Date(Date.now() + 60_000).toUTCString();
    const dated = transport.toError(
      "POST",
      "/v1/chat/completions",
      new Response("limited", { status: 429, headers: { "retry-after": future } }),
      "limited",
    );
    const malformed = transport.toError(
      "POST",
      "/v1/chat/completions",
      new Response("limited", { status: 429, headers: { "retry-after": "eventually" } }),
      "limited",
    );

    expect(delta.retryAfterSeconds).toBe(17);
    expect(dated.retryAfterSeconds).toBeGreaterThanOrEqual(59);
    expect(dated.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(malformed.retryAfterSeconds).toBeUndefined();
  });

  it("rejects oversized declared response bodies before reading them", async () => {
    let pulls = 0;
    let cancelled = false;
    const response = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array([1]));
      },
      cancel() {
        cancelled = true;
      },
    }), {
      headers: { "content-length": String(MAX_SDK_RESPONSE_BODY_BYTES + 1) },
    });
    const transport = new HttpTransport("https://punk.test");

    await expect(transport.parseJsonResponse("GET", "/api/v1/runs", response)).rejects.toThrow(
      `response body exceeded ${MAX_SDK_RESPONSE_BODY_BYTES}-byte limit`,
    );
    await Promise.resolve();
    expect(pulls).toBe(0);
    expect(cancelled).toBe(true);
  });

  it("keeps HTTP and Punk route evidence when an oversized error body is rejected", async () => {
    const response = new Response("unread", {
      status: 429,
      statusText: "Too Many Requests",
      headers: {
        "content-length": String(MAX_SDK_RESPONSE_BODY_BYTES + 1),
        "retry-after": "9",
        "x-punk-run-id": "run_limit",
        "x-punk-route": "live",
      },
    });
    const transport = new HttpTransport("https://punk.test");

    const error = await transport.parseJsonResponse("POST", "/v1/messages", response).then(
      () => null,
      (caught) => caught,
    );
    expect(error).toBeInstanceOf(sdk.PunkApiResponseError);
    expect(error).toMatchObject({
      status: 429,
      method: "POST",
      path: "/v1/messages",
      runId: "run_limit",
      route: "live",
      retryAfterSeconds: 9,
    });
    expect(error.message).toContain(
      "response body exceeded 8388608-byte limit: 429 Too Many Requests (run run_limit, route live)",
    );
  });

  it("stops chunked response consumption at the byte ceiling and cancels unread bytes", async () => {
    let pulls = 0;
    let cancelled = false;
    const response = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array([1, 2, 3]));
      },
      cancel() {
        cancelled = true;
      },
    }));
    const transport = new HttpTransport("https://punk.test");

    await expect(transport.readResponseText("POST", "/v1/messages", response, 5)).rejects.toThrow(
      "response body exceeded 5-byte limit",
    );
    await Promise.resolve();
    expect(pulls).toBe(2);
    expect(cancelled).toBe(true);
  });
});

describe("run context isolation", () => {
  it("isolates concurrent and nested runs at the extracted boundary", async () => {
    const context = new RunContext();
    const [first, second] = await Promise.all([
      context.withRun("run_a", async () => {
        await Bun.sleep(2);
        const nested = await context.withRun("run_nested", async () => context.current());
        return [context.current(), nested];
      }),
      context.withRun("run_b", async () => context.current()),
    ]);
    expect(first).toEqual(["run_a", "run_nested"]);
    expect(second).toBe("run_b");
    expect(context.current()).toBeUndefined();
  });
});
