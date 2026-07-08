# @punktechnologies/sdk API reference

The TypeScript client for the Punk gateway. Zero dependencies; works in Bun and Node 18+ with global `fetch`. For a guided tour, read [Onboarding](ONBOARDING.md).

```ts
import { Punk } from "@punktechnologies/sdk";
```

Common response types (`Run`, `Pattern`, `Artifact`, `SavingsSummary`, `SomSnapshot`, and related results) are exported from the package.

---

## Install

```bash
npm install @punktechnologies/sdk
# or
bun add @punktechnologies/sdk
```

For a runnable starter project:

```bash
npm create @punktechnologies/punk-agent@latest my-agent
cd my-agent
cp .env.example .env
# edit .env and set PUNK_API_KEY from https://punktechnologies.com/signup
npm install
npm run smoke
```

Use the SDK when you need tool tracing, side-effect declarations, feedback, SOM web fetches, evidence reads, or learning/artifact APIs. If you only need model traffic to pass through Punk, a gateway-only base URL change may be enough:

| Existing stack | Guide |
| --- | --- |
| Official OpenAI SDK or OpenAI-compatible client | [OpenAI-Compatible AI Gateway](OPENAI-COMPATIBLE-AI-GATEWAY.md) |
| OpenRouter model slugs | [OpenRouter](OPENROUTER.md) |
| Vercel AI SDK | [Vercel AI SDK](VERCEL-AI-SDK.md) |
| LangChain.js | [LangChain](LANGCHAIN.md) |
| Official Anthropic SDK | [Anthropic SDK](ANTHROPIC-SDK.md) |
| Claude Code | [Claude Code](CLAUDE-CODE.md) |
| Tools and side effects | [Agent Observability & Tool Caching](AGENT-OBSERVABILITY-TOOL-CACHING.md) |

### First-run smoke

This is the SDK equivalent of the gateway curl path. It sends the identity headers, captures the route and run id, then reads the route explanation.

```ts
import { Punk } from "@punktechnologies/sdk";

const punk = new Punk({
  app: "support-app",
  agent: "support-agent",
  subject: "user-123"
});

const result = await punk.chat({
  model: "gpt-4o-mini",
  temperature: 0,
  messages: [
    { role: "user", content: "Classify this ticket: I was charged twice. Return JSON." }
  ]
});

console.log({ route: result.route, runId: result.runId });
console.log(result.content);

const explanation = await punk.explain(result.runId);
console.dir(explanation, { depth: null });
```

