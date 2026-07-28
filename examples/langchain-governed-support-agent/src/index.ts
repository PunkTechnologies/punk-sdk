import { randomUUID } from "node:crypto";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { Command } from "@langchain/langgraph";
import { agent } from "./agent.js";
import {
  finalMessageText,
  pendingActions,
  pendingInterrupts,
} from "./output.js";
import { punk } from "./punk.js";
import {
  approveAction,
  editReplyAction,
  rejectAction,
  type ReviewDecision,
} from "./review.js";
import { invocationStorage } from "./runtime-context.js";

const requestId = process.env.REQUEST_ID?.trim() ?? randomUUID();
const threadId = process.env.THREAD_ID?.trim() ?? `thread_${requestId}`;
const input = process.argv.slice(2).join(" ").trim();
const prompt =
  input ||
  "For account acct_42, determine why the customer cannot invite another teammate. Draft and send the correct reply on the open ticket.";

const config = {
  configurable: {
    thread_id: threadId,
  },
};

await invocationStorage.run(
  {
    requestId,
    modelRuns: [],
  },
  async () => {
    let result = await agent.invoke(
      {
        messages: [{ role: "user", content: prompt }],
      },
      config,
    );

    if (pendingInterrupts(result).length > 0) {
      const terminal = createInterface({ input: stdin, output: stdout });

      try {
        while (pendingInterrupts(result).length > 0) {
          const interrupts = pendingInterrupts(result);

          console.log("\nPending approval\n");
          console.dir(interrupts, { depth: 8 });

          const actions = pendingActions(result);

          if (actions.length === 0) {
            throw new Error(
              "The agent paused, but no reviewable actions could be read.",
            );
          }

          const decisions: ReviewDecision[] = [];

          for (const action of actions) {
            console.log(`\nReview action: ${action.name}`);
            console.dir(action.args, { depth: 8 });

            let choice = "";

            while (!["approve", "edit", "reject"].includes(choice)) {
              const answer = await terminal.question(
                "Decision, approve, edit, or reject: ",
              );
              choice = answer.trim().toLowerCase();
            }

            if (choice === "approve") {
              decisions.push(approveAction());
              continue;
            }

            if (choice === "edit") {
              const replacementBody = await terminal.question(
                "Replacement reply body: ",
              );
              decisions.push(editReplyAction(action, replacementBody));
              continue;
            }

            const rejectionReason = await terminal.question(
              "Reason for rejection, or press Enter for the default: ",
            );
            decisions.push(rejectAction(rejectionReason));
          }

          result = await agent.invoke(
            new Command({
              resume: {
                decisions,
              },
            }),
            config,
          );
        }
      } finally {
        terminal.close();
      }
    }

    console.log("\nAgent answer\n");
    console.log(finalMessageText(result));

    const context = invocationStorage.getStore();

    if (!context || context.modelRuns.length === 0) {
      console.log("\nNo Punk run identifiers were captured.");
      return;
    }

    console.log("\nPunk evidence\n");

    for (const run of context.modelRuns) {
      try {
        const explanation = await punk.explain(run.runId);
        const sideEffects = await punk.sideEffectsForRun(run.runId);

        console.dir(
          {
            runId: run.runId,
            routeFromHeader: run.route,
            explanation,
            sideEffects,
          },
          { depth: 8 },
        );
      } catch (error) {
        console.error(`Could not read run ${run.runId}`, error);
      }
    }
  },
);
