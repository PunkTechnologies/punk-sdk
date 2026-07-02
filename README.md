# Punk SDK

Public TypeScript SDK and integration examples for Punk, the adaptive runtime for production AI agents.

Punk sits between your agent and model/tool providers. It gives existing agent apps trace IDs, route explanations, caching, governance, feedback, evidence packets, and optimization telemetry without requiring a rewrite.

This repository contains the public client boundary only: SDK source, types, examples, and developer docs. The hosted Punk runtime, optimizer, learning system, replay/shadow infrastructure, governance implementation, dashboard, and deployment code are not part of this repo.

## Install

```bash
npm install @punktechnologies/sdk
# or
bun add @punktechnologies/sdk
```

Set your gateway URL and API key:

```bash
export PUNK_BASE_URL=https://api.punktechnologies.com
export PUNK_API_KEY=pk_...
```

For local development against a private gateway:

```bash
export PUNK_BASE_URL=http://localhost:4100
```

## One-Line Gateway Integration

You do not need this SDK for the first integration. Existing OpenAI-compatible clients can route through Punk by changing `baseURL`:

```ts
import OpenAI from "openai";

const root = process.env.PUNK_BASE_URL ?? "https://api.punktechnologies.com";

const client = new OpenAI({
  baseURL: `${root.replace(/\/$/, "")}/v1`,
  apiKey: process.env.PUNK_API_KEY,
  defaultHeaders: {
    "X-Punk-App": "support-app",
    "X-Punk-Agent": "triage-agent",
    "X-Punk-Subject": "user-123"
  }
});

const { data, response } = await client.chat.completions
  .create({
    model: "gpt-4o",
    messages: [{ role: "user", content: "Classify this ticket: refund request" }]
  })
  .withResponse();

console.log(response.headers.get("x-punk-run-id"));
console.log(response.headers.get("x-punk-route"));
console.log(data.choices[0]?.message?.content);
```

The same pattern works with Anthropic SDK, Vercel AI SDK, LangChain, raw HTTP, and other OpenAI-compatible clients. See [`examples/`](examples/).

## Native SDK

Use `@punktechnologies/sdk` when you want client helpers for tracing tools, feedback, SOM web fetches, route/evidence reads, learning state, and MCP registry operations.

```ts
import { Punk } from "@punktechnologies/sdk";

const punk = new Punk({
  baseUrl: process.env.PUNK_BASE_URL,
  apiKey: process.env.PUNK_API_KEY,
  app: "support-app",
  agent: "triage-agent",
  subject: "user-123"
});

const result = await punk.chat({
  model: "gpt-4o",
  messages: [{ role: "user", content: "Classify this ticket: refund request" }]
});

console.log(result.content);
console.log(result.route);
console.log(result.runId);
```

### Trace Tools

Declare side-effect levels so Punk can cache safe reads and account for writes:

```ts
const lookupAccount = punk.traceTool({
  name: "crm.lookupAccount",
  sideEffectLevel: 1,
  ttlSeconds: 300,
  execute: async (args: { accountId: string }) => crm.get(args.accountId)
});

const account = await lookupAccount({ accountId: "acct_123" }, { runId: result.runId });
```

Side-effect levels:

| Level | Meaning | Example |
| --- | --- | --- |
| 0 | Pure computation | parse, format, score |
| 1 | Read-only external | search, CRM read, fetch |
| 2 | Reversible/idempotent write | idempotent upsert |
| 3 | User-visible write | email, Slack, ticket create |
| 4 | High-impact write | payment, deletion, permissions |

Undeclared tools default to level 3. Levels 0-1 with a TTL can participate in tool-result caching. Levels 2-4 emit planned/executed side-effect telemetry around execution.

### Read Evidence

```ts
await punk.feedback(result.runId, 1);

const detail = await punk.runDetail(result.runId);
console.log(detail.run.routeExplanation);

const savings = await punk.savings();
console.log(savings.totalSavedUsd);
```

### Punk Chorus

Punk Chorus is selected with `model: "punk/chorus"` on the same gateway wire:

```ts
import { Punk, punkChorusChat } from "@punktechnologies/sdk";

const answer = await punk.chat(punkChorusChat({
  messages: [{ role: "user", content: "Answer with evidence and a receipt." }],
  budget_limit_usd: 0.25,
  latency_mode: "balanced",
  quality_mode: "maximum_quality",
  receipt_mode: "full",
  research_mode: "som"
}));

const receipt = await punk.receipt(answer.runId);
```

## Repository Contents

```text
src/        SDK source and public types
test/       SDK behavior tests
examples/   integration examples for common agent stacks
docs/       SDK reference
```

## Development

```bash
bun install
bun run test
bun run build
bun run typecheck
bun run pack:check
```

The package is dependency-free at runtime and supports Node.js 18+ and Bun.

## Security

Security reports go to security@punktechnologies.com. Do not disclose vulnerabilities, secrets, customer data, or governance bypasses in public issues.
