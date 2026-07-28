import type { AnthropicMessageParams, AnthropicMessageResult, AnthropicMessageStreamChunk, ChatParams, ChatResult, ChatStreamChunk, PunkUsage } from "../contracts";
import { anthropicContentBlocks, anthropicMessageText, chatMessageText, finishAnthropicStreamToolCalls, finishOpenAIStreamToolCalls, firstChatMessage, mergeOpenAIStreamToolCalls, normalizeAnthropicUsage, normalizeChatToolCalls, normalizeModel, normalizeOpenAIUsage, normalizeProvider, normalizeTerminalReason, parseSseJson, sseFrames, streamDeltaRefusal, streamDeltaText, streamToolCallSnapshot, updateAnthropicStreamToolCalls, type StreamToolCallState } from "./protocols";
import { gatewayCacheHeaders, normalizeChatParams, normalizeGatewayCacheBypass, normalizeGatewayCacheNoStore } from "./tool-policy";
import { isRecord, malformedApiResponse } from "./validators";
import { HttpTransport } from "./transport";
import { settleWithSignal } from "./abort";

interface ModelIdentity { app: string; agent?: string; subject?: string }

const DEFAULT_BUFFERED_MODEL_TIMEOUT_MS = 150_000;
const MAX_BUFFERED_MODEL_TIMEOUT_MS = 15 * 60_000;
const MAX_ANTHROPIC_BETA_TOKEN_CHARS = 120;
const MAX_ANTHROPIC_BETA_HEADER_BYTES = 16 * 1024;

function normalizeAnthropicBetaHeader(value: readonly string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("Punk SDK requires betas to be a non-empty array of Anthropic beta tokens");
  }
  const tokens = value.map((token, index) => {
    if (typeof token !== "string" || token.trim().length === 0) {
      throw new Error(`Punk SDK requires betas[${index}] to be a non-empty string`);
    }
    const normalized = token.trim();
    if (normalized.length > MAX_ANTHROPIC_BETA_TOKEN_CHARS) {
      throw new Error(
        `Punk SDK requires betas[${index}] to be ${MAX_ANTHROPIC_BETA_TOKEN_CHARS} characters or fewer`,
      );
    }
    if (/[,\s]/.test(normalized)) {
      throw new Error(`Punk SDK requires betas[${index}] to be one token without commas or whitespace`);
    }
    return normalized;
  });
  const header = tokens.join(", ");
  if (new TextEncoder().encode(header).byteLength > MAX_ANTHROPIC_BETA_HEADER_BYTES) {
    throw new Error(
      `Punk SDK requires the anthropic-beta header to be ${MAX_ANTHROPIC_BETA_HEADER_BYTES} bytes or fewer`,
    );
  }
  return header;
}

function resolveBufferedTimeoutMs(value: number | undefined): number {
  if (value === undefined) return DEFAULT_BUFFERED_MODEL_TIMEOUT_MS;
  if (
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > MAX_BUFFERED_MODEL_TIMEOUT_MS
  ) {
    throw new Error(
      `Punk SDK requires bufferedTimeoutMs to be an integer from 1 to ${MAX_BUFFERED_MODEL_TIMEOUT_MS}`,
    );
  }
  return value;
}

/** OpenAI- and Anthropic-compatible buffered and streaming wire clients. */
export class ModelClients {
  constructor(
    private readonly transport: HttpTransport,
    private readonly identity: ModelIdentity,
  ) {}

