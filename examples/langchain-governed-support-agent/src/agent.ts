import { MemorySaver } from "@langchain/langgraph";
import {
  createAgent,
  humanInTheLoopMiddleware,
} from "langchain";
import { model } from "./punk.js";
import {
  listOpenTicketsTool,
  lookupAccountTool,
  sendReplyTool,
} from "./tools.js";

const systemPrompt = `
You are a support resolution agent.

For every resolution request:

1. Read the account record.
2. Read the open tickets for the account.
3. Base the resolution only on tool results.
4. Explain the actual cause in plain language.
5. If the user asked to send a reply, call support_send_reply once.
6. Never claim a reply was sent until the tool confirms it.
7. Never invent account, ticket, plan, or entitlement details.
8. Keep the customer reply concise, specific, and useful.
`;

export const agent = createAgent({
  model,
  tools: [
    lookupAccountTool,
    listOpenTicketsTool,
    sendReplyTool,
  ],
  systemPrompt,
  middleware: [
    humanInTheLoopMiddleware({
      interruptOn: {
        crm_lookup_account: false,
        support_list_open_tickets: false,
        support_send_reply: {
          allowedDecisions: ["approve", "edit", "reject"],
          description: "Customer reply requires approval",
        },
      },
      descriptionPrefix: "Action pending review",
    }),
  ],
  // This is intentionally in-memory for the local example. Use a durable
  // checkpointer before approvals can outlive this process.
  checkpointer: new MemorySaver(),
});
