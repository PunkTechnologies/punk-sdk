/**
 * Punk + the official OpenAI SDK — the one-line integration.
 *
 * Install:   npm i openai        (or: bun add openai)
 * Run:       export PUNK_API_KEY=pk_...  # from https://app.punktechnologies.com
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
 *     baseURL: "https://app.punktechnologies.com/v1",
 *     apiKey: process.env.PUNK_API_KEY,
 *     defaultHeaders: { "X-Punk-App": "my-app" },
 *   });
 *
 * Every chat.completions call you already have now flows through Punk
 * unchanged — same request shape, same response shape, streaming included.
 * Provider keys live in Punk's hosted dashboard/BYOK vault, not in this app.
 */

import OpenAI from "openai";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const client = new OpenAI({
  // The one-line change.
  baseURL: process.env.PUNK_BASE_URL ?? "https://app.punktechnologies.com/v1",

  // Hosted Punk requires a tenant API key.
  apiKey: process.env.PUNK_API_KEY,

  // Identity headers (all optional). App groups runs into patterns; subject
  // is a pseudonymous end-user id used as a cache-key safety dimension —
  // one user's cached answer never serves another.
  defaultHeaders: {
    "X-Punk-App": "examples",
    "X-Punk-Agent": "openai-sdk-example",
    "X-Punk-Subject": "user-1",
  },
});

// Send the same request twice: the first routes through the hosted gateway,
// the second can hit the exact cache when tenant policy allows it.
for (const attempt of [1, 2]) {
  // .withResponse() exposes the raw Response so we can read Punk's headers.
  const { data, response } = await client.chat.completions
    .create({
      model: "gpt-4o-mini",
      temperature: 0,
      messages: [
        { role: "system", content: "Classify the ticket: billing, bug, or how-to. Answer with one word." },
        { role: "user", content: "I was charged twice this month." },
      ],
    })
    .withResponse();

  console.log(`attempt ${attempt}`);
  console.log("  answer:", data.choices[0]?.message?.content);
  console.log("  route: ", response.headers.get("x-punk-route")); // live/gated -> exact_cache
  console.log("  run:   ", response.headers.get("x-punk-run-id"));
}

// Inspect why Punk chose each route in the hosted dashboard:
// https://app.punktechnologies.com
