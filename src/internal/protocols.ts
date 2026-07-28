import type { AnthropicContentBlock, ChatToolCall, PunkUsage } from "../contracts";
import { settleWithSignal } from "./abort";
import { MAX_TOOL_CACHE_DIMENSION_CHARS } from "./constants";
import { isRecord, malformedApiResponse, malformedChatResponse } from "./validators";

export function stringifyToolArguments(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value ?? {}) ?? "{}";
  } catch {
    return "{}";
  }
}

export function normalizeChatToolCalls(value: unknown): ChatToolCall[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((tc: any, index: number): ChatToolCall | null => {
      const name = tc?.function?.name;
      if (typeof name !== "string" || name.length === 0) return null;
      return {
        id: typeof tc?.id === "string" && tc.id.length > 0 ? tc.id : `call_${index}`,
        type: "function",
        function: {
          name,
          arguments: stringifyToolArguments(tc.function.arguments),
        },
      };
    })
    .filter((tc): tc is ChatToolCall => tc !== null);
}

export function firstChatMessage(raw: unknown, method: string, path: string): unknown {
  if (raw === null || typeof raw !== "object" || !Array.isArray((raw as any).choices)) {
    throw malformedChatResponse(method, path, "missing choices array");
  }
  const choice = (raw as any).choices[0];
  if (choice === null || typeof choice !== "object" || Array.isArray(choice)) {
    throw malformedChatResponse(method, path, "missing choices[0]");
  }
  const message = choice.message;
  if (message === null || typeof message !== "object" || Array.isArray(message)) {
    throw malformedChatResponse(method, path, "missing choices[0].message");
  }
  const content = (message as any).content;
  const hasToolCalls = normalizeChatToolCalls((message as any).tool_calls).length > 0;
  const hasRefusal = typeof (message as any).refusal === "string";
  const finishReason = normalizeTerminalReason((choice as any).finish_reason);
  const terminalSafetyStop = content === null && (finishReason === "content_filter" || finishReason === "refusal");
  if ((content === undefined || content === null) && !hasToolCalls && !hasRefusal && !terminalSafetyStop) {
    throw malformedChatResponse(method, path, "choices[0].message has no content or tool_calls");
  }
  return message;
}

export function chatMessageContentToString(
  value: unknown,
  method = "POST",
  path = "/v1/chat/completions",
): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) {
    throw malformedChatResponse(method, path, "message.content was not a string, null, or text parts array");
  }
  return value.map((part, index) => textPartToString(part, method, path, `message.content[${index}]`)).join("");
}

export function chatMessageText(message: any, method = "POST", path = "/v1/chat/completions"): string {
  if ((message?.content === null || message?.content === undefined) && typeof message?.refusal === "string") {
    return message.refusal;
  }
  return chatMessageContentToString(message?.content, method, path);
}

export function textPartToString(
  part: unknown,
  method = "POST",
  path = "/v1/chat/completions",
  label = "message.content[]",
): string {
  if (typeof part === "string") return part;
  if (!isRecord(part)) {
    throw malformedChatResponse(method, path, `${label} was not a string or content-part object`);
  }
  const declaredField = part.type === "text"
    ? "text"
    : part.type === "output_text"
      ? "output_text"
      : part.type === "refusal"
        ? "refusal"
        : undefined;
  if (declaredField !== undefined) {
    const value = part[declaredField];
    if (typeof value !== "string") {
      throw malformedChatResponse(method, path, `${label}.${declaredField} was not a string`);
    }
    return value;
  }
  for (const field of ["text", "output_text", "refusal"] as const) {
    if (!Object.prototype.hasOwnProperty.call(part, field)) continue;
    if (typeof part[field] !== "string") {
      throw malformedChatResponse(method, path, `${label}.${field} was not a string`);
    }
    return part[field];
  }
  return "";
}

