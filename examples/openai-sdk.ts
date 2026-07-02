/**
 * Punk + the official OpenAI SDK — the one-line integration.
 *
 * Install:   npm i openai        (or: bun add openai)
 * Run:       export PUNK_BASE_URL=https://api.punktechnologies.com
 *            export PUNK_API_KEY=...
 *            bun examples/openai-sdk.ts
 *
 * Punk's gateway is OpenAI-compatible, so the ONLY code change to an
 * existing app is the client constructor:
 *
 *   // BEFORE — straight to the provider:
 *   const client = new OpenAI();
 *
 *   // AFTER — through Punk (observe, cache, govern, learn):
 *   const client = new OpenAI({
 *     baseURL: "https://api.punktechnologies.com/v1",
 *     defaultHeaders: { "X-Punk-App": "my-app" },
 *   });
 *
 * Every chat.completions call you already have now flows through Punk
 * unchanged — same request shape, same response shape, streaming included.
 * Set OPENAI_API_KEY in the *gateway's* environment for live pass-through,
 * or run without it to use the deterministic offline mock provider.
 */

import OpenAI from "openai";

const punkRoot = (process.env.PUNK_BASE_URL ?? "http://localhost:4100").replace(/\/$/, "");

const client = new OpenAI({
  // The one-line change. Hosted reference: https://punktechnologies.com
  baseURL: `${punkRoot}/v1`,

  // Only required when the gateway sets PUNK_API_KEY; otherwise any string
  // satisfies the OpenAI client's constructor.
  apiKey: process.env.PUNK_API_KEY ?? "punk-local",

  // Identity headers (all optional). App groups runs into patterns; subject
  // is a pseudonymous end-user id used as a cache-key safety dimension —
  // one user's cached answer never serves another.
  defaultHeaders: {
    "X-Punk-App": "examples",
    "X-Punk-Agent": "openai-sdk-example",
    "X-Punk-Subject": "user-1",
  },
});

// Send the same request twice: the first routes "live", the second hits the
// exact cache. Punk reports its decision in response headers.
for (const attempt of [1, 2]) {
  // .withResponse() exposes the raw Response so we can read Punk's headers.
  const { data, response } = await client.chat.completions
    .create({
      model: "gpt-4o",
      temperature: 0,
      messages: [
        { role: "system", content: "Classify the ticket: billing, bug, or how-to. Answer with one word." },
        { role: "user", content: "I was charged twice this month." },
      ],
    })
    .withResponse();

  console.log(`attempt ${attempt}`);
  console.log("  answer:", data.choices[0]?.message?.content);
  console.log("  route: ", response.headers.get("x-punk-route")); // live → exact_cache
  console.log("  run:   ", response.headers.get("x-punk-run-id"));
}

// Inspect why Punk chose each route:
// curl -H "Authorization: Bearer $PUNK_API_KEY" \
//   "$PUNK_BASE_URL/api/v1/runs/<runId>" | jq .run.routeExplanation
