/**
 * Minimal hosted Punk activation smoke test.
 *
 * Install:   npm i @punktechnologies/sdk     (or: bun add @punktechnologies/sdk)
 * Run:       export PUNK_API_KEY=pk_...      # from https://app.punktechnologies.com
 *            bun examples/hosted-smoke-test.ts
 *
 * Use this when you want the smallest possible confirmation that your app can
 * reach Punk's hosted gateway, produce run ids, and show route evidence in the
 * dashboard. Provider credentials stay in Punk's hosted dashboard/BYOK vault.
 */

import { Punk } from "@punktechnologies/sdk";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const punk = new Punk({
  app: "examples",
  agent: "hosted-smoke-test",
  subject: "user-1",
});

const model = process.env.PUNK_MODEL ?? "gpt-4o-mini";
const messages = [
  {
    role: "system" as const,
    content: "Classify the ticket as billing, bug, or how-to. Answer with one word.",
  },
  {
    role: "user" as const,
    content: "I was charged twice this month and need help before renewal.",
  },
];

for (const attempt of [1, 2]) {
  const result = await punk.chat({
    model,
    temperature: 0,
    messages,
  });

  console.log(`attempt ${attempt}`);
  console.log("  answer:", result.content);
  console.log("  route: ", result.route);
  console.log("  run:   ", result.runId);
  if (result.usage) console.log("  usage: ", result.usage);

  try {
    const explanation = await punk.explain(result.runId);
    console.log("  why:   ", explanation.reason ?? explanation.route ?? "available in dashboard");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log("  why:    unavailable yet (" + message + ")");
  }
}

console.log("\nOpen https://app.punktechnologies.com and search for agent=hosted-smoke-test.");
