# Punk integration examples

Each file is self-contained and heavily commented, with its install command in the header. Set `PUNK_API_KEY` from the hosted Punk dashboard, then run examples with `bun examples/<file>`. Hosted gateway: `https://app.punktechnologies.com`.

**Choosing an integration path.** There are two, and they stack. The **gateway-only** path is a one-line change: point your existing OpenAI-compatible or Anthropic-compatible client's `baseURL` at Punk and you immediately get observation, exact caching, policy enforcement, route explanations, and trace-based learning for all model traffic. The **SDK** path (`@punktechnologies/sdk`) adds gateway-agnostic config helpers plus what a gateway can't see: tool tracing with declared side-effect levels, tool-result caching for read-only tools, user feedback, semantic web fetch (SOM), and the learning/artifact APIs. Start gateway-only; add the SDK where the extra trace fidelity pays for itself.

| Example | Path | Shows |
| --- | --- | --- |
| [`hosted-smoke-test.ts`](hosted-smoke-test.ts) | SDK | smallest hosted gateway activation: one chat run twice, route/run headers, explanation lookup |
| [`openai-sdk.ts`](openai-sdk.ts) | gateway-only | official `openai` client, the before/after one-line change, route headers |
| [`openai-tool-tracing.ts`](openai-tool-tracing.ts) | gateway + SDK | official `openai` client run id → `traceTool(..., { runId })` for app-side tool evidence |
| [`sdk-tool-loop.ts`](sdk-tool-loop.ts) | SDK | declared tool call → cached tool plan, `traceTool` read → tool-result cache, run evidence |
| [`agent-activation.ts`](agent-activation.ts) | SDK + Runtime API | create/run a Punk Agent twice, inspect workflow run + child gateway route evidence, show savings |
| [`anthropic-sdk.ts`](anthropic-sdk.ts) | gateway-only | official `@anthropic-ai/sdk` client, Messages API routing, route headers, streaming |
| [`openrouter-sdk.ts`](openrouter-sdk.ts) | gateway-only + SDK helper | official `openai` client with OpenRouter `provider/model` slugs routed through Punk |
| [`chorus-openai-sdk.ts`](chorus-openai-sdk.ts) | gateway-only | `model: "punk/chorus"` with Chorus request options and receipt/evidence lookup |
| [`vercel-ai-sdk.ts`](vercel-ai-sdk.ts) | gateway + SDK helper | `@ai-sdk/openai-compatible` + `generateText`; config from `punk.vercelOpenAICompatibleConfig()` |
| [`langchain.ts`](langchain.ts) | gateway + SDK helper | `ChatOpenAI` with config from `punk.langChainConfig()` |
| [`langchain-governed-support-agent/`](langchain-governed-support-agent/) | gateway + SDK + LangChain HITL | complete, pinned project with governed reads, approve/edit/reject review, an idempotent write, evidence lookup, and deterministic tests |
| [`punk-sdk.ts`](punk-sdk.ts) | SDK | gateway chat → `withRun` traced tool → feedback → SOM fetch → savings |
| [`curl.sh`](curl.sh) | raw HTTP | chat with headers, run detail, route explanation, savings |
| [`claude-code-punk.md`](claude-code-punk.md) | Claude Code | `punk launch claude` model-backend mode plus optional MCP tools, prompt-ingest hook, workflows/SOM/savings as native tools |

After running an example, open the hosted dashboard at **https://app.punktechnologies.com** — runs, traces, route explanations, patterns, artifacts, and the savings rollup. Then follow [docs/SELF-SERVE-TRIAL.md](../docs/SELF-SERVE-TRIAL.md) and the API reference in [docs/SDK.md](../docs/SDK.md).

For a fresh project scaffold instead of repo examples:

```bash
npm create @punktechnologies/punk-agent@latest my-agent
# or
npx @punktechnologies/create-punk-agent@latest my-agent
```

These files are intentionally outside the root SDK build, and the non-Punk
dependencies (`openai`, `ai`, `@langchain/openai`) are not installed at the
repository root. The governed LangChain project has its own exact dependency
lock, deterministic tests, and `npm run check` command; public CI verifies it
separately.
