/**
 * The native @punktechnologies/sdk, end to end:
 * gateway chat → traced tool (with caching) → feedback → SOM web fetch → savings.
 *
 * Install:   npm i @punktechnologies/sdk     (or: bun add @punktechnologies/sdk)
 *            (inside the punk monorepo it resolves from the workspace)
 * Run:       export PUNK_API_KEY=pk_...      # from https://app.punktechnologies.com
 *            bun examples/punk-sdk.ts
 *
 * Use the SDK when you want more than the base-URL swap gives you: tool
 * tracing with declared side-effect levels, tool-result caching, feedback,
 * semantic web fetch, and the learning/artifact APIs. Constructor options
 * override PUNK_BASE_URL, PUNK_API_KEY, PUNK_APP, PUNK_AGENT, and PUNK_SUBJECT.
 */

import { Punk } from "@punktechnologies/sdk";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const punk = new Punk({
  app: "examples",
  agent: "punk-sdk-example",
  subject: "user-1", // pseudonymous end user; scopes caches safely
});

// --- 1. Chat through the gateway --------------------------------------------
// Same OpenAI-compatible wire, plus Punk's runId, route, and normalized usage.

const r1 = await punk.openai.chat({
  model: "gpt-4o-mini",
  temperature: 0,
  messages: [
    { role: "system", content: "Classify the ticket: billing, bug, or how-to. Answer with one word." },
    { role: "user", content: "I was charged twice this month." },
  ],
});
console.log("chat:", r1.content, `(route=${r1.route}, run=${r1.runId})`);
console.log("usage:", r1.usage);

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

// withRun makes the chat run active for wrapped tools. Explicit
// lookupAccount(args, { runId }) still works when a framework requires it.
const [a, b] = await punk.withRun(r1, async () => {
  const first = await lookupAccount({ accountId: "acct_1" });
  const second = await lookupAccount({ accountId: "acct_1" });
  return [first, second];
});
console.log(`tool: plan=${a.plan} then plan=${b.plan} — executed ${executions} time(s) for 2 calls`);

const explanation = await punk.explain(r1.runId);
console.log("route explanation:", explanation?.reason ?? "(none yet)");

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
const runSavings = await punk.savingsForRun(r1.runId);
console.log("savings:", {
  runs: s.totalRuns,
  optimized: s.optimizedRuns,
  thisRunSavedUsd: runSavings.savedUsd.toFixed(4),
  savedUsd: s.totalSavedUsd.toFixed(4),
  cacheHitRate: `${(s.cacheHitRate * 100).toFixed(0)}%`,
  somTokensSaved: s.somTokensSaved,
});

// Next: punk.patterns() / punk.artifacts() to watch the learner work, and
// punk.promoteArtifact(id) once replay + shadow evidence is in.
// Dashboard: https://app.punktechnologies.com
