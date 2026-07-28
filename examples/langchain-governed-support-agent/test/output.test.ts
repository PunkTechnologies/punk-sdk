import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  finalMessageText,
  pendingActions,
} from "../src/output.js";

describe("LangChain result helpers", () => {
  it("extracts review actions from current interrupt payloads", () => {
    assert.deepEqual(
      pendingActions({
        __interrupt__: [
          {
            value: {
              actionRequests: [
                {
                  name: "support_send_reply",
                  arguments: {
                    ticketId: "ticket_947",
                    body: "Draft",
                  },
                },
              ],
            },
          },
        ],
      }),
      [
        {
          name: "support_send_reply",
          args: {
            ticketId: "ticket_947",
            body: "Draft",
          },
        },
      ],
    );
  });

  it("extracts text blocks from the final message", () => {
    assert.equal(
      finalMessageText({
        messages: [
          {
            content: [
              { type: "text", text: "Reply sent." },
              { type: "text", text: "Ticket resolved." },
            ],
          },
        ],
      }),
      "Reply sent.\nTicket resolved.",
    );
  });
});
