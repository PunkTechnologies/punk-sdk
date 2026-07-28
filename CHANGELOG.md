# Changelog

## 0.2.6

- Syncs the standalone public source with the current dependency-free SDK implementation and its decomposed client boundaries.
- Adds the public `ToolDefinition.idempotencyKey` contract and preserves the key across planned, executed, suppressed, failed, and completion evidence for governed writes.
- Adds packed runtime and TypeScript consumer verification, reproducible generated-distribution checks, and focused tool, transport, web/MCP, and module-boundary tests.
- Adds the complete governed LangChain support-agent example with exact dependencies, human approval, external duplicate-write protection, and deterministic boundary tests.

## 0.2.5

- Syncs the standalone SDK repository with the published `@punktechnologies/sdk` package.
- Adds hosted gateway defaults for `https://app.punktechnologies.com`.
- Adds OpenAI, Anthropic, Vercel AI SDK, LangChain, and OpenRouter subpath helpers.
- Adds OpenAI-compatible and Anthropic-compatible streaming helpers, route/evidence reads, safer SDK response validation, and endpoint-style `/v1` base URL normalization.
- Adds hosted smoke-test and OpenAI tool-tracing examples for faster first-run activation.

## 0.1.0

- Initial public SDK package.
- Includes OpenAI-compatible chat helpers, Punk Chorus request helpers, tool tracing, tool-result cache helpers, feedback, SOM web fetches, web sessions, run/evidence reads, learning reads, and MCP registry helpers.
