/**
 * Punk + official OpenAI SDK + app-side tool tracing.
 *
 * Install:   npm i openai @punktechnologies/sdk
 *            (or: bun add openai @punktechnologies/sdk)
 * Run:       export PUNK_API_KEY=pk_...  # from https://app.punktechnologies.com
 *            bun examples/openai-tool-tracing.ts
 *
 * Use this when you already have an OpenAI-compatible agent app and want Punk
 * to connect gateway run evidence with local tool execution. The model call
 * stays on the official OpenAI client; the SDK only supplies hosted gateway
 * config and traces the tool call with the run id returned by Punk.
 */

import OpenAI from "openai";
import { Punk } from "@punktechnologies/sdk";
import { createPunkOpenAIConfig } from "@punktechnologies/sdk/openai";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const identity = {
  app: "examples",
  agent: "openai-tool-tracing-example",
  subject: "user-1",
};

const punk = new Punk(identity);
const client = new OpenAI(createPunkOpenAIConfig(identity));

let crmReads = 0;
const lookupAccount = punk.traceTool({
  name: "crm_lookup",
  sideEffectLevel: 1,
  ttlSeconds: 300,
  execute: async (args: { accountId: string }) => {
    crmReads++;
    return {
      accountId: args.accountId,
      plan: "pro",
      renewalDays: 5,
      openInvoices: 2,
    };
  },
});

const { data, response } = await client.chat.completions
  .create({
    model: process.env.PUNK_MODEL ?? "gpt-4o-mini",
    temperature: 0,
    messages: [
      {
        role: "system",
        content: "Use crm_lookup when account context is needed. Return a concise support triage note.",
      },
      {
        role: "user",
        content: "Account acct_42 says they were charged twice before renewal. What should support do?",
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "crm_lookup",
          description: "Look up customer account context before triage.",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              accountId: { type: "string" },
            },
            required: ["accountId"],
          },
          sideEffectLevel: 1,
          ttlSeconds: 300,
        },
      },
    ],
    tool_choice: { type: "function", function: { name: "crm_lookup" } },
  })
  .withResponse();

const runId = response.headers.get("x-punk-run-id");
const route = response.headers.get("x-punk-route");
if (!runId) throw new Error("Punk response did not include x-punk-run-id.");

const toolCall = data.choices[0]?.message?.tool_calls?.[0];
const args = parseToolArgs(toolCall?.function?.arguments);
const account = await lookupAccount({ accountId: args.accountId ?? "acct_42" }, { runId });

await punk.feedback(runId, 1);
const detail = await punk.runDetail(runId);

console.log("gateway route:", route);
console.log("run:", runId);
console.log("tool call:", toolCall?.function?.name ?? "crm_lookup");
console.log("tool result:", account, "(executed", crmReads, "time(s))");
console.log("trace events:", detail.events.length);
console.log("run URL:", `${punk.baseUrl}/#/runs/${runId}`);

function parseToolArgs(raw: unknown): { accountId?: string } {
  if (typeof raw !== "string" || raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && typeof parsed.accountId === "string") {
      return { accountId: parsed.accountId };
    }
  } catch {
    return {};
  }
  return {};
}
