# Punk x Claude Code - model backend + Runtime Engine

Punk can sit under Claude Code in two stackable modes:

1. **Model backend mode:** launch Claude Code through Punk so its
   Anthropic-compatible model traffic flows through the Punk gateway.
2. **MCP tool mode:** add Punk as an MCP server so Claude can call Punk
   workflows, semantic web tools, savings, approvals, and run explanations.

Use model backend mode when you want Claude Code itself to run through
Punk's gateway, including `model: "punk/chorus"`. Add MCP tool mode when you
also want Claude to invoke Punk runtime tools directly.

Prerequisites: [Bun](https://bun.sh), the Claude Code CLI on `PATH`, a Punk
checkout, hosted Punk gateway access, and a tenant API key.

## 1. Launch Claude Code through Punk

From the Punk checkout:

```sh
PUNK_API_KEY=pk_... bun run cli -- launch claude \
  --gateway-url https://app.punktechnologies.com \
  --api-key env:PUNK_API_KEY \
  --model punk/chorus \
  -- --print "summarize this repo"
```

If `punk` is installed as a binary, use:

```sh
PUNK_API_KEY=pk_... punk launch claude \
  --gateway-url https://app.punktechnologies.com \
  --api-key env:PUNK_API_KEY \
  --model punk/chorus \
  -- --print "summarize this repo"
```

The first `--` separates Punk launcher options from Claude Code arguments.
Use `--dry-run` to inspect the resolved command and environment without
launching Claude:

```sh
PUNK_API_KEY=pk_... bun run cli -- launch claude \
  --dry-run \
  --gateway-url https://app.punktechnologies.com \
  --api-key env:PUNK_API_KEY \
  --model punk/chorus \
  -- --print "hello"
```

Common options:

| Option | Default | Meaning |
| --- | --- | --- |
| `--model <id>` | `claude-sonnet-4-6` | Claude Code model. Use `punk/chorus` for governed routing. |
| `--gateway-url <url>` | `https://app.punktechnologies.com` | Punk gateway receiving Claude's Anthropic-compatible traffic. |
| `--api-key <value\|env:NAME>` | `PUNK_API_KEY` | Gateway bearer token passed as `ANTHROPIC_AUTH_TOKEN`. |
| `--app <id>` | `claude-code` | `X-Punk-App` identity header. |
| `--agent <id>` | `claude-code` | `X-Punk-Agent` identity header. |
| `--subject <id>` | unset | Optional audit/cache subject. |
| `--start-gateway <auto\|always\|never>` | `never` for hosted, `auto` for explicit local URLs | Internal development only; controls local gateway startup. |
| `--claude-bin <path>` | `CLAUDE_BIN` or `claude` on `PATH` | Claude Code executable. |

Against Punk's hosted gateway:

```sh
bun run cli -- launch claude \
  --gateway-url https://app.punktechnologies.com \
  --api-key env:PUNK_API_KEY \
  --model claude-sonnet-4-6
```

The launcher sets `ANTHROPIC_BASE_URL` to the Punk gateway, sends the Punk
token as `ANTHROPIC_AUTH_TOKEN`, clears `ANTHROPIC_API_KEY` in the Claude
child process, and adds `X-Punk-App`, `X-Punk-Agent`, optional
`X-Punk-Subject`, and `X-Punk-Launch: claude-code` headers.

Claude Code uses Punk's Anthropic-compatible `/v1/messages` and
`/v1/messages/count_tokens` endpoints. Structured Anthropic streaming,
including `tool_use`, is preserved. With `--model punk/chorus`, tool-declaring
Anthropic requests use Chorus agent-step delegation so Claude Code can still
receive Anthropic-shaped tool plans.

## 2. Optional: add the engine as an MCP server

One-liner (from anywhere — `--cwd` points at your Punk checkout):

```sh
claude mcp add punk --env PUNK_GATEWAY_URL=https://app.punktechnologies.com --env PUNK_MCP_API_KEY=$PUNK_API_KEY -- bun run --cwd /path/to/punk mcp
```

Or per-project via `.mcp.json` at your project root:

```json
{
  "mcpServers": {
    "punk": {
      "command": "bun",
      "args": ["run", "--cwd", "/path/to/punk", "mcp"],
      "env": {
        "PUNK_GATEWAY_URL": "https://app.punktechnologies.com",
        "PUNK_MCP_API_KEY": "pk_..."
      }
    }
  }
}
```

Engine env vars:

| Var | Default | Meaning |
| --- | --- | --- |
| `PUNK_GATEWAY_URL` | `https://app.punktechnologies.com` | The Punk gateway to talk to |
| `PUNK_MCP_API_KEY` | unset | Bearer token; required for hosted Punk |

Verify the install without Claude:

```sh
PUNK_GATEWAY_URL=https://app.punktechnologies.com PUNK_MCP_API_KEY=$PUNK_API_KEY bun run mcp --selfcheck
```

## 3. Optional: side-load every prompt into Punk

A `UserPromptSubmit` hook posts each prompt to the gateway's
`POST /api/v1/ingest/prompt` as a completed *observed* run ($0 cost, model
"external", provider "claude-code"). Fire-and-forget with a 1-second timeout —
it can never block or slow down your prompt.

Add to `.claude/settings.json` (project) or `~/.claude/settings.json` (user):

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "PUNK_GATEWAY_URL=https://app.punktechnologies.com PUNK_MCP_API_KEY=$PUNK_API_KEY sh /path/to/punk/apps/mcp/hooks/ingest-prompt.sh"
          }
        ]
      }
    ]
  }
}
```

**Privacy — read this:** the hook sends your prompt TEXT to the Punk gateway,
where it is stored in the trace ledger. Enable the gateway's redaction
setting first so emails, phone numbers, card numbers and secret-shaped tokens
are masked before they ever hit the ledger:

```sh
curl -X PUT https://app.punktechnologies.com/api/v1/settings \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $PUNK_API_KEY" \
  -d '{"key": "redaction", "value": true}'
```

## 4. What you get

- **Workflows as tools** — Claude can `punk_list_workflows` and
  `punk_run_workflow` (with input), getting back the output plus what the run
  cost and what Punk's caches/artifacts saved. Repeated runs get cheaper:
  workflow LLM nodes are real gateway runs that Punk learns from.
- **Semantic web** — `punk_web_fetch` returns a compact machine-native page
  summary (SOM context) instead of raw HTML: the same information in far
  fewer tokens. `punk_web_act` clicks/types/submits through Punk's governed
  web sessions (writes are policy-checked server-side).
- **Observation & savings** — with the hook installed, every prompt becomes
  an observed Punk run (dashboard, audit trail, integrity-chained traces).
  `punk_savings` and `punk_opportunities` report what the runtime saved and
  where more savings are waiting.
- **Approvals in-conversation** — `punk_list_approvals` /
  `punk_decide_approval` handle Punk's human-in-the-loop queue (artifact
  promotions, policy exceptions) without leaving Claude.
- **Explanations** — `punk_explain_run` narrates any run's route decision:
  live, cache, artifact, substitution, or blocked — and why.

Full tool list: `punk_list_workflows`, `punk_run_workflow`, `punk_web_fetch`,
`punk_web_act`, `punk_savings`, `punk_opportunities`, `punk_list_approvals`,
`punk_decide_approval`, `punk_explain_run`.
