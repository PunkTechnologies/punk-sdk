/**
 * Punk + the official Anthropic SDK — the one-line integration.
 *
 * Install:   npm i @anthropic-ai/sdk @punktechnologies/sdk
 *            (or: bun add @anthropic-ai/sdk @punktechnologies/sdk)
 * Run:       export PUNK_API_KEY=pk_...  # from https://app.punktechnologies.com
 *            bun examples/anthropic-sdk.ts
 *
 * Punk's gateway speaks the Anthropic Messages API at /v1/messages, so the
 * model-call code stays the same. Use the Punk SDK to build the client config:
 *
 *   // BEFORE — straight to the provider:
 *   const client = new Anthropic();
 *
 *   // AFTER — through Punk (observe, cache, govern, learn):
 *   const punk = new Punk({ app: "my-app" });
 *   const client = new Anthropic(punk.anthropicConfig());
 *
 * Every messages.create call you already have now flows through Punk
 * unchanged — same request shape, same response shape, streaming included.
 * Provider keys live in Punk's hosted dashboard/BYOK vault, not in this app.
 */

import Anthropic from "@anthropic-ai/sdk";
import { Punk } from "@punktechnologies/sdk";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const punk = new Punk({
  app: "examples",
  agent: "anthropic-sdk-example",
  subject: "user-1",
});

const client = new Anthropic(punk.anthropicConfig());

// Send the same request twice: the first routes through the hosted gateway,
// the second can hit exact cache when tenant policy allows it.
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