export function finiteNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function normalizeOpenAIUsage(raw: any): PunkUsage | undefined {
  if (!isRecord(raw?.usage)) return undefined;
  const usage = raw.usage as Record<string, unknown>;
  const normalized: PunkUsage = { raw: raw.usage };
  const inputTokens = finiteNonNegativeNumber(usage.prompt_tokens ?? usage.input_tokens);
  const outputTokens = finiteNonNegativeNumber(usage.completion_tokens ?? usage.output_tokens);
  const totalTokens = finiteNonNegativeNumber(usage.total_tokens);
  if (inputTokens !== undefined) normalized.inputTokens = inputTokens;
  if (outputTokens !== undefined) normalized.outputTokens = outputTokens;
  if (totalTokens !== undefined) normalized.totalTokens = totalTokens;
  if (normalized.totalTokens === undefined && inputTokens !== undefined && outputTokens !== undefined) {
    normalized.totalTokens = inputTokens + outputTokens;
  }
  return normalized;
}

export function normalizeAnthropicUsage(raw: any): PunkUsage | undefined {
  if (!isRecord(raw?.usage)) return undefined;
  const usage = raw.usage as Record<string, unknown>;
  const normalized: PunkUsage = { raw: raw.usage };
  const inputTokens = finiteNonNegativeNumber(usage.input_tokens);
  const outputTokens = finiteNonNegativeNumber(usage.output_tokens);
  if (inputTokens !== undefined) normalized.inputTokens = inputTokens;
  if (outputTokens !== undefined) normalized.outputTokens = outputTokens;
  if (inputTokens !== undefined && outputTokens !== undefined) normalized.totalTokens = inputTokens + outputTokens;
  return normalized;
}

export function normalizeModel(raw: any): string | undefined {
  if (typeof raw?.model !== "string") return undefined;
  const model = raw.model.trim();
  return model.length > 0 ? model : undefined;
}

export function normalizeProvider(raw: any): string | undefined {
  for (const key of ["provider", "providerName", "provider_name"] as const) {
    if (typeof raw?.[key] !== "string") continue;
    const provider = raw[key].trim();
    if (provider.length > 0) return provider;
  }
  return undefined;
}

export function normalizeTerminalReason(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const reason = value.trim();
  return reason.length > 0 && reason.length <= 160 ? reason : undefined;
}

export function anthropicTextFromContent(value: unknown, method: string, path: string): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) {
    throw malformedApiResponse(method, path, "content must be a string or content block array");
  }
  return value.map((part, index) => {
    if (typeof part === "string") return part;
    if (!isRecord(part)) {
      throw malformedApiResponse(method, path, `content[${index}] was not a string or content block object`);
    }
    if (part.type === "text") {
      if (typeof part.text !== "string") {
        throw malformedApiResponse(method, path, `content[${index}].text was not a string`);
      }
      return part.text;
    }
    if (Object.prototype.hasOwnProperty.call(part, "text") && typeof part.text !== "string") {
      throw malformedApiResponse(method, path, `content[${index}].text was not a string`);
    }
    return "";
  }).join("");
}

export function anthropicMessageText(raw: unknown, method: string, path: string): string {
  if (!isRecord(raw)) throw malformedApiResponse(method, path, "missing response object");
  if (!Object.prototype.hasOwnProperty.call(raw, "content")) {
    throw malformedApiResponse(method, path, "missing content");
  }
  return anthropicTextFromContent(raw.content, method, path);
}

export function anthropicContentBlocks(raw: unknown, method: string, path: string): AnthropicContentBlock[] {
  if (!isRecord(raw)) throw malformedApiResponse(method, path, "missing response object");
  const content = raw.content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) throw malformedApiResponse(method, path, "content must be a string or content block array");
  return content.filter(isRecord) as AnthropicContentBlock[];
}

export interface SseFrame {
  event?: string;
  data: string;
}

/** A single SSE event should stay comfortably above Punk's bounded provider
 * output while preventing a missing frame delimiter from growing forever. */
