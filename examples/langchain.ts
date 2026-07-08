/**
 * Punk + LangChain.js.
 *
 * Install:   npm i @langchain/openai @langchain/core @punktechnologies/sdk
 *            (or: bun add @langchain/openai @langchain/core @punktechnologies/sdk)
 * Run:       export PUNK_API_KEY=pk_...   # from https://app.punktechnologies.com
 *            bun examples/langchain.ts
 *
 * ChatOpenAI passes a `configuration` object straight to the underlying
 * OpenAI client, so pointing a LangChain app at Punk is the same one-line
 * move: pass the config object returned by the Punk SDK. Chains, agents,
 * and LCEL pipelines on top need no changes.
 */

import { ChatOpenAI } from "@langchain/openai";
import { Punk } from "@punktechnologies/sdk";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const punk = new Punk({
  app: "examples",
  agent: "langchain-example",
  subject: "user-1",
});

const model = new ChatOpenAI({
  model: "gpt-4o-mini",
  temperature: 0,
  ...punk.langChainConfig(),
});

// Identical requests demonstrate the observe -> optimize loop: the first
// invocation routes through hosted Punk, and the repeat can use exact cache.
for (const attempt of [1, 2]) {
  const reply = await model.invoke([
    ["system", "Classify the ticket: billing, bug, or how-to. Answer with one word."],
    ["human", "How do I add a teammate to my workspace?"],
  ]);

  console.log(`attempt ${attempt}`);
  console.log("  answer:", reply.content);
}

// LangChain doesn't surface raw response headers, so read Punk's routing
// story from the hosted API or dashboard instead:
const runs = await fetch(`${punk.baseUrl}/api/v1/runs`, {
  headers: { Authorization: `Bearer ${process.env.PUNK_API_KEY}` },
}).then((r) => r.json());
const latest = runs.runs?.[0];
console.log("latest run route:", latest?.route, "→", latest?.routeExplanation?.reason);
