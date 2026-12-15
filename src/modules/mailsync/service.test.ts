import { describe, expect, it } from "vitest";

import {
  FIRST_SYNC_DAYS,
  SYNC_EVERY_MS,
  SYNC_OVERLAP_MS,
  internalOf,
  isRobotSender,
  mailDirection,
  mailDraft,
  mailSkip,
  matchKnown,
  meetingDraft,
  meetingOutsiders,
  meetingSkip,
  normaliseAddress,
  outsiders,
  signState,
  snippetOf,
  subjectOf,
  syncDue,
  syncWindow,
  tokenContext,
  tokenStale,
  verifyState,
  type Known,
  type MailItem,
  type MeetingItem,
} from "./service";

// E17-05: the match and skip rules. Mail with a contact or an open lead is kept; internal
// mail, newsletters, no-reply senders and private items are skipped; nobody known means the
// item is left alone; the event keeps subject, people, time and a snippet, and the whole text
// only when the organisation turned that on.

const internal = internalOf(["rep@luangwa.example", "boss@luangwa.example", "temp@gmail.com"]);
const mail = (over: Partial<MailItem> = {}): MailItem => ({
  id: "m1@mail.example",
  from: { address: "Buyer <buyer@customer.example>" },
  to: [{ address: "rep@luangwa.example" }],
  cc: [],
  subject: "Quote",
  snippet: "Please send the quote.",
  body: "Please send the quote.\n\nThanks.",
  at: new Date("2026-12-10T09:00:00Z"),
  list: false,
  automated: false,
  private: false,
  ...over,
});
const meeting = (over: Partial<MeetingItem> = {}): MeetingItem => ({
  id: "uid-1",
  title: "Review",
  startsAt: new Date("2026-12-10T09:00:00Z"),
  endsAt: new Date("2026-12-10T09:45:00Z"),
  organizer: { address: "rep@luangwa.example" },
  attendees: [{ address: "rep@luangwa.example" }, { address: "buyer@customer.example" }],
  private: false,
  cancelled: false,
  ...over,
});
const NOW = new Date("2026-12-14T10:00:00Z");

describe("addresses", () => {
  it("normalises a display name, case and brackets", () => {
    expect(normaliseAddress("Ann Phiri <Ann@Example.com>")).toBe("ann@example.com");
    expect(normaliseAddress("  bob@example.com ")).toBe("bob@example.com");
    expect(normaliseAddress("not an address")).toBeNull();
    expect(normaliseAddress(null)).toBeNull();
  });
  it("treats a company domain as internal but not a public mail domain", () => {
    expect(internal.domains.has("luangwa.example")).toBe(true);
    expect(internal.domains.has("gmail.com")).toBe(false);
    // The user's own gmail address is internal; another gmail address is not.
    expect(outsiders(mail({ from: { address: "temp@gmail.com" } }), internal)).toEqual([]);
    expect(outsiders(mail({ from: { address: "other@gmail.com" } }), internal)).toEqual([
      "other@gmail.com",
    ]);
  });
  it("knows a no-reply sender", () => {
    expect(isRobotSender("no-reply@shop.example")).toBe(true);
    expect(isRobotSender("donotreply@shop.example")).toBe(true);
    expect(isRobotSender("notifications+abc@shop.example")).toBe(true);
    expect(isRobotSender("norah@shop.example")).toBe(false);
    expect(isRobotSender("newton@shop.example")).toBe(false);
  });
});

describe("mailSkip", () => {
  it("keeps mail with someone outside", () => {
    expect(mailSkip(mail(), internal)).toBeNull();
  });
  it("skips private, newsletters, automatic mail, no-reply senders and internal mail", () => {
    expect(mailSkip(mail({ private: true }), internal)).toBe("PRIVATE");
    expect(mailSkip(mail({ list: true }), internal)).toBe("NEWSLETTER");
    expect(mailSkip(mail({ automated: true }), internal)).toBe("NEWSLETTER");
    expect(mailSkip(mail({ from: { address: "no-reply@customer.example" } }), internal)).toBe(
      "NO_REPLY",
    );
    expect(
      mailSkip(
        mail({
          from: { address: "boss@luangwa.example" },
          to: [{ address: "rep@luangwa.example" }],
        }),
        internal,
      ),
    ).toBe("INTERNAL");
  });
  it("private wins over every other reason", () => {
    expect(mailSkip(mail({ private: true, list: true }), internal)).toBe("PRIVATE");
  });
});

describe("direction and outsiders", () => {
  it("is IN from a customer and OUT from a colleague", () => {
    expect(mailDirection(mail(), internal)).toBe("IN");
    expect(
      mailDirection(
        mail({
          from: { address: "rep@luangwa.example" },
          to: [{ address: "buyer@customer.example" }],
        }),
        internal,
      ),
    ).toBe("OUT");
  });
  it("lists everyone outside once, in the order named", () => {
    expect(
      outsiders(
        mail({
          from: { address: "rep@luangwa.example" },
          to: [{ address: "a@customer.example" }, { address: "boss@luangwa.example" }],
          cc: [{ address: "b@customer.example" }, { address: "A@customer.example" }],
        }),
        internal,
      ),
    ).toEqual(["a@customer.example", "b@customer.example"]);
  });
});

