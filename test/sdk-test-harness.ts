import { afterEach, beforeEach } from "bun:test";

export interface RecordedCall {
  url: string;
  init: RequestInit;
  body: any;
}

export interface SdkTestHarness {
  calls: RecordedCall[];
  responder: (url: string, init: RequestInit) => Response;
}

/** Installs an isolated fetch recorder for one SDK test module. */
export function installSdkTestHarness(): SdkTestHarness {
  const harness: SdkTestHarness = {
    calls: [],
    responder: () => json({ ok: true }),
  };
  const originalFetch = globalThis.fetch;
  const sdkEnvKeys = ["PUNK_BASE_URL", "PUNK_API_KEY", "PUNK_APP", "PUNK_AGENT", "PUNK_SUBJECT"] as const;
  const originalSdkEnv = Object.fromEntries(sdkEnvKeys.map((key) => [key, process.env[key]])) as Record<
    (typeof sdkEnvKeys)[number],
    string | undefined
  >;

  beforeEach(() => {
    for (const key of sdkEnvKeys) delete process.env[key];
    harness.calls = [];
    harness.responder = () => json({ ok: true });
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
      harness.calls.push({ url, init: init ?? {}, body });
      return harness.responder(url, init ?? {});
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

  return harness;
}

export function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

export function headerOf(call: RecordedCall, name: string): string | undefined {
  const headers = (call.init.headers ?? {}) as Record<string, string>;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name.toLowerCase()) return value;
  }
  return undefined;
}

export function traceCalls(harness: SdkTestHarness): RecordedCall[] {
  return harness.calls.filter((call) => call.url.endsWith("/api/v1/trace"));
}