export const MAX_SSE_FRAME_CHARS = 1024 * 1024;

export function parseSseFrame(frame: string): SseFrame | null {
  const data: string[] = [];
  let event: string | undefined;
  for (const line of frame.split(/\r?\n/)) {
    if (line.length === 0 || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      event = line.slice("event:".length).trim();
      continue;
    }
    if (line.startsWith("data:")) {
      const value = line.slice("data:".length);
      data.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }
  if (data.length === 0) return null;
  return { event, data: data.join("\n") };
}

export async function* sseFrames(
  res: Response,
  method: string,
  path: string,
  signal?: AbortSignal,
): AsyncGenerator<SseFrame> {
  if (!res.body) {
    throw new Error(`Punk API ${method} ${path} returned an empty stream`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let streamFinished = false;
  try {
    while (true) {
      const read = reader.read();
      const { done, value } = signal
        ? await settleWithSignal(read, signal)
        : await read;
      buffer += decoder.decode(value, { stream: !done });
      if (done) streamFinished = true;
      let boundary = buffer.search(/\r?\n\r?\n/);
      while (boundary >= 0) {
        const frameText = buffer.slice(0, boundary);
        if (frameText.length > MAX_SSE_FRAME_CHARS) {
          throw malformedApiResponse(method, path, `stream frame exceeded ${MAX_SSE_FRAME_CHARS} characters`);
        }
        const match = buffer.slice(boundary).match(/^\r?\n\r?\n/);
        buffer = buffer.slice(boundary + (match?.[0].length ?? 2));
        const frame = parseSseFrame(frameText);
        if (frame) yield frame;
        boundary = buffer.search(/\r?\n\r?\n/);
      }
      if (buffer.length > MAX_SSE_FRAME_CHARS) {
        throw malformedApiResponse(method, path, `stream frame exceeded ${MAX_SSE_FRAME_CHARS} characters`);
      }
      if (done) break;
    }
    const tailText = buffer.trim();
    if (tailText.length > MAX_SSE_FRAME_CHARS) {
      throw malformedApiResponse(method, path, `stream frame exceeded ${MAX_SSE_FRAME_CHARS} characters`);
    }
    const tail = parseSseFrame(tailText);
    if (tail) yield tail;
  } finally {
    if (!streamFinished) {
      try {
        void reader.cancel("Punk SDK stream closed before the response body finished")
          .catch(() => undefined);
      } catch {
        // Preserve the parsing/protocol error that caused the early exit.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // A hostile stream can retain a pending read after ignoring abort.
    }
  }
}

export function parseSseJson(frame: SseFrame, method: string, path: string): any {
  try {
    return JSON.parse(frame.data);
  } catch {
    throw malformedApiResponse(method, path, "stream data was not JSON");
  }
}

export function streamDeltaText(
  value: unknown,
  method = "POST",
  path = "/v1/chat/completions",
): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part, index) => textPartToString(part, method, path, `stream delta.content[${index}]`))
      .join("");
  }
  throw malformedApiResponse(method, path, "stream delta.content was not a string, null, or text parts array");
}

export function streamDeltaRefusal(
  value: unknown,
  method = "POST",
  path = "/v1/chat/completions",
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  throw malformedApiResponse(method, path, "stream delta.refusal was not a string or null");
}

export const MAX_STREAM_TOOL_CALLS = 128;
export const MAX_STREAM_TOOL_ARGUMENT_CHARS = MAX_SSE_FRAME_CHARS;
export const MAX_STREAM_TOOL_CALL_ID_CHARS = 512;

export interface StreamToolCallState {
  index: number;
  id?: string;
  name: string;
  arguments: string;
  completed?: boolean;
  receivedArgumentDelta?: boolean;
}

export function streamToolCallIndex(
  value: unknown,
  fallback: number,
  method: string,
  path: string,
): number {
  const index = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(index) || (index as number) < 0) {
    throw malformedApiResponse(method, path, "stream tool-call index must be a non-negative safe integer");
  }
  return index as number;
}

