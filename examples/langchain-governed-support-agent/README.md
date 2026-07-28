# Govern a LangChain support agent with Punk

This runnable TypeScript example connects a LangChain agent to Punk's
OpenAI-compatible gateway. It demonstrates one execution path in which:

1. the agent reads an account and its open tickets;
2. Punk records model and local-tool activity under the same run;
3. LangChain pauses before a customer-visible write;
4. a reviewer approves, edits, or rejects the proposed reply;
5. the support backend enforces a stable idempotency key; and
6. the application retrieves Punk's route explanation and side-effect evidence.

The model gateway and human approval solve different problems. Approval controls
whether LangChain resumes the proposed action. Punk supplies policy, trace,
cache, route, and side-effect evidence around the execution. The external
system must still enforce the write's idempotency key.

## Prerequisites

- Node.js 20 or later
- a Punk tenant key
- a tool-capable model configured in the Punk control plane

Provider credentials remain in Punk's control plane. This application needs
only its Punk tenant key.

## Run it

From this directory:

```bash
npm ci
cp .env.example .env
# Replace PUNK_API_KEY in .env.
npm run check
npm run dev
```

Review the proposed `support_send_reply` action and enter `approve`, `edit`, or
`reject`. You can also provide a different prompt:

```bash
npm run dev -- \
  "For account acct_42, investigate the open ticket and draft the right reply."
```

The example captures the `x-punk-run-id` and `x-punk-route` headers returned by
model calls. Its tool wrappers attach the active run identifier when one is
available, allowing Punk to connect eligible cached reads and governed writes
to the model execution.

## Reproducibility

The dependency versions are exact and `package-lock.json` is committed. This
directory is deliberately not a root Bun workspace, so its tutorial dependency
graph cannot change Punk's production lockfile. The release baseline is
`@punktechnologies/sdk` version `0.2.6`, which contains the `traceTool`
`idempotencyKey` contract used here.

## What the automated tests prove

`npm test` deterministically checks:

- approve, edit, and reject decision construction;
- extraction of proposed actions from LangChain interrupt payloads;
- account and open-ticket read behavior;
- external duplicate-write suppression for a stable request ID; and
- the included mock's deliberate loss of idempotency state after a simulated
  process restart.

The tests do not call a model provider or a live Punk tenant. Typechecking
validates the LangChain and Punk tool interfaces; an end-to-end run requires
the credentials and model configuration described above.

## Mock boundaries

This sample intentionally uses `MemorySaver` and an in-memory support backend
to stay easy to run. Those choices have important limits:

- A new process loses LangGraph checkpoints, ticket mutations, and prior reply
  idempotency records.
- Setting the same `REQUEST_ID` does not make the mock durable across separate
  CLI invocations.
- The mock demonstrates duplicate protection only while the same store is
  alive. It is not evidence that a real CRM or ticket API is idempotent.
- In-process `AsyncLocalStorage` does not restore a Punk run ID after work is
  handed to another service or worker.

Consequently, rerunning `npm run dev` is not a valid production idempotency
test. The deterministic unit test proves the local contract and also proves
where that contract stops.

## Production requirements

Before adapting this example to production:

1. Replace `MemorySaver` with a durable LangGraph checkpointer.
2. Persist the Punk run identifier and LangGraph thread identifier with the
   approval request, then restore them when another worker resumes execution.
3. Replace the mock backend with CRM and ticket APIs that persist and enforce a
   stable idempotency key. Send the same key on every retry.
4. Scope cache identity with stable application, agent, subject, authorization,
   and schema dimensions.
5. Declare a tool as side-effect level 0 or 1 only when it truly cannot cause an
   external write.
6. Treat approval as an authorization boundary, not as evidence that execution
   succeeded. Report success only after the external system confirms it.
7. Start with an observe-mode Punk key; enable optimized routes only after the
   replay, shadow, policy, and operational evidence meets your requirements.
8. Add live-tenant integration tests for route headers, tool traces, policy
   denial, approval resumption, and external duplicate-write suppression.

LangChain is a third-party project and is not affiliated with Punk. Product
names and trademarks belong to their respective owners.
