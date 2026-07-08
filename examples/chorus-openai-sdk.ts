/**
 * Punk Chorus over the OpenAI-style chat completion wire.
 *
 * Install:   npm i openai        (or: bun add openai)
 * Run:       export PUNK_API_KEY=pk_...  # from https://app.punktechnologies.com
 *            bun examples/chorus-openai-sdk.ts
 *
 * This example uses /v1/chat/completions because the official OpenAI SDK speaks
 * that wire. The same `model: "punk/chorus"` route is a Punk gateway concept,
 * not an OpenAI-only product boundary.
 */

import OpenAI from "openai";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

const baseURL = process.env.PUNK_BASE_URL ?? "https://app.punktechnologies.com/v1";
const rootURL = baseURL.replace(/\/v1\/?$/, "");
const apiKey = process.env.PUNK_API_KEY;

const client = new OpenAI({
  baseURL,
  apiKey,
  defaultHeaders: {
    "X-Punk-App": "chorus-example",
    "X-Punk-Agent": "openai-sdk",
    "X-Punk-Subject": "user-1",
  },
});

const { data, response } = await client.chat.completions
  .create({
    model: "punk/chorus",
    temperature: 0,
    messages: [
      {
        role: "system",
        content: "Answer with a concise operational recommendation.",
      },
      {
        role: "user",
        content: "Should we serve this request live, cached, or through a verified composition path?",
      },
    ],
    budget_limit_usd: 0.25,
    latency_mode: "balanced",
    quality_mode: "maximum_quality",
    policy_profile: "regulated-support",
    receipt_mode: "full",
    circuit_mode: "learn",
    shadow_mode: true,
    chorus: {
      requestId: "example-chorus-1",
      workflowId: "support-decision",
      labels: ["example", "receipt-required"],
    },
  } as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming)
  .withResponse();

const runId = response.headers.get("x-punk-run-id");
const route = response.headers.get("x-punk-route");

console.log("answer:", data.choices[0]?.message?.content);
console.log("route: ", route);
console.log("run:   ", runId);

if (runId) {
  const headers: Record<string, string> = {};
  if (process.env.PUNK_API_KEY) headers.Authorization = `Bearer ${process.env.PUNK_API_KEY}`;

  let receipt = await fetch(`${rootURL}/api/v1/receipts/${encodeURIComponent(runId)}`, { headers });
  if (receipt.status === 404) {
    receipt = await fetch(`${rootURL}/api/v1/runs/${encodeURIComponent(runId)}/evidence-packet`, { headers });
  }

  if (receipt.ok) {
    const body = await receipt.json();
    console.log("receipt:", JSON.stringify(body.chorus ?? body.metadata?.chorus ?? body.summary ?? body, null, 2));
  } else {
    console.log(`receipt lookup failed: ${receipt.status} ${receipt.statusText}`);
  }
}
