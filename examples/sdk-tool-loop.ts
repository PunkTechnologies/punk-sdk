/**
 * SDK tool-loop example:
 * OpenAI-style tool declaration → hosted Punk gateway tool plan →
 * punk.traceTool(...) read tool → tool-result cache → route evidence.
 *
 * Run:
 *   PUNK_API_KEY=pk_... bun examples/sdk-tool-loop.ts
 *
 * Optional env:
 *   PUNK_BASE_URL=https://app.punktechnologies.com
 *   PUNK_EXAMPLE_MODEL=gpt-4o-mini
 *   PUNK_EXAMPLE_SUBJECT=user-1   # defaults to a fresh subject per process
 */

import { Punk } from "@punktechnologies/sdk";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const subject = process.env.PUNK_EXAMPLE_SUBJECT ?? `demo-${Date.now()}`;
const punk = new Punk({
  app: "examples",
  agent: "sdk-tool-loop-example",
  subject,
});

const model = process.env.PUNK_EXAMPLE_MODEL ?? "gpt-4o-mini";
const ticket = {
  subject: "Duplicate renewal charge",
  description: "We were billed twice for the same renewal and need escalation.",
};

let executions = 0;
const crmLookup = punk.traceTool({
  name: "crm_lookup",
  sideEffectLevel: 1,
  ttlSeconds: 300,
  schemaFp: "crm_lookup_v1",
  execute: async (args: { query: string }) => {
    executions++;
    return {
      query: args.query,
      accountId: "acct_42",
      plan: "pro",
      openInvoices: 2,
      renewalRisk: "high",
    };
  },
});

const first = await askForToolPlan();
const firstArgs = first.toolCalls[0] ? JSON.parse(first.toolCalls[0].function.arguments) : { query: ticket.subject };
const firstToolResult = await punk.withRun(first, async () => {
  await crmLookup(firstArgs);
  return crmLookup(firstArgs);
});

const second = await askForToolPlan();
const secondArgs = second.toolCalls[0] ? JSON.parse(second.toolCalls[0].function.arguments) : firstArgs;
const secondToolResult = await punk.withRun(second, async () => crmLookup(secondArgs));

console.log("subject:", subject);
console.log("\nchat routes");
console.table([
  {
    attempt: 1,
    route: first.route,
    run: first.runId,
    toolCalls: first.toolCalls.length,
  },
  {
    attempt: 2,
    route: second.route,
    run: second.runId,
    toolCalls: second.toolCalls.length,
  },
]);

console.log("\ntool results");
console.log("first:", firstToolResult);
console.log("second:", secondToolResult);
console.log("actual tool executions:", executions, "(repeat calls should be served from the tool-result cache)");

for (const result of [first, second]) {
  const detail = await punk.runDetail(result.runId);
  const cacheEvents = detail.events
    .filter((event) => event.type.includes("cache"))
    .map((event) => `${event.type}:${String((event.payload as any).cacheType ?? "")}`);
  console.log(`\nrun ${result.runId}`);
  console.log("route explanation:", detail.run.routeExplanation?.reason ?? "(not recorded)");
  console.log("cache events:", cacheEvents.length > 0 ? cacheEvents.join(", ") : "(none)");
}

const secondSavings = await punk.savingsForRun(second.runId);
console.log("\nsecond run savings:", {
  route: secondSavings.route,
  costUsd: secondSavings.costUsd.toFixed(6),
  savedUsd: secondSavings.savedUsd.toFixed(6),
});

async function askForToolPlan() {
  return punk.chat({
    model,
    temperature: 0,
    messages: [
      {
        role: "system",
        content:
          "Use tools when account context is needed. Return a tool call before final triage.",
      },
      {
        role: "user",
        content: JSON.stringify(ticket),
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "crm_lookup",
          description: "Look up CRM account context for a support ticket.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string" },
            },
            required: ["query"],
          },
          sideEffectLevel: 1,
          ttlSeconds: 300,
        },
      },
    ],
  });
}