describe("meetings", () => {
  it("keeps a meeting that has ended with someone outside", () => {
    expect(meetingSkip(meeting(), internal, NOW)).toBeNull();
    expect(meetingOutsiders(meeting(), internal)).toEqual(["buyer@customer.example"]);
  });
  it("skips private, cancelled, not yet ended and internal meetings", () => {
    expect(meetingSkip(meeting({ private: true }), internal, NOW)).toBe("PRIVATE");
    expect(meetingSkip(meeting({ cancelled: true }), internal, NOW)).toBe("CANCELLED");
    expect(meetingSkip(meeting({ endsAt: new Date(NOW.getTime() + 60_000) }), internal, NOW)).toBe(
      "NOT_YET",
    );
    expect(
      meetingSkip(meeting({ attendees: [{ address: "boss@luangwa.example" }] }), internal, NOW),
    ).toBe("INTERNAL");
  });
});

describe("matchKnown", () => {
  const known = new Map<string, Known>([
    ["lead@prospect.example", { kind: "lead", leadId: "l1" }],
    ["buyer@customer.example", { kind: "contact", contactId: "c1", accountId: "a1" }],
  ]);
  it("prefers a contact over a lead, whatever the order", () => {
    expect(matchKnown(["lead@prospect.example", "buyer@customer.example"], known)).toEqual({
      kind: "contact",
      contactId: "c1",
      accountId: "a1",
    });
  });
  it("falls back to a lead, and to nobody", () => {
    expect(matchKnown(["x@else.example", "lead@prospect.example"], known)).toEqual({
      kind: "lead",
      leadId: "l1",
    });
    expect(matchKnown(["x@else.example"], known)).toBeNull();
    expect(matchKnown([], known)).toBeNull();
  });
});

describe("what is kept", () => {
  it("keeps subject, people, time and a snippet by default", () => {
    const d = mailDraft(mail({ cc: [{ address: "boss@luangwa.example" }] }), { fullBody: false });
    expect(d.title).toBe("Quote");
    expect(d.body).toBe("Please send the quote.");
    expect(d.occurredAt).toEqual(new Date("2026-12-10T09:00:00Z"));
    expect(d.meta).toEqual({
      source: "mailbox-sync",
      kind: "EMAIL",
      people: ["buyer@customer.example", "rep@luangwa.example", "boss@luangwa.example"],
      full: false,
    });
  });
  it("keeps the whole text only when the organisation turned that on", () => {
    const d = mailDraft(mail(), { fullBody: true });
    expect(d.body).toBe("Please send the quote.\n\nThanks.");
    expect(d.meta.full).toBe(true);
    // Asked for, but the connector gave none: the snippet stands.
    expect(mailDraft(mail({ body: null }), { fullBody: true }).meta.full).toBe(false);
  });
  it("names an empty subject and cuts a long snippet", () => {
    expect(subjectOf("  ")).toBe("(no subject)");
    expect(snippetOf("a ".repeat(400))).toHaveLength(240);
    expect(snippetOf(" two\n\nlines ")).toBe("two lines");
  });
  it("describes a meeting by its length", () => {
    const d = meetingDraft(meeting());
    expect(d.title).toBe("Review");
    expect(d.body).toBe("45 minute meeting from the calendar.");
    expect(d.meta.kind).toBe("MEETING");
    expect(d.meta.people).toEqual(["rep@luangwa.example", "buyer@customer.example"]);
  });
});

describe("the sync window", () => {
  it("reads two weeks back the first time and overlaps after that", () => {
    const first = syncWindow(null, NOW);
    expect(NOW.getTime() - first.since.getTime()).toBe(FIRST_SYNC_DAYS * 86_400_000);
    expect(first.until).toEqual(NOW);
    const last = new Date(NOW.getTime() - 3_600_000);
    expect(syncWindow(last, NOW).since.getTime()).toBe(last.getTime() - SYNC_OVERLAP_MS);
  });
  it("is due when never read or a quarter of an hour old", () => {
    expect(syncDue(null, NOW)).toBe(true);
    expect(syncDue(new Date(NOW.getTime() - SYNC_EVERY_MS), NOW)).toBe(true);
    expect(syncDue(new Date(NOW.getTime() - SYNC_EVERY_MS + 1), NOW)).toBe(false);
  });
  it("renews a token with under five minutes left", () => {
    expect(tokenStale(new Date(NOW.getTime() + 60_000), NOW)).toBe(true);
    expect(tokenStale(new Date(NOW.getTime() + 600_000), NOW)).toBe(false);
    expect(tokenStale(null, NOW)).toBe(false);
  });
});

describe("the connect state", () => {
  const secret = "s".repeat(40);
  const state = {
    organisationId: "o1",
    userId: "u1",
    provider: "google" as const,
    nonce: "n1",
    expires: 2_000,
  };
  it("round-trips", () => {
    expect(verifyState(signState(state, secret), secret, 1_000)).toEqual(state);
  });
  it("refuses a forged, expired, altered or missing state", () => {
    const signed = signState(state, secret);
    expect(verifyState(signed, "t".repeat(40), 1_000)).toBeNull();
    expect(verifyState(signed, secret, 2_001)).toBeNull();
    expect(verifyState(`${signed}x`, secret, 1_000)).toBeNull();
    expect(verifyState(`${signed}.more`, secret, 1_000)).toBeNull();
    expect(verifyState(null, secret, 1_000)).toBeNull();
    const [payload] = signed.split(".");
    expect(verifyState(`${payload}.`, secret, 1_000)).toBeNull();
  });
  it("binds a token to its organisation, user and provider", () => {
    expect(tokenContext("o1", "u1", "GOOGLE")).not.toBe(tokenContext("o2", "u1", "GOOGLE"));
    expect(tokenContext("o1", "u1", "GOOGLE")).not.toBe(tokenContext("o1", "u2", "GOOGLE"));
  });
});
