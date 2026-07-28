import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const packageDir = path.resolve(import.meta.dir, "..");
const tempDir = await mkdtemp(path.join(os.tmpdir(), "punk-sdk-pack-"));

function run(command: string[], cwd = packageDir): void {
  const result = Bun.spawnSync(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${command.join(" ")} failed with ${result.exitCode}`);
}

try {
  run(["bun", "run", "build"]);
  run(["npm", "pack", ".", "--ignore-scripts", "--pack-destination", tempDir]);
  const tarball = path.join(tempDir, `punktechnologies-sdk-${JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8")).version}.tgz`);

  const consumerDir = path.join(tempDir, "consumer");
  await Bun.write(path.join(consumerDir, "package.json"), JSON.stringify({
    private: true,
    type: "module",
    dependencies: { "@punktechnologies/sdk": `file:${tarball}` },
  }));
  await Bun.write(path.join(consumerDir, "consumer.mjs"), `
    import Punk, { PUNK_CHORUS_MODEL, punkChorusChat } from "@punktechnologies/sdk";
    import { createPunkOpenAIConfig } from "@punktechnologies/sdk/openai";
    import { createPunkAnthropicConfig } from "@punktechnologies/sdk/anthropic";
    import { createPunkVercelAIConfig as createCanonicalVercelConfig } from "@punktechnologies/sdk/vercel";
    import { createPunkVercelAIConfig } from "@punktechnologies/sdk/vercel-ai";
    import { createPunkLangChainConfig } from "@punktechnologies/sdk/langchain";
    import { openRouterModel } from "@punktechnologies/sdk/openrouter";
    const punk = new Punk({ baseUrl: "https://punk.test", app: "pack-smoke" });
    if (punkChorusChat({ messages: [] }).model !== PUNK_CHORUS_MODEL) throw new Error("root export drift");
    for (const value of [createPunkOpenAIConfig(), createPunkAnthropicConfig(), createCanonicalVercelConfig(), createPunkVercelAIConfig(), createPunkLangChainConfig(), openRouterModel("openai/gpt-4o")]) {
      if (!value) throw new Error("subpath export drift");
    }
  `);
  await Bun.write(path.join(consumerDir, "consumer.ts"), `
    import Punk, { type ChatParams, type ChatResult, type FeedbackMetricsInput, type RouteExplanation, type ToolDefinition } from "@punktechnologies/sdk";
    import { createPunkOpenAIConfig } from "@punktechnologies/sdk/openai";
    import { createPunkAnthropicConfig } from "@punktechnologies/sdk/anthropic";
    import { createPunkVercelAIConfig } from "@punktechnologies/sdk/vercel";
    import { createPunkVercelAIConfig as createPunkVercelAlias } from "@punktechnologies/sdk/vercel-ai";
    import { createPunkLangChainConfig } from "@punktechnologies/sdk/langchain";
    import { openRouterModel } from "@punktechnologies/sdk/openrouter";
    const punk: Punk = new Punk();
    const result: Pick<ChatResult, "route"> = { route: "live" };
    const explanation: RouteExplanation | null = null;
    const feedback: FeedbackMetricsInput = {
      metrics: { resolution: { score: true, reason: "ticket resolved" }, latency_ms: 120 },
      optimize: "max",
      source: "packed-consumer",
    };
    const feedbackRequest: Promise<void> = punk.feedbackMetrics("run_123", feedback);
    const writeTool: ToolDefinition<{ requestId: string }, { sent: boolean }> = {
      name: "email.send",
      sideEffectLevel: 3,
      idempotencyKey: ({ requestId }) => requestId,
      execute: async () => ({ sent: true }),
    };
    const tracedWrite = punk.traceTool(writeTool);
    const toolContinuation: ChatParams = {
      model: "gpt-4o-mini",
      messages: [
        { role: "user", content: "Look up account acct_42" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "call_lookup_1",
            type: "function",
            function: { name: "lookup_account", arguments: '{"id":"acct_42"}' },
          }],
        },
        {
          role: "tool",
          tool_call_id: "call_lookup_1",
          content: '{"plan":"enterprise"}',
        },
      ],
    };
    void [punk, result, explanation, feedbackRequest, toolContinuation, tracedWrite, createPunkOpenAIConfig(), createPunkAnthropicConfig(), createPunkVercelAIConfig(), createPunkVercelAlias(), createPunkLangChainConfig(), openRouterModel("openai/gpt-4o")];
  `);
  await Bun.write(path.join(consumerDir, "tsconfig.json"), JSON.stringify({
    compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, skipLibCheck: false, noEmit: true },
    include: ["consumer.ts"],
  }));
  run(["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"], consumerDir);
  run(["node", "consumer.mjs"], consumerDir);
  run(["node", path.resolve(packageDir, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json"], consumerDir);
  console.log("packed SDK runtime and TypeScript consumer smoke passed");
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
