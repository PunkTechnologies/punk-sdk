import { AsyncLocalStorage } from "node:async_hooks";

export interface PunkModelRun {
  runId: string;
  route: string;
  capturedAt: string;
}

export interface InvocationContext {
  requestId: string;
  currentModelRunId?: string;
  modelRuns: PunkModelRun[];
}

export const invocationStorage =
  new AsyncLocalStorage<InvocationContext>();

export const capturePunkResponseHeaders: typeof fetch = async (
  input,
  init,
) => {
  const response = await globalThis.fetch(input, init);
  const runId = response.headers.get("x-punk-run-id")?.trim();

  if (runId) {
    const context = invocationStorage.getStore();

    if (context) {
      const route =
        response.headers.get("x-punk-route")?.trim() ?? "unknown";

      context.currentModelRunId = runId;
      context.modelRuns.push({
        runId,
        route,
        capturedAt: new Date().toISOString(),
      });
    }
  }

  return response;
};

export function currentPunkRunId(): string | undefined {
  return invocationStorage.getStore()?.currentModelRunId;
}

export function currentInvocation(): InvocationContext {
  const context = invocationStorage.getStore();

  if (!context) {
    throw new Error("No active agent invocation context");
  }

  return context;
}
