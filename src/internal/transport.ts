import type { SseFrame } from "./protocols";
import { DEFAULT_REQUEST_TIMEOUT_MS, MAX_SDK_RESPONSE_BODY_BYTES } from "./constants";
import { PunkApiResponseError, type PunkApiResponseEvidence } from "../errors";
import { abortReason, settleWithSignal } from "./abort";

/** Owns HTTP request construction and error normalization for every SDK surface. */
export class HttpTransport {
  constructor(
    readonly baseUrl: string,
    private readonly apiKey?: string,
    private readonly requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  ) {}

  headers(extra?: Record<string, string | undefined>): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    if (extra) {
      for (const [key, value] of Object.entries(extra)) {
        if (value !== undefined && value !== "") headers[key] = value;
      }
    }
    return headers;
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options: { signal?: AbortSignal; headers?: Record<string, string | undefined> } = {},
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => controller.abort(options.signal?.reason);
    if (options.signal?.aborted) onCallerAbort();
    else options.signal?.addEventListener("abort", onCallerAbort, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Punk API ${method} ${path} timed out after ${this.requestTimeoutMs}ms`));
    }, this.requestTimeoutMs);

    try {
      let response: Response;
      try {
        const fetchOperation = fetch(`${this.baseUrl}${path}`, {
          method,
          headers: this.headers(options.headers),
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: controller.signal,
        });
        response = await settleWithSignal(fetchOperation, controller.signal, (lateResponse) => {
          void lateResponse.body?.cancel("Punk SDK request deadline elapsed").catch(() => undefined);
        });
      } catch (error) {
        if (options.signal?.aborted) throw abortReason(options.signal);
        if (timedOut) throw abortReason(controller.signal);
        this.throwTransportError(method, path, error, options.signal);
      }

      try {
        return await this.parseJsonResponse<T>(method, path, response, controller.signal);
      } catch (error) {
        if (options.signal?.aborted) throw abortReason(options.signal);
        if (timedOut) throw abortReason(controller.signal);
        throw error;
      }
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  async parseJsonResponse<T>(
    method: string,
    path: string,
    response: Response,
    signal?: AbortSignal,
  ): Promise<T> {
    const text = await this.readResponseText(method, path, response, MAX_SDK_RESPONSE_BODY_BYTES, signal);
    if (!response.ok) throw this.toError(method, path, response, text);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(
        `Punk API ${method} ${path} returned non-JSON response: ${response.status} ${response.statusText}` +
          (text ? ` — ${text.slice(0, 500)}` : ""),
      );
    }
  }

  async readResponseText(
    method: string,
    path: string,
    response: Response,
    maxBytes = MAX_SDK_RESPONSE_BODY_BYTES,
    signal?: AbortSignal,
  ): Promise<string> {
    const declaredLength = response.headers.get("content-length")?.trim();
    if (declaredLength && /^\d+$/.test(declaredLength)) {
      const declaredBytes = Number(declaredLength);
      if (!Number.isSafeInteger(declaredBytes) || declaredBytes > maxBytes) {
        void response.body?.cancel("Punk SDK response exceeded byte limit").catch(() => undefined);
        throw this.responseBodyLimitError(method, path, response, maxBytes);
      }
    }
    if (!response.body) return "";

    const reader = response.body.getReader();
    let receivedBytes = 0;
    let bytes = new Uint8Array(Math.min(maxBytes, 64 * 1024));
    let finished = false;
    try {
      while (true) {
        const readOperation = reader.read();
        const { done, value } = signal
          ? await settleWithSignal(readOperation, signal)
          : await readOperation;
        if (done) {
          finished = true;
          break;
        }
        const nextBytes = receivedBytes + value.byteLength;
        if (nextBytes > maxBytes) {
          throw this.responseBodyLimitError(method, path, response, maxBytes);
        }
        if (nextBytes > bytes.byteLength) {
          const capacity = Math.min(maxBytes, Math.max(nextBytes, Math.max(1, bytes.byteLength * 2)));
          const grown = new Uint8Array(capacity);
          grown.set(bytes.subarray(0, receivedBytes));
          bytes = grown;
        }
        bytes.set(value, receivedBytes);
        receivedBytes = nextBytes;
      }
      return new TextDecoder().decode(bytes.subarray(0, receivedBytes));
    } finally {
      if (!finished) {
        void reader.cancel("Punk SDK response exceeded byte limit").catch(() => undefined);
      }
      reader.releaseLock();
    }
  }

  responseBodyLimitError(method: string, path: string, response: Response, maxBytes: number): Error {
    const responseEvidence = this.responseEvidence(response);
    const evidenceLabel = this.responseEvidenceLabel(responseEvidence);
    const message =
      `Punk API ${method} ${path} response body exceeded ${maxBytes}-byte limit: ` +
        `${response.status} ${response.statusText}` +
        (evidenceLabel ? ` (${evidenceLabel})` : "");
    return response.ok
      ? new Error(message)
      : new PunkApiResponseError(response.status, method, path, message, responseEvidence);
  }

  toError(method: string, path: string, response: Response, text: string): PunkApiResponseError {
    const message = this.responseErrorMessage(text);
    const responseEvidence = this.responseEvidence(response);
    const evidenceLabel = this.responseEvidenceLabel(responseEvidence);
    return new PunkApiResponseError(
      response.status,
      method,
      path,
      `Punk API ${method} ${path} failed: ${response.status} ${response.statusText}` +
        (evidenceLabel ? ` (${evidenceLabel})` : "") +
        (message ? ` — ${message}` : ""),
      responseEvidence,
    );
  }

  private responseEvidence(response: Response): PunkApiResponseEvidence {
    const runId = response.headers.get("x-punk-run-id");
    const route = response.headers.get("x-punk-route");
    const retryAfterSeconds = this.retryAfterSeconds(response.headers.get("retry-after"));
    return {
      ...(runId ? { runId } : {}),
      ...(route ? { route } : {}),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    };
  }

  private responseEvidenceLabel(evidence: PunkApiResponseEvidence): string {
    return [evidence.runId ? `run ${evidence.runId}` : "", evidence.route ? `route ${evidence.route}` : ""]
      .filter(Boolean)
      .join(", ");
  }

  private retryAfterSeconds(value: string | null, nowMs = Date.now()): PunkApiResponseEvidence["retryAfterSeconds"] {
    if (value === null) return undefined;
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const seconds = Number(trimmed);
      return Number.isSafeInteger(seconds) ? seconds : undefined;
    }
    const retryAtMs = Date.parse(trimmed);
    return Number.isFinite(retryAtMs) ? Math.max(0, Math.ceil((retryAtMs - nowMs) / 1000)) : undefined;
  }

  toTransportError(method: string, path: string, error: unknown): Error {
    const reason = error instanceof Error ? error.message : String(error);
    return new Error(`Punk API ${method} ${path} could not reach ${this.baseUrl}: ${reason}`);
  }

  throwTransportError(method: string, path: string, error: unknown, signal?: AbortSignal): never {
    if (signal?.aborted) throw error;
    throw this.toTransportError(method, path, error);
  }

  responseErrorMessage(text: string): string {
    if (!text) return "";
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      return text.slice(0, 500);
    }
    const error = data?.error;
    let message = "";
    if (error && typeof error === "object") {
      if (typeof error.message === "string" && error.message.trim()) message = error.message.trim();
      else if (typeof error.code === "string" && error.code.trim()) message = error.code.trim();
      else {
        try {
          message = JSON.stringify(error);
        } catch {
          message = String(error);
        }
      }
      const details = ["code", "type"]
        .map((key) => (typeof error[key] === "string" ? error[key].trim() : ""))
        .filter((value) => value.length > 0 && value !== message);
      if (details.length > 0) message += ` (${[...new Set(details)].join(", ")})`;
    } else if (typeof data?.message === "string" && data.message.trim()) {
      message = data.message.trim();
      if (typeof error === "string" && error.trim() && error.trim() !== message) {
        message += ` (${error.trim()})`;
      }
    } else if (typeof error === "string" && error.trim()) {
      message = error.trim();
    } else {
      message = text.slice(0, 500);
    }
    if (Array.isArray(data?.validation) && data.validation.length > 0) {
      message += `: ${data.validation.slice(0, 3).map((value: unknown) => String(value)).join("; ")}`;
    }
    return message.slice(0, 500);
  }

  assertStreamFrameOk(method: string, path: string, frame: SseFrame, raw: any): void {
    if (frame.event !== "error" && raw?.type !== "error" && raw?.error === undefined) return;
    let text = "";
    try {
      text = JSON.stringify(raw);
    } catch {
      text = frame.data;
    }
    const message = this.responseErrorMessage(text) || frame.data.slice(0, 500);
    throw new Error(`Punk API ${method} ${path} stream failed${message ? ` — ${message}` : ""}`);
  }
}
