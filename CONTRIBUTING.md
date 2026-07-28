# Contributing

This repository is the public SDK surface for Punk. Contributions should stay inside the client boundary:

- SDK request/response typing.
- Client-side validation and error handling.
- Examples for common AI SDKs and agent frameworks.
- Documentation that helps developers integrate with a Punk gateway.

Do not add server runtime code, optimizer internals, learning logic, replay/shadow logic, policy-engine implementation, private credentials, production deployment details, or customer data.

## Development

```bash
bun install
bun run test
bun run build
bun run typecheck
```

Before opening a pull request, run:

```bash
bun run typecheck
bun run test
bun run build
bun run dist:check
bun run pack:smoke
```

When changing the governed LangChain example, also run:

```bash
cd examples/langchain-governed-support-agent
npm ci --ignore-scripts
npm run check
npm audit --omit=dev
```
