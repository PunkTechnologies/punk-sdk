/**
 * The native @punktechnologies/sdk, end to end:
 * chat → traced tool (with caching) → feedback → SOM web fetch → savings.
 *
 * Install:   npm i @punktechnologies/sdk     (or: bun add @punktechnologies/sdk)
 * Run:       export PUNK_BASE_URL=https://api.punktechnologies.com
 *            export PUNK_API_KEY=...
 *            bun examples/punk-sdk.ts
 *
 * Use the SDK when you want more than the base-URL swap gives you: tool
 * tracing with declared side-effect levels, tool-result caching, feedback,
 * semantic web fetch, and the learning/artifact APIs.
 */

import { Punk } from "@punktechnologies/sdk";

const punk = new Punk({
  baseUrl: process.env.PUNK_BASE_URL ?? "http://localhost:4100",
  apiKey: process.env.PUNK_API_KEY, // only if the gateway requires bearer auth
  app: "examples",
  agent: "punk-sdk-example",
  subject: "user-1", // pseudonymous end user; scopes caches safely
});

// --- 1. Chat through the gateway --------------------------------------------
// Same OpenAI-compatible call, plus Punk's runId and route on the result.

const r1 = await punk.chat({
  model: "gpt-4o",
  temperature: 0,
  messages: [
    { role: "system", content: "Classify the ticket: billing, bug, or how-to. Answer with one word." },
    { role: "user", content: "I was charged twice this month." },
  ],
});
console.log("chat:", r1.content, `(route=${r1.route}, run=${r1.runId})`);

// --- 2. A traced, cached read tool ------------------------------------------
// sideEffectLevel 1 = read-only external. With a TTL, results flow through
// Punk's tool-result cache: the second call returns the cached result
// without executing. Levels >= 2 are never cached, and emit
// side_effect.planned before executing so replay/shadow can suppress them.
// Undeclared tools default to level 3 (conservative).

let executions = 0;
const lookupAccount = punk.traceTool({
  name: "crm.lookupAccount",
  sideEffectLevel: 1,
  ttlSeconds: 300,
  execute: async (args: { accountId: string }) => {
    executions++; // stands in for a real CRM read
    return { accountId: args.accountId, plan: "enterprise", seats: 42 };
  },
});

// Pass the runId from the chat that triggered the tool so the trace lands
// in the right run. Without it, the tool still executes — just untraced.
const a = await lookupAccount({ accountId: "acct_1" }, { runId: r1.runId });
const b = await lookupAccount({ accountId: "acct_1" }, { runId: r1.runId });
console.log(`tool: plan=${a.plan} then plan=${b.plan} — executed ${executions} time(s) for 2 calls`);

// --- 3. Feedback -------------------------------------------------------------
// Ratings and corrections feed the learner: corrections count against
// pattern stability and artifact confidence.

await punk.feedback(r1.runId, 1); // thumbs-up; or (-1, "correct answer...")
console.log("feedback: recorded");

// --- 4. Semantic web fetch (SOM) ----------------------------------------------
// Punk compiles the page to a Semantic Object Model instead of handing your
// model raw HTML — typically a 10–50x token reduction. The second fetch of
// the same URL hits the SOM cache.

const url = process.env.PUNK_EXAMPLE_URL ?? "https://example.com";
const page = await punk.fetchSom(url);
console.log(
  `som: ${page.htmlBytes}B html → ${page.somBytes}B som ` +
    `(~${page.tokensSavedEstimate} tokens saved, source=${page.source})`,
);
// page.context is the compact, prompt-ready rendering;
// page.som.regions carries stable element ids for extraction artifacts.

// --- 5. The savings story -------------------------------------------------------
// Re-run this file: the chat repeat hits the exact cache, the tool hits the
// tool-result cache, the SOM fetch hits the SOM cache — and the rollup grows.

const s = await punk.savings();
console.log("savings:", {
  runs: s.totalRuns,
  optimized: s.optimizedRuns,
  savedUsd: s.totalSavedUsd.toFixed(4),
  cacheHitRate: `${(s.cacheHitRate * 100).toFixed(0)}%`,
  somTokensSaved: s.somTokensSaved,
});

// Next: punk.patterns() / punk.artifacts() to inspect learned routes, and
// punk.promoteArtifact(id) when your gateway policy allows operator promotion.
// Hosted reference: https://punktechnologies.com
