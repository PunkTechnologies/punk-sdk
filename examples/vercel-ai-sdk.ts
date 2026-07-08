/**
 * Punk + the Vercel AI SDK.
 *
 * Install:   npm i ai @ai-sdk/openai-compatible @punktechnologies/sdk
 *            (or: bun add ai @ai-sdk/openai-compatible @punktechnologies/sdk)
 * Run:       export PUNK_API_KEY=pk_...   # from https://app.punktechnologies.com
 *            bun examples/vercel-ai-sdk.ts
 *
 * The AI SDK's OpenAI-compatible provider accepts a custom baseURL and
 * headers. The Punk SDK returns that config, so the rest of your generateText /
 * streamText / tool code is untouched. Streaming works: the gateway proxies
 * OpenAI-style SSE chunks through unchanged.
 */

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";
import { Punk } from "@punktechnologies/sdk";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const client = new Punk({
  app: "examples",
  agent: "vercel-ai-sdk-example",
  subject: "user-1",
});

const punk = createOpenAICompatible(client.vercelOpenAICompatibleConfig());

// Identical requests demonstrate the observe -> optimize loop:
// first call routes through hosted Punk, and the repeat can use exact cache.
for (const attempt of [1, 2]) {
  const result = await generateText({
    model: punk("gpt-4o-mini"),
    temperature: 0,
    system: "Classify the ticket: billing, bug, or how-to. Answer with one word.",
    prompt: "The export button crashes the app.",
  });

  // Punk's routing decision rides on the HTTP response headers.
  const headers = result.response.headers ?? {};
  console.log(`attempt ${attempt}`);
  console.log("  answer:", result.text);
  console.log("  route: ", headers["x-punk-route"]); // live/gated -> exact_cache
  console.log("  run:   ", headers["x-punk-run-id"]);
}

// streamText({ model: punk("gpt-4o-mini"), ... }) works the same way — Punk
// streams live provider chunks through, and replays cached/artifact
// responses as a short SSE stream.
