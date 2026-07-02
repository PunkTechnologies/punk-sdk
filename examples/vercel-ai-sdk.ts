/**
 * Punk + the Vercel AI SDK.
 *
 * Install:   npm i ai @ai-sdk/openai     (or: bun add ai @ai-sdk/openai)
 * Run:       export PUNK_BASE_URL=https://api.punktechnologies.com
 *            export PUNK_API_KEY=...
 *            bun examples/vercel-ai-sdk.ts
 *
 * The AI SDK's OpenAI provider accepts a custom baseURL and headers, so the
 * integration is the provider constructor — the rest of your generateText /
 * streamText / tool code is untouched. Streaming works: the gateway proxies
 * OpenAI-style SSE chunks through unchanged.
 */

import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";

const punkRoot = (process.env.PUNK_BASE_URL ?? "http://localhost:4100").replace(/\/$/, "");

const punk = createOpenAI({
  // Point the provider at the Punk gateway instead of api.openai.com.
  // Hosted reference: https://punktechnologies.com
  baseURL: `${punkRoot}/v1`,

  // Only required when the gateway sets PUNK_API_KEY.
  apiKey: process.env.PUNK_API_KEY ?? "punk-local",

  // Punk identity headers: app groups runs into patterns; subject scopes
  // caches per end user so answers never leak between users.
  headers: {
    "X-Punk-App": "examples",
    "X-Punk-Agent": "vercel-ai-sdk-example",
    "X-Punk-Subject": "user-1",
  },
});

// Identical requests demonstrate the observe → optimize loop:
// first call routes "live", the repeat is served from the exact cache.
for (const attempt of [1, 2]) {
  const result = await generateText({
    model: punk("gpt-4o"),
    temperature: 0,
    system: "Classify the ticket: billing, bug, or how-to. Answer with one word.",
    prompt: "The export button crashes the app.",
  });

  // Punk's routing decision rides on the HTTP response headers.
  const headers = result.response.headers ?? {};
  console.log(`attempt ${attempt}`);
  console.log("  answer:", result.text);
  console.log("  route: ", headers["x-punk-route"]); // live → exact_cache
  console.log("  run:   ", headers["x-punk-run-id"]);
}

// streamText({ model: punk("gpt-4o"), ... }) works the same way — Punk
// streams live provider chunks through, and replays cached/artifact
// responses as a short SSE stream.
