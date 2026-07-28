export interface Account {
  id: string;
  name: string;
  ownerEmail: string;
  plan: string;
  status: "active" | "past_due";
  seats: number;
  seatLimit: number;
}

export interface Ticket {
  id: string;
  accountId: string;
  status: "open" | "resolved";
  subject: string;
  summary: string;
  createdAt: string;
}

export interface ReplyInput {
  requestId: string;
  ticketId: string;
  recipient: string;
  subject: string;
  body: string;
}

export interface SentReply extends ReplyInput {
  id: string;
  sentAt: string;
  duplicate: boolean;
}

const seedAccounts: Account[] = [
  {
    id: "acct_42",
    name: "Northstar Studio",
    ownerEmail: "maya@example.com",
    plan: "Growth",
    status: "active",
    seats: 10,
    seatLimit: 10,
  },
];

const seedTickets: Ticket[] = [
  {
    id: "ticket_947",
    accountId: "acct_42",
    status: "open",
    subject: "Cannot invite a teammate",
    summary:
      "The workspace owner receives a permission error when inviting an eleventh teammate.",
    createdAt: "2026-07-27T14:20:00.000Z",
  },
  {
    id: "ticket_912",
    accountId: "acct_42",
    status: "resolved",
    subject: "Invoice copy",
    summary: "Customer requested a copy of the June invoice.",
    createdAt: "2026-07-08T09:10:00.000Z",
  },
];

function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * An isolated, in-memory support backend for the example and its tests.
 *
 * This intentionally demonstrates the external system's responsibility for
 * enforcing idempotency. It is not a durable production store.
 */
export class MockSupportStore {
  private readonly accounts = new Map(
    seedAccounts.map((account) => [account.id, clone(account)]),
  );
  private readonly tickets = seedTickets.map(clone);
  private readonly repliesByRequest = new Map<string, SentReply>();

  constructor(
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async lookupAccount(accountId: string): Promise<Account | null> {
    const account = this.accounts.get(accountId);
    return account ? clone(account) : null;
  }

  async listOpenTickets(accountId: string): Promise<Ticket[]> {
    return this.tickets
      .filter(
        (ticket) =>
          ticket.accountId === accountId && ticket.status === "open",
      )
      .map(clone);
  }

  async sendReply(input: ReplyInput): Promise<SentReply> {
    const existing = this.repliesByRequest.get(input.requestId);

    if (existing) {
      return { ...clone(existing), duplicate: true };
    }

    const ticket = this.tickets.find(
      (item) => item.id === input.ticketId,
    );

    if (!ticket) {
      throw new Error(`Unknown ticket: ${input.ticketId}`);
    }

    const reply: SentReply = {
      ...input,
      id: `reply_${this.repliesByRequest.size + 1}`,
      sentAt: this.now(),
      duplicate: false,
    };

    this.repliesByRequest.set(input.requestId, reply);
    ticket.status = "resolved";

    return clone(reply);
  }
}

const support = new MockSupportStore();

export function lookupAccount(
  accountId: string,
): Promise<Account | null> {
  return support.lookupAccount(accountId);
}

export function listOpenTickets(
  accountId: string,
): Promise<Ticket[]> {
  return support.listOpenTickets(accountId);
}

export function sendReply(input: ReplyInput): Promise<SentReply> {
  return support.sendReply(input);
}
