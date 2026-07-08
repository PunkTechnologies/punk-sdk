/**
 * Flagship SDK activation example:
 * create a real Punk Agent, run it twice, then inspect workflow and child-run
 * route evidence.
 *
 * Run:
 *   PUNK_API_KEY=pk_... bun examples/agent-activation.ts
 *
 * Optional env:
 *   PUNK_BASE_URL=https://app.punktechnologies.com
 *   PUNK_EXAMPLE_MODEL=gpt-4o-mini
 */

import { Punk } from "@punktechnologies/sdk";
import type { Run, TraceEvent } from "@punktechnologies/sdk";

if (!process.env.PUNK_API_KEY) {
  throw new Error("Set PUNK_API_KEY from https://app.punktechnologies.com before running this example.");
}

interface AgentView {
  id: string;
  name: string;
  model: string | null;
  enabled: boolean;
}

interface WorkflowRun {
  id: string;
  workflowId: string;
  status: string;
  output?: unknown;
  costUsd: number;
  savedUsd: number;
  nodesExecuted: number;
}

interface WorkflowRunDetail {
  run: WorkflowRun;
  events: TraceEvent[];
}

const punk = new Punk({
  app: "examples",
  agent: "agent-activation-example",
  subject: "demo-user",
});

const model = process.env.PUNK_EXAMPLE_MODEL ?? "gpt-4o-mini";
const startedSince = Date.now() - 1_000;

const ticket = {
  accountId: "acct_42",
  ticket:
    "Customer reports duplicate billing on renewal and asks for refund escalation before the card is charged again.",
};

const { agent } = await api<{ agent: AgentView }>("POST", "/api/v1/agents", {
  name: `SDK Activation Example ${new Date().toISOString()}`,
  description: "Created by examples/agent-activation.ts",
  instructions:
    "You are a support triage agent. Return compact JSON with priority, category, summary, and next_action.",
  prompt:
    "Classify this support ticket for account {{input.accountId}}: {{input.ticket}}",
  model,
  enabled: true,
});

console.log("agent:", agent.id, agent.name, `(model=${agent.model ?? model})`);

const first = await runAgent(agent.id, ticket);
const second = await runAgent(agent.id, ticket);

console.log("\nworkflow runs");
console.table([
  {
    run: first.id,
    status: first.status,
    costUsd: first.costUsd,
    savedUsd: first.savedUsd,
    nodes: first.nodesExecuted,
  },
  {
    run: second.id,
    status: second.status,
    costUsd: second.costUsd,
    savedUsd: second.savedUsd,
    nodes: second.nodesExecuted,
  },
]);

const secondDetail = await api<WorkflowRunDetail>("GET", `/api/v1/workflow-runs/${second.id}`);
console.log("\nsecond workflow output:", secondDetail.run.output);
console.log(
  "workflow timeline:",
  secondDetail.events
    .filter((event) => event.type.startsWith("workflow.node."))
    .map((event) => `${event.type}:${String((event.payload as any).nodeId ?? "?")}`)
    .join(" -> "),
);

const childRuns = await recentChildRuns(agent.id, startedSince);
if (childRuns.length === 0) {
  console.log("\nchild gateway run: not found in recent run window");
} else {
  console.log("\nchild gateway runs");
  console.table(
    childRuns.map((run) => ({
      run: run.id,
      route: run.route ?? "unknown",
      status: run.status,
      costUsd: run.costUsd,
      savedUsd: run.savedUsd,
    })),
  );

  const latest = childRuns.at(-1)!;
  const detail = await punk.runDetail(latest.id);
  console.log("latest route explanation:", detail.run.routeExplanation?.reason ?? "(not recorded)");
  console.log("latest trace events:", detail.events.map((event) => event.type).join(", "));
}

const savings = await api<{
  workflowId: string;
  runs: number;
  totalCostUsd: number;
  totalSavedUsd: number;
  optimizedShare: number;
}>("GET", `/api/v1/workflows/${agent.id}/savings`);

console.log("\nagent savings:", {
  runs: savings.runs,
  totalCostUsd: savings.totalCostUsd.toFixed(6),
  totalSavedUsd: savings.totalSavedUsd.toFixed(6),
  optimizedShare: `${Math.round(savings.optimizedShare * 100)}%`,
});

console.log("\nDashboard:", `${punk.baseUrl}/#/agents`);

async function runAgent(agentId: string, input: Record<string, unknown>): Promise<WorkflowRun> {
  const body = await api<{ run: WorkflowRun }>("POST", `/api/v1/agents/${agentId}/run`, { input });
  return body.run;
}

async function recentChildRuns(agentId: string, since: number): Promise<Run[]> {
  const body = await api<{ runs: Run[] }>("GET", `/api/v1/runs?limit=50&since=${since}`);
  return body.runs
    .filter((run) => run.appId === `workflow:${agentId}`)
    .sort((a, b) => a.startedAt - b.startedAt);
}

async function api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const headers = punk.identityHeaders({
    includeContentType: body !== undefined,
  });
  const res = await fetch(`${punk.baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${method} ${path} failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<T>;
}
