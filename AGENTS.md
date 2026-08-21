# Punk TypeScript SDK — development notes

This public repository packages `@punktechnologies/sdk`, the dependency-free TypeScript client for
Punk's hosted gateway and control plane. Read `README.md` before changing the public API or examples.

## Stack and commands

- Bun 1.3.5, TypeScript, Node 18+; generated package output lives in `dist/`.
- Install with `bun install --frozen-lockfile`.
- Validate with `bun run typecheck`, `bun run test`, `bun run build`, `bun run dist:check`, and
  `bun run pack:smoke`.
- Changes to `examples/langchain-governed-support-agent` also require `npm ci --ignore-scripts`,
  `npm run check`, and `npm audit --omit=dev` in that directory.

## Compatibility invariants

- Keep the package zero-runtime-dependency and compatible with Node 18+ and Bun.
- Preserve the OpenAI- and Anthropic-compatible wire shapes, Punk identity headers, cancellation,
  timeouts, and structured error evidence described in `README.md`.
- Keep root and subpath exports, declaration files, source, generated `dist/`, package metadata,
  examples, and documentation synchronized.
- Do not expose tenant keys, provider keys, customer identifiers, or production response data in
  tests, fixtures, examples, or logs.
- Publishing is release automation. Do not change versions, tags, releases, or npm publication
  settings without explicit owner authorization.

## Delivery workflow

- Before editing, fetch `origin`, inspect the branch and worktree, and fast-forward a clean local
  `main`. Never overwrite, stage, or discard another contributor's work.
- Re-fetch before publishing. If `origin/main` moved, incorporate it safely and repeat the full
  validation suite.
- Use a focused branch and pull request for material changes. Document compatibility impact and the
  exact validation performed; do not publish a package as part of ordinary repository work.
