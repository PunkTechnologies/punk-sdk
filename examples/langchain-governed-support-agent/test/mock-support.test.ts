import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MockSupportStore } from "../src/mock-support.js";

describe("mock support tools", () => {
  it("returns copied account and open-ticket records", async () => {
    const support = new MockSupportStore();

    const account = await support.lookupAccount("acct_42");
    assert.equal(account?.seatLimit, 10);

    if (account) {
      account.seatLimit = 999;
    }

    assert.equal(
      (await support.lookupAccount("acct_42"))?.seatLimit,
      10,
    );
    assert.deepEqual(
      (await support.listOpenTickets("acct_42")).map(
        (ticket) => ticket.id,
      ),
      ["ticket_947"],
    );
  });

  it("deduplicates a repeated write by the external request id", async () => {
    const support = new MockSupportStore(
      () => "2026-07-27T15:00:00.000Z",
    );
    const request = {
      requestId: "request_42:ticket_947",
      ticketId: "ticket_947",
      recipient: "maya@example.com",
      subject: "Your teammate invitation",
      body: "The plan is currently at its 10-seat limit.",
    };

    const first = await support.sendReply(request);
    const duplicate = await support.sendReply({
      ...request,
      body: "This changed retry payload must not create another reply.",
    });

    assert.deepEqual(first, {
      ...request,
      id: "reply_1",
      sentAt: "2026-07-27T15:00:00.000Z",
      duplicate: false,
    });
    assert.deepEqual(duplicate, {
      ...first,
      duplicate: true,
    });
    assert.deepEqual(await support.listOpenTickets("acct_42"), []);
  });

  it("makes the process-local persistence limitation observable", async () => {
    const firstProcess = new MockSupportStore();
    const restartedProcess = new MockSupportStore();
    const request = {
      requestId: "request_42:ticket_947",
      ticketId: "ticket_947",
      recipient: "maya@example.com",
      subject: "Your teammate invitation",
      body: "The plan is currently at its 10-seat limit.",
    };

    assert.equal((await firstProcess.sendReply(request)).duplicate, false);
    assert.equal((await restartedProcess.sendReply(request)).duplicate, false);
  });
});
