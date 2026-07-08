/**
 * Punk + OpenRouter model slugs through the official OpenAI SDK.
 *
 * Install:   npm i openai @punktechnologies/sdk
 *            (or: bun add openai @punktechnologies/sdk)
 * Run:       PUNK_API_KEY=pk_... bun examples/openrouter-sdk.ts
 *
 * OpenRouter keys belong in Punk's hosted dashboard/BYOK vault, not in this app.
 */

import OpenAI from "openai";
import {
  createPunkOpenRouterConfig,
  openRouterModel,
} from "@punktechnologies/sdk/openrouter";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const client = new OpenAI(createPunkOpenRouterConfig({
  app: "examples",
  agent: "openrouter-sdk-example",
  subject: "user-1",
}));

const model = openRouterModel(process.env.PUNK_OPENROUTER_MODEL ?? "google/gemini-2.5-flash");

for (const attempt of [1, 2]) {
  const { data, response } = await client.chat.completions
    .create({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content: "Classify support tickets as billing, bug, or how-to. Answer with one word.",
        },
        {
          role: "user",
          content: "Customer says renewal charged twice and asks for refund escalation.",
        },
      ],
    })
    .withResponse();

  console.log(`attempt ${attempt}`);
  console.log("  model: ", model);
  console.log("  answer:", data.choices[0]?.message?.content);
  console.log("  route: ", response.headers.get("x-punk-route"));
  console.log("  run:   ", response.headers.get("x-punk-run-id"));
}