export function ensureStreamToolCallCapacity(
  states: Map<number, StreamToolCallState>,
  index: number,
  method: string,
  path: string,
): void {
  if (!states.has(index) && states.size >= MAX_STREAM_TOOL_CALLS) {
    throw malformedApiResponse(method, path, `stream exceeded ${MAX_STREAM_TOOL_CALLS} tool calls`);
  }
}

export function boundedStreamToolField(
  value: unknown,
  label: string,
  maxChars: number,
  method: string,
  path: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0 || value.length > maxChars) {
    throw malformedApiResponse(method, path, `stream ${label} must be a non-empty string ${maxChars} characters or fewer`);
  }
  return value;
}

export function appendStreamToolArguments(
  states: Map<number, StreamToolCallState>,
  state: StreamToolCallState,
  fragment: string,
  method: string,
  path: string,
): void {
  const total = [...states.values()].reduce((sum, call) => sum + call.arguments.length, 0);
  if (total + fragment.length > MAX_STREAM_TOOL_ARGUMENT_CHARS) {
    throw malformedApiResponse(
      method,
      path,
      `stream tool-call arguments exceeded ${MAX_STREAM_TOOL_ARGUMENT_CHARS} characters`,
    );
  }
  state.arguments += fragment;
}

export function streamToolCallSnapshot(states: Map<number, StreamToolCallState>): ChatToolCall[] {
  return [...states.values()]
    .sort((a, b) => a.index - b.index)
    .filter((call) => call.name.length > 0)
    .map((call) => ({
      id: call.id ?? `call_${call.index}`,
      type: "function" as const,
      function: { name: call.name, arguments: call.arguments },
    }));
}

export function mergeOpenAIStreamToolCalls(
  value: unknown,
  states: Map<number, StreamToolCallState>,
  method: string,
  path: string,
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw malformedApiResponse(method, path, "stream delta.tool_calls must be an array");
  }
  for (let offset = 0; offset < value.length; offset++) {
    const raw = value[offset];
    if (!isRecord(raw)) throw malformedApiResponse(method, path, `stream delta.tool_calls[${offset}] must be an object`);
    if (raw.type !== undefined && raw.type !== "function") {
      throw malformedApiResponse(method, path, `stream delta.tool_calls[${offset}].type must be function`);
    }
    if (raw.function !== undefined && !isRecord(raw.function)) {
      throw malformedApiResponse(method, path, `stream delta.tool_calls[${offset}].function must be an object`);
    }
    const index = streamToolCallIndex(raw.index, offset, method, path);
    ensureStreamToolCallCapacity(states, index, method, path);
    const state = states.get(index) ?? { index, name: "", arguments: "" };
    states.set(index, state);

    const id = boundedStreamToolField(raw.id, "tool-call id", MAX_STREAM_TOOL_CALL_ID_CHARS, method, path);
    if (id !== undefined) {
      if (state.id !== undefined && state.id !== id) {
        throw malformedApiResponse(method, path, `stream tool-call ${index} changed id`);
      }
      state.id = id;
    }

    const fn = isRecord(raw.function) ? raw.function : undefined;
    const name = boundedStreamToolField(
      fn?.name,
      "tool name",
      MAX_TOOL_CACHE_DIMENSION_CHARS,
      method,
      path,
    );
    if (name !== undefined) {
      if (state.name.length === 0 || name.startsWith(state.name)) state.name = name;
      else if (!state.name.endsWith(name)) state.name += name;
      if (state.name.length > MAX_TOOL_CACHE_DIMENSION_CHARS) {
        throw malformedApiResponse(
          method,
          path,
          `stream tool name must be ${MAX_TOOL_CACHE_DIMENSION_CHARS} characters or fewer`,
        );
      }
    }
    if (fn?.arguments !== undefined) {
      if (typeof fn.arguments !== "string") {
        throw malformedApiResponse(method, path, `stream delta.tool_calls[${offset}].function.arguments must be a string`);
      }
      appendStreamToolArguments(states, state, fn.arguments, method, path);
    }
  }
}

