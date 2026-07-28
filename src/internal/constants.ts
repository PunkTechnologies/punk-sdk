export const DEFAULT_BASE_URL = "https://app.punktechnologies.com";
export const DEFAULT_APP = "default-app";
export const MAX_TOOL_CACHE_TTL_SECONDS = 24 * 60 * 60;
export const MAX_TOOL_CACHE_DIMENSION_CHARS = 120;
export const MAX_TOOL_IDEMPOTENCY_KEY_CHARS = 120;
export const MAX_IDENTITY_HEADER_CHARS = 120;
export const DEFAULT_WAIT_POLL_INTERVAL_MS = 250;
export const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
/** Default deadline for SDK control-plane, evidence, trace, and tool-cache requests. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
/** Largest SDK control-plane deadline accepted without overflowing runtime timers. */
export const MAX_REQUEST_TIMEOUT_MS = 15 * 60_000;
/** Hard ceiling for buffered API, chat, and streaming error response bodies. */
export const MAX_SDK_RESPONSE_BODY_BYTES = 8 * 1024 * 1024;
