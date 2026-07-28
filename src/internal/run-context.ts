import { AsyncLocalStorage } from "node:async_hooks";
import { cleanPathId } from "./validators";

/** Async-call-local run identity used by traced tools. */
export class RunContext {
  private readonly storage = new AsyncLocalStorage<string>();

  current(): string | undefined {
    return this.storage.getStore();
  }

  async withRun<T>(
    run: string | { runId?: string | null | undefined },
    fn: () => T | Promise<T>,
  ): Promise<Awaited<T>> {
    const rawRunId = typeof run === "string" ? run : run.runId;
    return await this.storage.run(cleanPathId("run id", rawRunId ?? ""), fn);
  }
}
