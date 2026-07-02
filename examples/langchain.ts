/**
 * Punk + LangChain.js.
 *
 * Install:   npm i @langchain/openai @langchain/core
 *            (or: bun add @langchain/openai @langchain/core)
 * Run:       export PUNK_BASE_URL=https://api.punktechnologies.com
 *            export PUNK_API_KEY=...
 *            bun examples/langchain.ts
 *
 * ChatOpenAI passes a `configuration` object straight to the underlying
 * OpenAI client, so pointing a LangChain app at Punk is the same one-line
 * move: set baseURL (and the optional X-Punk-* identity headers). Chains,
 * agents, and LCEL pipelines on top need no changes.
 */

import { ChatOpenAI } from "@langchain/openai";

const punkRoot = (process.env.PUNK_BASE_URL ?? "http://localhost:4100").replace(/\/$/, "");

const model = new ChatOpenAI({
  model: "gpt-4o",
  temperature: 0,

  // Only required when the gateway sets PUNK_API_KEY; otherwise any string.
  apiKey: process.env.PUNK_API_KEY ?? "punk-local",

  // Forwarded to the OpenAI client construction — this is the integration.
  configuration: {
    // Hosted reference: https://punktechnologies.com
    baseURL: `${punkRoot}/v1`,
    defaultHeaders: {
      "X-Punk-App": "examples",
      "X-Punk-Agent": "langchain-example",
      "X-Punk-Subject": "user-1",
    },
  },
});

// Identical requests demonstrate the observe → optimize loop: the first
// invocation routes "live" (Punk observes and fingerprints it), the repeat
// is served from the exact cache at ~zero cost.
for (const attempt of [1, 2]) {
  const reply = await model.invoke([
    ["system", "Classify the ticket: billing, bug, or how-to. Answer with one word."],
    ["human", "How do I add a teammate to my workspace?"],
  ]);

  console.log(`attempt ${attempt}`);
  console.log("  answer:", reply.content);
}

// LangChain doesn't surface raw response headers, so read Punk's routing
// story from the API instead:
const headers: Record<string, string> = {};
if (process.env.PUNK_API_KEY) headers.Authorization = `Bearer ${process.env.PUNK_API_KEY}`;
const runs = await fetch(`${punkRoot}/api/v1/runs`, { headers }).then((r) => r.json());
const latest = runs.runs?.[0];
console.log("latest run route:", latest?.route, "→", latest?.routeExplanation?.reason);
