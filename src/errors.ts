/** Machine-readable evidence attached to a non-2xx Punk API response. */
export interface PunkApiResponseEvidence {
  /** Punk run id, when the request reached the governed runtime. */
  runId?: string;
  /** Route selected for the failed or blocked request. */
  route?: string;
  /** Retry delay from Retry-After, normalized to whole seconds when valid. */
  retryAfterSeconds?: number;
}

/** Structured non-2xx response evidence for retries and run correlation. */
export class PunkApiResponseError extends Error {
  readonly runId?: string;
  readonly route?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    readonly status: number,
    readonly method: string,
    readonly path: string,
    message: string,
    evidence: PunkApiResponseEvidence = {},
  ) {
    super(message);
    this.name = "PunkApiResponseError";
    this.runId = evidence.runId;
    this.route = evidence.route;
    this.retryAfterSeconds = evidence.retryAfterSeconds;
  }
}