Run it with `PUNK_BASE_URL=https://app.punktechnologies.com` and `PUNK_API_KEY=pk_...`. The first request normally routes `live`; repeated stable requests may cache or become optimization candidates after enough evidence. For deployment readiness, call `/api/v1/readiness` with an admin key; for first-run failures, see [OpenAI-Compatible AI Gateway](OPENAI-COMPATIBLE-AI-GATEWAY.md#first-run-troubleshooting).

---

## Constructor

```ts
new Punk(opts?: PunkOptions)
```

| Option | Type | Default | Sent as |
| --- | --- | --- | --- |
| `baseUrl` | `string` | `PUNK_BASE_URL` or `"https://app.punktechnologies.com"` | not sent as a header (trailing slashes stripped) |
| `apiKey` | `string` | `PUNK_API_KEY` | `Authorization: Bearer <apiKey>` on every request |
| `app` | `string` | `PUNK_APP` or `"default-app"` | `X-Punk-App` on gateway calls |
| `agent` | `string` | `PUNK_AGENT` or none | `X-Punk-Agent` on gateway calls |
| `subject` | `string` | `PUNK_SUBJECT` or none | `X-Punk-Subject` on gateway calls; `subject` field on tool-cache calls |

Explicit constructor options win over environment values. Construct one client per (app, agent, subject) identity. Hosted Punk requests require a tenant API key.

### Provider config helpers

These helpers return plain objects for existing provider clients; the SDK does not depend on those packages.

```ts
punk.identityHeaders();
punk.openAIConfig();
punk.anthropicConfig();
punk.vercelOpenAICompatibleConfig();
punk.vercelAIConfig(); // alias
punk.langChainConfig();
```

```ts
new OpenAI(punk.openAIConfig());
new Anthropic(punk.anthropicConfig());

const punkProvider = createOpenAICompatible(
  punk.vercelOpenAICompatibleConfig({ name: "punk" })
);

const model = new ChatOpenAI({
  model: "gpt-4o-mini",
  ...punk.langChainConfig()
});
```

All helpers accept `{ baseUrl, apiKey, app, agent, subject, headers }` overrides. `vercelOpenAICompatibleConfig()` also accepts `name` and `includeUsage`.

### Subpath helpers

These imports expose the same plain config objects while making the target stack explicit. They do not import provider packages.

```ts
import { createPunkOpenAIConfig } from "@punktechnologies/sdk/openai";
import { createPunkAnthropicConfig } from "@punktechnologies/sdk/anthropic";
import { createPunkVercelAIConfig } from "@punktechnologies/sdk/vercel-ai";
import { createPunkLangChainConfig } from "@punktechnologies/sdk/langchain";
import { createPunkOpenRouterConfig, openRouterModel } from "@punktechnologies/sdk/openrouter";
```

```ts
new OpenAI(createPunkOpenAIConfig({ app: "support" }));
new Anthropic(createPunkAnthropicConfig({ app: "support" }));

const punkProvider = createOpenAICompatible(
  createPunkVercelAIConfig({ app: "support", name: "punk" })
);

const model = new ChatOpenAI({
  model: "gpt-4o-mini",
  ...createPunkLangChainConfig({ app: "support" })
});

const openrouter = new OpenAI(createPunkOpenRouterConfig({ app: "support" }));
await openrouter.chat.completions.create({
  model: openRouterModel("google/gemini-2.5-flash"),
  messages: [{ role: "user", content: "hello" }],
});
```

OpenRouter routing is performed by the Punk gateway. The SDK helper normalizes model ids and returns OpenAI-compatible config for Punk.

---

## Gateway Calls

### `chat(params: ChatParams): Promise<ChatResult>`

`POST /v1/chat/completions` (OpenAI-compatible) with the `X-Punk-*` identity headers. Forces `stream: false`.

```ts
interface ChatParams {
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  response_format?: unknown;
  // Chorus requests may also include budget, latency, quality, research,
  // receipt, policy, evaluation, and live-answer controls.
}

interface ChatResult {
  content: string; // choices[0].message.content, "" if absent
  runId: string;   // x-punk-run-id response header, "" if absent
  route: string;   // x-punk-route response header, "unknown" if absent
  usage?: PunkUsage;
  model?: string;
  provider?: string;
  toolCalls: ChatToolCall[];
  raw: any;        // full OpenAI-shaped response body
}
```

Errors: throws on any non-2xx (including policy blocks, which return the verdict in the body).

Aliases: `punk.openai.chat(params)` and `punk.gateway.chat(params)`.

### `streamChat(params: ChatParams): AsyncIterable<ChatStreamChunk>`

`POST /v1/chat/completions` with `stream: true`. Yields parsed SSE chunks:

```ts
for await (const chunk of punk.streamChat({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "Stream a reply." }]
})) {
  if (chunk.type === "delta") process.stdout.write(chunk.content);
}
```

Aliases: `punk.chatStream(params)`, `punk.openai.streamChat(params)`, and `punk.gateway.streamChat(params)`.

### `anthropic.messages(params: AnthropicMessageParams): Promise<AnthropicMessageResult>`

`POST /v1/messages` (Anthropic-compatible) with `stream: false` and `anthropic-version: 2023-06-01`.

```ts
const r = await punk.anthropic.messages({
  model: "claude-sonnet-4-6",
  max_tokens: 256,
  messages: [{ role: "user", content: "What is a deterministic artifact?" }]
});

r.content;       // text blocks joined
r.contentBlocks; // original Anthropic content blocks
r.runId;
r.route;
r.usage;
```

### `streamMessages(params: AnthropicMessageParams): AsyncIterable<AnthropicMessageStreamChunk>`

`POST /v1/messages` with `stream: true`. Yields text deltas and a final `done` chunk.

```ts
for await (const chunk of punk.streamMessages({
  model: "claude-sonnet-4-6",
  max_tokens: 256,
  messages: [{ role: "user", content: "Stream a haiku about caching." }]
})) {
  if (chunk.type === "delta") process.stdout.write(chunk.content);
}
```

Aliases: `punk.messagesStream(params)` and `punk.anthropic.streamMessages(params)`.

### Chorus helper

Use `PUNK_CHORUS_MODEL` or `punkChorusChat()` when calling Chorus through the OpenAI-style chat wire:

```ts
import { PUNK_CHORUS_MODEL, punkChorusChat } from "@punktechnologies/sdk";

const r = await punk.chat(punkChorusChat({
  messages: [{ role: "user", content: "Build a source-backed answer with a receipt." }],
  budget_limit_usd: 0.25,
  latency_mode: "balanced",
  quality_mode: "maximum_quality",
  receipt_mode: "full",
  research_mode: "som",
  chorus: { requestId: "req_123" }
}));
```

`punkChorusChat()` is a small convenience wrapper that sets `model: "punk/chorus"` while preserving the rest of the chat request. See [Chorus](CHORUS.md) for the control fields.

---

## Tool tracing

### `traceTool<TArgs, TResult>(def: ToolDefinition<TArgs, TResult>): TracedTool<TArgs, TResult>`

Wraps a tool function so invocations are traced into a run and read-only results participate in the tool-result cache.

```ts
interface ToolDefinition<TArgs, TResult> {
  name: string;
  sideEffectLevel?: SideEffectLevel; // 0–4; default 3 (conservative)
  ttlSeconds?: number;               // level <= 1 + ttl > 0 => cacheable
  execute: (args: TArgs) => Promise<TResult> | TResult;
}

type TracedTool<TArgs, TResult> =
  (args: TArgs, ctx?: { runId?: string }) => Promise<TResult>;
```

Use `withRun` to avoid passing `ctx.runId` through every tool call:

```ts
const r = await punk.openai.chat({ model: "gpt-4o-mini", messages });

await punk.withRun(r, async () => {
  await lookupAccount({ accountId: "acct_42" });
});
```

Behavior of the returned function, in order:

1. **Cache check** (only if `sideEffectLevel <= 1` and `ttlSeconds > 0`): `POST /api/v1/tool-cache/check` with `{ toolName, subject, args }`. On a hit, returns the cached result without executing; if a `runId` was given, traces `tool.completed` with `cached: true`. Network failure degrades to a miss.
2. **Trace `tool.called`** with `{ name, args, sideEffectLevel }`, only when `ctx.runId` or active `withRun(...)` context is available.
3. **Trace `side_effect.planned`** with `{ toolName, level, payload }`, only for `sideEffectLevel >= 2`, before execution, so policy and evidence review can account for it.
4. **Execute** `def.execute(args)`.
5. **Trace `tool.completed`** with `{ name, result }`.
6. **Cache store** (cacheable tools only): `POST /api/v1/tool-cache/store` with the result and TTL.

Guarantees: without `ctx.runId` or active run context, the tool executes untraced; trace and cache failures are swallowed (telemetry never breaks the tool call); errors thrown by `execute` propagate to the caller unchanged. Explicit `{ runId }` has priority over `withRun`.

### `withRun(run, fn)` / `currentRunId()`

`withRun` accepts a run id string or any object with `runId` and makes it the active trace context for `traceTool` calls inside `fn`.

```ts
await punk.withRun(chatResult, async () => {
  console.log(punk.currentRunId());
  await tracedTool(args);
});
```

### `trace(runId: string, type: TraceEventType | string, payload: Record<string, unknown>): Promise<void>`

`POST /api/v1/trace` with `{ runId, type, payload }`. Appends a trace event to a run's ledger. Throws on non-2xx (unlike the internal tracing in `traceTool`, which is best-effort).

---

## Feedback

### `feedback(runId: string, rating: 1 | -1, correction?: string): Promise<void>`

`POST /api/v1/runs/:id/feedback` with `{ type: "rating", rating, correction }`. Corrections are the strongest learning signal. They count against pattern stability and artifact confidence. Throws on non-2xx.

---

## Memory quarantine

### `punk.memory.recordInfluence(runId, { source, trustLane, contentHash? })`

`POST /api/v1/runs/:runId/memory`. Declare what memory/context influenced a run, tagged with its trust lane (`untrusted` | `observed` | `verified` | `human_approved`). Recording is always allowed: it's cheap telemetry, useful even when enforcement is off.

When the tenant enables `memory_quarantine`, a *low-trust* influence (untrusted/observed) on a run gates that run's high-impact (side-effect level ≥ threshold) tool actions to `approval_required`, so untrusted web content can't trigger a payment. A `verified`/`human_approved` influence on the same run covers it. See [Governance § Memory Quarantine](GOVERNANCE.md#memory-quarantine).

```ts
await punk.memory.recordInfluence(runId, { source: "web:example.com", trustLane: "untrusted" });
```

---

## Web Fetch

### `fetchSom(url: string, opts?: { bypassCache?: boolean }): Promise<WebFetchResult>`

`POST /api/v1/web/fetch`. Fetches a page and returns compact structured page context instead of raw HTML.

```ts
interface WebFetchResult {
  som: SomSnapshot;            // structured page snapshot, with meta byte counts
  source: string;              // adapter name or "cache"
  cached: boolean;             // served from the web snapshot cache
  htmlBytes: number;
  somBytes: number;
  tokensSavedEstimate: number; // raw-HTML tokens you didn't spend
  diff?: SomDiff;              // semantic diff vs. previous snapshot (on refetch)
  context: string;             // compact prompt-ready text rendering
}
```

`bypassCache: true` forces a refetch; when a prior snapshot exists, `diff` reports semantically weighted changes (`pricing changed` is high-significance; footer noise is low) and an aggregate `driftScore` in [0,1]. Throws on non-2xx.

### Web sessions & actions: `punk.web.*`

The perception-to-action loop: open a stateful session, act on structured page element ids, observe the result. Actions are protocol-level (follow links, fill/submit forms) and governed server-side.

```ts
punk.web.openSession(url): Promise<WebSessionOpenResult>   // POST /api/v1/web/sessions
punk.web.act(sessionId, intent): Promise<WebActResult>     // POST /api/v1/web/sessions/:id/act
punk.web.closeSession(sessionId): Promise<{ ok: boolean }> // DELETE /api/v1/web/sessions/:id
punk.web.listSessions()                                    // GET /api/v1/web/sessions

interface WebActionIntent {
  action: "click" | "type" | "select" | "submit";
  target: string;   // element id e_... (or region id r_form... for submit)
  value?: string;   // for type/select
}

interface WebActResult {
  result: WebActionResult; // { ok, action, target, resolved?, navigated?, url, error?, posted? }
  som: SomSnapshot;        // fresh structured snapshot after the action
  diff?: SomDiff;          // semantic diff vs. the pre-action snapshot
  context: string;         // prompt-ready rendering of the fresh snapshot
}
```

Governance levels: `type`/`select` and form-local `click` actions (checkbox, radio, reset) are level 0 (session-local form state), navigation `click` is level 1 (`read:web`), and `submit` plus submit-button `click` are **level 3, a `write:web`,** gated by the same policy engine as chat tools. Successful form submissions include `posted`, the serialized field set that was sent (`name -> value`), so operators can inspect the write payload. Policy `deny`/`approval_required` on a web write returns 403 with the verdict; observe-mode keys can never perform web writes ("observe-mode keys cannot perform web writes", 403) though their reads run normally. Every action is audited and every navigation destination (session open, link hrefs, form actions) is SSRF-guarded. Idle sessions auto-close after 5 minutes; sessions are tenant-private (another tenant's key sees 404).

---

## Read APIs

### `savings(): Promise<SavingsSummary>`

`GET /api/v1/savings`. Tenant rollup: `totalRuns`, `liveRuns`, `optimizedRuns`, `blockedRuns`, `totalCostUsd`, `totalSavedUsd`, `ghostSavedUsd` (observe-mode "would have saved" accounting), `totalSavedMs`, `cacheHitRate`, `artifactHitRate`, and web-context token savings.

### `patterns(): Promise<Pattern[]>`

`GET /api/v1/patterns`, unwraps `{ patterns }` (`[]` if absent). Each `Pattern` carries its lifecycle `state` (`observed` → `candidate` → … → `promoted`, or `negative`/`retired`), fingerprints, `runCount`, cost/latency averages, `stabilityScore`, and `optimizableScore`.

### `artifacts(): Promise<Artifact[]>`

`GET /api/v1/artifacts`, unwraps `{ artifacts }` (`[]` if absent). Each `Artifact` carries state, type, confidence, and evidence counters for an optimized route.

### `artifactDetail(id: string): Promise<ArtifactDetail>`

`GET /api/v1/artifacts/:id`.

```ts
interface ArtifactDetail {
  artifact: Artifact;
  evaluations: ArtifactEvaluation[]; // evidence rows
  pattern: Pattern | null;           // the source pattern
}
```

### `runDetail(id: string): Promise<RunDetail>`

`GET /api/v1/runs/:id`.

```ts
interface RunDetail {
  run: Run;                        // includes routeExplanation
  events: TraceEvent[];            // the full append-only trace
  sideEffects: SideEffectRecord[]; // planned/executed/suppressed/blocked
}
```

`run.routeExplanation` is the audit story: route, reason, rejected alternatives, policy verdict, cache/artifact details, estimated savings, fallback.

Convenience helpers:

```ts
await punk.explain(id);          // routeExplanation or null
await punk.savingsForRun(id);    // per-run cost/savings/token counters
await punk.sideEffectsForRun(id);
await punk.waitForRun(id);       // polls until completed/failed/blocked

for await (const detail of punk.watchRun(id)) {
  console.log(detail.run.status);
}
```

### `receipt(id: string): Promise<PunkReceipt>`

`GET /api/v1/receipts/:id`. Returns the Chorus receipt for a run when one exists.

### `evidencePacket(runId: string): Promise<EvidencePacket>`

`GET /api/v1/runs/:runId/evidence-packet`. Returns a support/security evidence packet with route explanation, integrity result, replay material when available, side effects, audit rows, trace events, and Chorus material when present.

### `cacheStats(): Promise<CacheStats>`

`GET /api/v1/cache/stats` → `{ stats: Array<{ cacheType, entries, hits }> }` per tier (exact_response, tool_result, som, negative, …).

---

## Learning lifecycle

### `learningTick(): Promise<LearningReport>`

`POST /api/v1/learning/tick`. Forces one learning pass (it also runs on a timer inside the gateway). Returns at least:

```ts
interface LearningReport {
  artifactsSynthesized: number;
  promotionsEligible: string[]; // artifact ids that passed the gates
  autoPromoted: string[];       // promoted hands-free (PUNK_AUTO_PROMOTE)
  [key: string]: unknown;
}
```

### `promoteArtifact(id: string): Promise<Artifact>`

`POST /api/v1/artifacts/:id/promote`, unwraps `{ artifact }`. The gateway enforces promotion evidence; side-effect-bearing artifacts additionally require operator action. Throws on non-2xx, including "gate not satisfied" rejections.

---

## MCP registry helpers

`punk.mcp` covers the small SDK surface for external MCP servers used by workflow `tool_call` nodes:

```ts
await punk.mcp.listServers();
await punk.mcp.createServer({
  name: "internal-tools",
  transport: "http",
  url: "https://mcp.example.com/mcp",
  headers: { Authorization: "cred:cred_123" }
});
await punk.mcp.testServer("mcp_123");
```

Registry mutations are admin-only. `cred:<id>` values resolve stored credentials at connect time.

---

## Prompt ingest

### `ingestPrompt(source, prompt, opts?): Promise<{ runId: string }>`

`POST /api/v1/ingest/prompt`. Side-loads an externally handled prompt as a completed observed run, useful for Claude Code hooks or other interfaces where Punk observes and audits work it did not execute directly.

```ts
await punk.ingestPrompt("claude-code", prompt, {
  sessionId: "local-session",
  metadata: { project: "support" }
});
```

---

## Tool-result cache (low level)

`traceTool` calls these for you; they're public for manual integration.

### `toolCacheCheck(toolName: string, args: unknown): Promise<{ hit: boolean; result?: unknown }>`

`POST /api/v1/tool-cache/check` with `{ toolName, subject, args }`. **Never throws.** Any failure returns `{ hit: false }`.

### `toolCacheStore(toolName: string, args: unknown, result: unknown, ttlSeconds?: number): Promise<void>`

`POST /api/v1/tool-cache/store` with `{ toolName, subject, args, result, ttlSeconds }`. **Never throws.** Caching is an optimization, not a failure mode.

---

## Error behavior summary

| Surface | On failure |
| --- | --- |
| `chat`, `trace`, `feedback`, `fetchSom`, web sessions, MCP helpers, prompt ingest, all read APIs, `learningTick`, `promoteArtifact` | throws `Error("Punk API <METHOD> <path> failed: <status> <statusText>")`, with the first 500 chars of the response body appended |
| Tracing inside `traceTool` | swallowed; the tool call succeeds untraced |
| `toolCacheCheck` | degrades to `{ hit: false }` |
| `toolCacheStore` | swallowed |
| `def.execute` inside a traced tool | propagates unchanged |

There are no retries in the SDK; requests are hosted-gateway-first and Punk's router fails open server-side.

## Properties

`punk.baseUrl`, `punk.app`, `punk.agent`, `punk.subject` are readable on the instance. The API key is private.
