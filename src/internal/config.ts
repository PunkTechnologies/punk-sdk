import type { PunkOptions } from "../contracts";
import {
  DEFAULT_BASE_URL,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_IDENTITY_HEADER_CHARS,
  MAX_REQUEST_TIMEOUT_MS,
} from "./constants";

export function readEnv(name: string): string | undefined {
  const env = (globalThis as any)?.process?.env;
  if (!env || typeof env !== "object") return undefined;
  const value = env[name];
  return typeof value === "string" ? value : undefined;
}

export function optionOrEnv<K extends keyof PunkOptions>(
  opts: PunkOptions,
  key: K,
  envName: string,
): PunkOptions[K] | string | undefined {
  return Object.prototype.hasOwnProperty.call(opts, key) ? opts[key] : readEnv(envName);
}

export function normalizeBaseUrl(value: string | undefined): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  const raw = trimmed || DEFAULT_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Punk SDK requires baseUrl to be an absolute http(s) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Punk SDK requires baseUrl to use http or https");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Punk SDK requires baseUrl without embedded credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("Punk SDK requires baseUrl without query parameters or fragments");
  }

  let pathname = parsed.pathname.replace(/\/+$/, "");
  let strippedEndpoint = false;
  for (const endpoint of ["/v1/chat/completions", "/v1/messages"] as const) {
    if (pathname.endsWith(endpoint)) {
      pathname = pathname.slice(0, -endpoint.length);
      strippedEndpoint = true;
      break;
    }
  }
  if (!strippedEndpoint && pathname.endsWith("/v1")) {
    pathname = pathname.slice(0, -"/v1".length);
  }
  parsed.pathname = pathname || "/";
  return parsed.href.replace(/\/+$/, "");
}

export function cleanIdentityValue(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function cleanHeaderIdentityValue(label: string, value: string | undefined): string | undefined {
  const trimmed = cleanIdentityValue(value);
  if (trimmed === undefined) return undefined;
  if (trimmed.length > MAX_IDENTITY_HEADER_CHARS) {
    throw new Error(`Punk SDK requires '${label}' to be ${MAX_IDENTITY_HEADER_CHARS} characters or fewer`);
  }
  if (/\s/.test(trimmed)) {
    throw new Error(`Punk SDK requires '${label}' to contain no whitespace`);
  }
  return trimmed;
}

export function normalizeRequestTimeoutMs(value: number | undefined): number {
  if (value === undefined) return DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_REQUEST_TIMEOUT_MS) {
    throw new Error(
      `Punk SDK requires requestTimeoutMs to be an integer from 1 to ${MAX_REQUEST_TIMEOUT_MS}`,
    );
  }
  return value;
}