  private async requestStreamingResponse(
    method: string,
    path: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<Response> {
    try {
      const request = fetch(`${this.transport.baseUrl}${path}`, { ...init, signal });
      return signal
        ? await settleWithSignal(request, signal, (lateResponse) => {
            void lateResponse.body?.cancel("Punk SDK streaming request was cancelled")
              .catch(() => undefined);
          })
        : await request;
    } catch (error) {
      this.transport.throwTransportError(method, path, error, signal);
    }
  }

  private requestBufferedJson<T>(
    method: string,
    path: string,
    init: RequestInit,
    callerSignal: AbortSignal | undefined,
    timeoutValue: number | undefined,
  ): Promise<{ response: Response; body: T }> {
    let activeResponse: Response | undefined;
    const execute = async (signal: AbortSignal): Promise<{ response: Response; body: T }> => {
      let response: Response;
      try {
        response = await fetch(`${this.transport.baseUrl}${path}`, { ...init, signal });
      } catch (error) {
        this.transport.throwTransportError(method, path, error, callerSignal);
      }
      if (signal.aborted) {
        void response.body?.cancel("Punk SDK buffered model request already settled").catch(() => undefined);
        throw signal.reason instanceof Error
          ? signal.reason
          : new DOMException("The operation was aborted", "AbortError");
      }
      activeResponse = response;
      const body = await this.transport.parseJsonResponse<T>(method, path, response, signal);
      return { response, body };
    };

    // Preserve the existing caller-owned cancellation contract, including the
    // exact signal object passed to fetch. The default deadline applies only
    // when the caller did not supply its own lifecycle.
    if (callerSignal) return execute(callerSignal);

    const timeoutMs = resolveBufferedTimeoutMs(timeoutValue);
    const controller = new AbortController();
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (complete: () => void): boolean => {
        if (settled) return false;
        settled = true;
        clearTimeout(timer);
        complete();
        return true;
      };
      const timer = setTimeout(() => {
        const error = new Error(`Punk API ${method} ${path} timed out after ${timeoutMs}ms`);
        controller.abort(error);
        void activeResponse?.body?.cancel("Punk SDK buffered model request timed out").catch(() => undefined);
        finish(() => reject(error));
      }, timeoutMs);

      let pending: Promise<{ response: Response; body: T }>;
      try {
        pending = execute(controller.signal);
      } catch (error) {
        finish(() => reject(error));
        return;
      }
      pending.then(
        (value) => {
          activeResponse = value.response;
          if (!finish(() => resolve(value))) {
            void value.response.body?.cancel("Punk SDK buffered model request completed late").catch(() => undefined);
          }
        },
        (error) => {
          finish(() => reject(error));
        },
      );
    });
  }

  /** Send an OpenAI-compatible chat completion through the gateway. */
  async chat(params: ChatParams): Promise<ChatResult> {
    const method = "POST";
    const path = "/v1/chat/completions";
    const normalizedParams = normalizeChatParams(params);
    const bypassCache = normalizeGatewayCacheBypass(normalizedParams.cacheBypass);
    const noStoreCache = normalizeGatewayCacheNoStore(normalizedParams.cacheNoStore);
    const {
      cacheBypass: _cacheBypass,
      cacheNoStore: _cacheNoStore,
      bufferedTimeoutMs,
      signal,
      ...requestParams
    } = normalizedParams;
    const { response: res, body: raw } = await this.requestBufferedJson<any>(
      method,
      path,
      {
        method: "POST",
        headers: this.transport.headers({
          "X-Punk-App": this.identity.app,
          "X-Punk-Agent": this.identity.agent,
          "X-Punk-Subject": this.identity.subject,
          ...gatewayCacheHeaders(bypassCache, noStoreCache),
        }),
        body: JSON.stringify({ ...requestParams, stream: false }),
      },
      signal,
      bufferedTimeoutMs,
    );
    const message = firstChatMessage(raw, method, path) as any;
    const toolCalls = normalizeChatToolCalls(message?.tool_calls);
    const refusal = typeof message?.refusal === "string" ? message.refusal : undefined;
    return {
      content: chatMessageText(message, method, path),
      ...(refusal !== undefined ? { refusal } : {}),
      toolCalls,
      runId: res.headers.get("x-punk-run-id") ?? "",
      route: res.headers.get("x-punk-route") ?? "unknown",
      raw,
      usage: normalizeOpenAIUsage(raw),
      model: normalizeModel(raw),
      provider: normalizeProvider(raw),
      finishReason: normalizeTerminalReason(raw?.choices?.[0]?.finish_reason),
    };
  }

  /** Stream an OpenAI-compatible chat completion through the gateway. */
  streamChat(params: ChatParams): AsyncIterable<ChatStreamChunk> {
    return this.chatStream(params);
  }

  /** Stream an OpenAI-compatible chat completion through the gateway. */
  async *chatStream(params: ChatParams): AsyncIterable<ChatStreamChunk> {
    const method = "POST";
    const path = "/v1/chat/completions";
    const normalizedParams = normalizeChatParams(params);
    const bypassCache = normalizeGatewayCacheBypass(normalizedParams.cacheBypass);
    const noStoreCache = normalizeGatewayCacheNoStore(normalizedParams.cacheNoStore);
    const {
      cacheBypass: _cacheBypass,
      cacheNoStore: _cacheNoStore,
      bufferedTimeoutMs: _bufferedTimeoutMs,
      signal,
      ...requestParams
    } = normalizedParams;
    const res = await this.requestStreamingResponse(method, path, {
      method,
      headers: this.transport.headers({
        "X-Punk-App": this.identity.app,
        "X-Punk-Agent": this.identity.agent,
        "X-Punk-Subject": this.identity.subject,
        ...gatewayCacheHeaders(bypassCache, noStoreCache),
      }),
      body: JSON.stringify({ ...requestParams, stream: true }),
    }, signal);
    if (!res.ok) {
      throw this.transport.toError(
        method,
        path,
        res,
        await this.transport.readResponseText(method, path, res, undefined, signal),
      );
    }
    const runId = res.headers.get("x-punk-run-id") ?? "";
    const route = res.headers.get("x-punk-route") ?? "unknown";
    const streamedToolCalls = new Map<number, StreamToolCallState>();
    let finishReason: string | undefined;
    for await (const frame of sseFrames(res, method, path, signal)) {
      if (frame.data === "[DONE]") {
        yield {
          type: "done",
          content: "",
          toolCalls: finishOpenAIStreamToolCalls(streamedToolCalls, method, path),
          runId,
          route,
          finishReason,
        };
        return;
      }
      const raw = parseSseJson(frame, method, path);
      this.transport.assertStreamFrameOk(method, path, frame, raw);
      const choice = Array.isArray(raw?.choices) ? raw.choices[0] : undefined;
      const delta = isRecord(choice?.delta) ? choice.delta as Record<string, unknown> : {};
      const frameFinishReason = normalizeTerminalReason(choice?.finish_reason);
      if (frameFinishReason !== undefined) finishReason = frameFinishReason;
      mergeOpenAIStreamToolCalls(delta.tool_calls, streamedToolCalls, method, path);
      const content = streamDeltaText(delta.content, method, path);
      const refusal = streamDeltaRefusal(delta.refusal, method, path);
      yield {
        type: "delta",
        content: content.length > 0 ? content : refusal ?? "",
        ...(refusal !== undefined ? { refusal } : {}),
        toolCalls: streamToolCallSnapshot(streamedToolCalls),
        runId,
        route,
        raw,
        usage: normalizeOpenAIUsage(raw),
        model: normalizeModel(raw),
        provider: normalizeProvider(raw),
        finishReason,
      };
    }
    throw malformedApiResponse(method, path, "stream ended before [DONE]");
  }

  /** Send an Anthropic-compatible Messages request through the gateway. */
  async messages(params: AnthropicMessageParams): Promise<AnthropicMessageResult> {
    const method = "POST";
    const path = "/v1/messages";
    const bypassCache = normalizeGatewayCacheBypass(params.cacheBypass);
    const noStoreCache = normalizeGatewayCacheNoStore(params.cacheNoStore);
    const anthropicBeta = normalizeAnthropicBetaHeader(params.betas);
    const {
      betas: _betas,
      cacheBypass: _cacheBypass,
      cacheNoStore: _cacheNoStore,
      bufferedTimeoutMs,
      signal,
      ...requestParams
    } = params;
    const { response: res, body: raw } = await this.requestBufferedJson<any>(
      method,
      path,
      {
        method,
        headers: this.transport.headers({
          "anthropic-version": "2023-06-01",
          "anthropic-beta": anthropicBeta,
          "X-Punk-App": this.identity.app,
          "X-Punk-Agent": this.identity.agent,
          "X-Punk-Subject": this.identity.subject,
          ...gatewayCacheHeaders(bypassCache, noStoreCache),
        }),
        body: JSON.stringify({ ...requestParams, stream: false }),
      },
      signal,
      bufferedTimeoutMs,
    );
    return {
      content: anthropicMessageText(raw, method, path),
      contentBlocks: anthropicContentBlocks(raw, method, path),
      runId: res.headers.get("x-punk-run-id") ?? "",
      route: res.headers.get("x-punk-route") ?? "unknown",
      raw,
      usage: normalizeAnthropicUsage(raw),
      model: normalizeModel(raw),
      provider: normalizeProvider(raw),
      stopReason: normalizeTerminalReason(raw?.stop_reason),
    };
  }

  /** Stream an Anthropic-compatible Messages request through the gateway. */
  streamMessages(params: AnthropicMessageParams): AsyncIterable<AnthropicMessageStreamChunk> {
    return this.messagesStream(params);
  }

  /** Stream an Anthropic-compatible Messages request through the gateway. */
  async *messagesStream(params: AnthropicMessageParams): AsyncIterable<AnthropicMessageStreamChunk> {
    const method = "POST";
    const path = "/v1/messages";
    const bypassCache = normalizeGatewayCacheBypass(params.cacheBypass);
    const noStoreCache = normalizeGatewayCacheNoStore(params.cacheNoStore);
    const anthropicBeta = normalizeAnthropicBetaHeader(params.betas);
    const {
      betas: _betas,
      cacheBypass: _cacheBypass,
      cacheNoStore: _cacheNoStore,
      bufferedTimeoutMs: _bufferedTimeoutMs,
      signal,
      ...requestParams
    } = params;
    const res = await this.requestStreamingResponse(method, path, {
      method,
      headers: this.transport.headers({
        "anthropic-version": "2023-06-01",
        "anthropic-beta": anthropicBeta,
        "X-Punk-App": this.identity.app,
        "X-Punk-Agent": this.identity.agent,
        "X-Punk-Subject": this.identity.subject,
        ...gatewayCacheHeaders(bypassCache, noStoreCache),
      }),
      body: JSON.stringify({ ...requestParams, stream: true }),
    }, signal);
    if (!res.ok) {
      throw this.transport.toError(
        method,
        path,
        res,
        await this.transport.readResponseText(method, path, res, undefined, signal),
      );
    }
    const runId = res.headers.get("x-punk-run-id") ?? "";
    const route = res.headers.get("x-punk-route") ?? "unknown";
    let model: string | undefined;
    let usage: PunkUsage | undefined;
    let stopReason: string | undefined;
    const streamedToolCalls = new Map<number, StreamToolCallState>();
    for await (const frame of sseFrames(res, method, path, signal)) {
      const raw = parseSseJson(frame, method, path);
      this.transport.assertStreamFrameOk(method, path, frame, raw);
      if (!isRecord(raw)) throw malformedApiResponse(method, path, "stream data must be an object");
      updateAnthropicStreamToolCalls(raw, streamedToolCalls, method, path);
      const message = isRecord(raw.message) ? raw.message : undefined;
      const delta = isRecord(raw.delta) ? raw.delta : undefined;
      const frameStopReason = normalizeTerminalReason(delta?.stop_reason);
      if (frameStopReason !== undefined) stopReason = frameStopReason;
      if (typeof message?.model === "string") model = message.model;
      const messageUsage = normalizeAnthropicUsage(raw.message);
      if (messageUsage) usage = messageUsage;
      if (isRecord(raw?.usage)) {
        usage = normalizeAnthropicUsage({ usage: { ...(usage?.raw as Record<string, unknown> | undefined), ...raw.usage } });
      }
      if (raw?.type === "content_block_delta") {
        if (delta?.type === "text_delta" && typeof delta.text !== "string") {
          throw malformedApiResponse(method, path, "stream text_delta.text was not a string");
        }
        yield {
          type: "delta",
          content: typeof delta?.text === "string" ? delta.text : "",
          toolCalls: streamToolCallSnapshot(streamedToolCalls),
          runId,
          route,
          event: frame.event,
          raw,
          usage,
          model,
          provider: normalizeProvider(raw),
          stopReason,
        };
      }
      if (raw?.type === "message_stop") {
        yield {
          type: "done",
          content: "",
          toolCalls: finishAnthropicStreamToolCalls(streamedToolCalls, method, path),
          runId,
          route,
          event: frame.event,
          raw,
          usage,
          model,
          provider: normalizeProvider(raw),
          stopReason,
        };
        return;
      }
    }
    throw malformedApiResponse(method, path, "stream ended before message_stop");
  }

}