export function finishOpenAIStreamToolCalls(
  states: Map<number, StreamToolCallState>,
  method: string,
  path: string,
): ChatToolCall[] {
  for (const state of states.values()) {
    if (state.name.length === 0) {
      throw malformedApiResponse(method, path, `stream tool-call ${state.index} ended without a function name`);
    }
  }
  return streamToolCallSnapshot(states);
}

export function updateAnthropicStreamToolCalls(
  raw: Record<string, unknown>,
  states: Map<number, StreamToolCallState>,
  method: string,
  path: string,
): void {
  const type = raw.type;
  if (type === "content_block_start") {
    if (!isRecord(raw.content_block) || raw.content_block.type !== "tool_use") return;
    const index = streamToolCallIndex(raw.index, states.size, method, path);
    ensureStreamToolCallCapacity(states, index, method, path);
    if (states.has(index)) {
      throw malformedApiResponse(method, path, `stream tool-call ${index} started more than once`);
    }
    const id = boundedStreamToolField(
      raw.content_block.id,
      "tool-call id",
      MAX_STREAM_TOOL_CALL_ID_CHARS,
      method,
      path,
    );
    const name = boundedStreamToolField(
      raw.content_block.name,
      "tool name",
      MAX_TOOL_CACHE_DIMENSION_CHARS,
      method,
      path,
    );
    if (!id || !name) {
      throw malformedApiResponse(method, path, `stream tool-call ${index} must include id and name`);
    }
    const initialArguments = stringifyToolArguments(raw.content_block.input ?? {});
    const retainedArgumentChars = [...states.values()]
      .reduce((sum, call) => sum + call.arguments.length, 0);
    if (retainedArgumentChars + initialArguments.length > MAX_STREAM_TOOL_ARGUMENT_CHARS) {
      throw malformedApiResponse(
        method,
        path,
        `stream tool-call arguments exceeded ${MAX_STREAM_TOOL_ARGUMENT_CHARS} characters`,
      );
    }
    states.set(index, { index, id, name, arguments: initialArguments });
    return;
  }

  if (type === "content_block_delta" && isRecord(raw.delta) && raw.delta.type === "input_json_delta") {
    const index = streamToolCallIndex(raw.index, 0, method, path);
    const state = states.get(index);
    if (!state) throw malformedApiResponse(method, path, `stream input delta referenced unknown tool-call ${index}`);
    if (typeof raw.delta.partial_json !== "string") {
      throw malformedApiResponse(method, path, `stream tool-call ${index} input delta must include partial_json`);
    }
    if (!state.receivedArgumentDelta) {
      state.arguments = "";
      state.receivedArgumentDelta = true;
    }
    appendStreamToolArguments(states, state, raw.delta.partial_json, method, path);
    return;
  }

  if (type === "content_block_stop") {
    const index = streamToolCallIndex(raw.index, 0, method, path);
    const state = states.get(index);
    if (!state) return;
    if (state.arguments.length === 0) state.arguments = "{}";
    let parsed: unknown;
    try {
      parsed = JSON.parse(state.arguments);
    } catch {
      throw malformedApiResponse(method, path, `stream tool-call ${index} input was not valid JSON`);
    }
    if (!isRecord(parsed)) {
      throw malformedApiResponse(method, path, `stream tool-call ${index} input must be a JSON object`);
    }
    state.completed = true;
  }
}

export function finishAnthropicStreamToolCalls(
  states: Map<number, StreamToolCallState>,
  method: string,
  path: string,
): ChatToolCall[] {
  for (const state of states.values()) {
    if (!state.completed) {
      throw malformedApiResponse(method, path, `stream tool-call ${state.index} ended before content_block_stop`);
    }
  }
  return streamToolCallSnapshot(states);
}
