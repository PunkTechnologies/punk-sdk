/**
 * Punk + the official Anthropic SDK — the one-line integration.
 *
 * Install:   npm i @anthropic-ai/sdk     (or: bun add @anthropic-ai/sdk)
 * Run:       export PUNK_BASE_URL=https://api.punktechnologies.com
 *            export PUNK_API_KEY=...
 *            bun examples/anthropic-sdk.ts
 *
 * Punk's gateway speaks the Anthropic Messages API at /v1/messages, so the
 * ONLY code change to an existing app is the client constructor:
 *
 *   // BEFORE — straight to the provider:
 *   const client = new Anthropic();
 *
 *   // AFTER — through Punk (observe, cache, govern, learn):
 *   const client = new Anthropic({
 *     baseURL: "https://api.punktechnologies.com",
 *     defaultHeaders: { "X-Punk-App": "my-app" },
 *   });
 *
 * Every messages.create call you already have now flows through Punk
 * unchanged — same request shape, same response shape, streaming included.
 * Set ANTHROPIC_API_KEY in the *gateway's* environment for live pass-through
 * of claude-* models, or run without it to use the deterministic offline
 * mock provider (it serves claude-* models too).
 */

import Anthropic from "@anthropic-ai/sdk";

const punkRoot = (process.env.PUNK_BASE_URL ?? "http://localhost:4100").replace(/\/$/, "");

const client = new Anthropic({
  // The one-line change: the SDK appends /v1/messages itself.
  baseURL: punkRoot,

  // Only required when the gateway sets PUNK_API_KEY; otherwise any string
  // satisfies the SDK's constructor. (Punk reads Authorization: Bearer —
  // the SDK's x-api-key header is ignored by the gateway.)
  authToken: process.env.PUNK_API_KEY ?? "punk-local",

  // Identity headers (all optional). App groups runs into patterns; subject
  // is a pseudonymous end-user id used as a cache-key safety dimension —
  // one user's cached answer never serves another.
  defaultHeaders: {
    "X-Punk-App": "examples",
    "X-Punk-Agent": "anthropic-sdk-example",
    "X-Punk-Subject": "user-1",
  },
});

// Send the same request twice: the first routes "live", the second hits the
// exact cache. Punk reports its decision in x-punk-* response headers.
for (const attempt of [1, 2]) {
  // .withResponse() exposes the raw Response so we can read Punk's headers.
  const { data, response } = await client.messages
    .create({
      model: "claude-sonnet-4-6",
      max_tokens: 256,
      system: "You are a terse assistant.",
      messages: [{ role: "user", content: "In one sentence: what is a deterministic artifact?" }],
    })
    .withResponse();

  const text = data.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  console.log(`\nattempt ${attempt}`);
  console.log(`  route   ${response.headers.get("x-punk-route")}`);
  console.log(`  run     ${response.headers.get("x-punk-run-id")}`);
  console.log(`  usage   in=${data.usage.input_tokens} out=${data.usage.output_tokens}`);
  console.log(`  text    ${text}`);
}

// Streaming works too — Punk emits the full Anthropic event sequence
// (message_start → content_block_delta… → message_stop) even for cached
// and artifact-served responses.
const stream = client.messages.stream({
  model: "claude-sonnet-4-6",
  max_tokens: 256,
  messages: [{ role: "user", content: "Stream me a haiku about caching." }],
});
process.stdout.write("\nstreaming  ");
for await (const event of stream) {
  if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
    process.stdout.write(event.delta.text);
  }
}
process.stdout.write("\n");
