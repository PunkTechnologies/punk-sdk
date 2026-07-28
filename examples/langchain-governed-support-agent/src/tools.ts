import { tool } from "langchain";
import * as z from "zod";
import {
  listOpenTickets,
  lookupAccount,
  sendReply,
} from "./mock-support.js";
import { punk } from "./punk.js";
import {
  currentInvocation,
  currentPunkRunId,
} from "./runtime-context.js";

function traceContext(): { runId: string } | undefined {
  const runId = currentPunkRunId();
  return runId ? { runId } : undefined;
}

const tracedAccountLookup = punk.traceTool({
  name: "crm.lookupAccount",
  sideEffectLevel: 1,
  ttlSeconds: 300,
  schemaFp: "crm.lookupAccount.v1",
  execute: async (args: { accountId: string }) =>
    lookupAccount(args.accountId),
});

const tracedTicketList = punk.traceTool({
  name: "support.listOpenTickets",
  sideEffectLevel: 1,
  ttlSeconds: 60,
  schemaFp: "support.listOpenTickets.v1",
  execute: async (args: { accountId: string }) =>
    listOpenTickets(args.accountId),
});

const tracedReplySend = punk.traceTool({
  name: "support.sendReply",
  sideEffectLevel: 3,
  schemaFp: "support.sendReply.v1",
  idempotencyKey: (args: { requestId: string }) => args.requestId,
  execute: sendReply,
});

export const lookupAccountTool = tool(
  async ({ accountId }: { accountId: string }) => {
    const account = await tracedAccountLookup(
      { accountId },
      traceContext(),
    );

    return JSON.stringify(account);
  },
  {
    name: "crm_lookup_account",
    description:
      "Read the current customer account, plan, status, and seat usage before proposing a resolution.",
    schema: z.object({
      accountId: z.string().describe("The account identifier"),
    }),
  },
);

export const listOpenTicketsTool = tool(
  async ({ accountId }: { accountId: string }) => {
    const tickets = await tracedTicketList(
      { accountId },
      traceContext(),
    );

    return JSON.stringify(tickets);
  },
  {
    name: "support_list_open_tickets",
    description:
      "Read the open support tickets for an account before drafting or sending a customer reply.",
    schema: z.object({
      accountId: z.string().describe("The account identifier"),
    }),
  },
);

export const sendReplyTool = tool(
  async ({
    ticketId,
    recipient,
    subject,
    body,
  }: {
    ticketId: string;
    recipient: string;
    subject: string;
    body: string;
  }) => {
    const invocation = currentInvocation();
    const requestId = `${invocation.requestId}:${ticketId}`;

    const reply = await tracedReplySend(
      {
        requestId,
        ticketId,
        recipient,
        subject,
        body,
      },
      traceContext(),
    );

    return JSON.stringify(reply);
  },
  {
    name: "support_send_reply",
    description:
      "Send a customer-visible reply and resolve the ticket. Use only after reading the account and ticket context.",
    schema: z.object({
      ticketId: z.string().describe("The ticket identifier"),
      recipient: z.string().email().describe("The customer email address"),
      subject: z.string().min(1).describe("The reply subject"),
      body: z.string().min(1).describe("The complete customer reply"),
    }),
  },
);
