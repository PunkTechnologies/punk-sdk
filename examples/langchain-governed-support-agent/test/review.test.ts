import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  approveAction,
  DEFAULT_REJECTION_MESSAGE,
  editReplyAction,
  rejectAction,
} from "../src/review.js";

const pendingReply = {
  name: "support_send_reply",
  args: {
    ticketId: "ticket_947",
    recipient: "maya@example.com",
    subject: "Your teammate invitation",
    body: "Original body",
  },
};

describe("review decisions", () => {
  it("constructs a LangChain approval decision", () => {
    assert.deepEqual(approveAction(), { type: "approve" });
  });

  it("edits only the proposed reply body", () => {
    assert.deepEqual(editReplyAction(pendingReply, "  Revised body  "), {
      type: "edit",
      editedAction: {
        name: "support_send_reply",
        args: {
          ...pendingReply.args,
          body: "Revised body",
        },
      },
    });
    assert.equal(pendingReply.args.body, "Original body");
  });

  it("rejects with either a reviewer reason or the safe default", () => {
    assert.deepEqual(rejectAction("Wrong recipient"), {
      type: "reject",
      message: "Wrong recipient",
    });
    assert.deepEqual(rejectAction("  "), {
      type: "reject",
      message: DEFAULT_REJECTION_MESSAGE,
    });
  });

  it("does not permit an empty edited reply", () => {
    assert.throws(
      () => editReplyAction(pendingReply, " "),
      /cannot be empty/,
    );
  });
});
