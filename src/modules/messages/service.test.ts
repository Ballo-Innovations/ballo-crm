import { EngagementType } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { ENGAGEMENT_WEIGHTS } from "@/modules/engagement/service";

import {
  buildConversations,
  channelOf,
  channelsFor,
  defaultChannel,
  directionOf,
  filterConversations,
  leadDraftGoal,
  isUnread,
  markedRead,
  outboundTitle,
  previewOf,
  resendContent,
  smsCounter,
  smsParts,
  statusOf,
  toThreadMessage,
  unavailableReason,
  withDelivery,
} from "./service";
import {
  addMessageContactSchema,
  messagesParamsSchema,
  sendMessageSchema,
  type MessageEventRow,
} from "./types";

const at = (iso: string) => new Date(iso);
const row = (over: Partial<MessageEventRow>): MessageEventRow => ({
  id: "e1",
  type: EngagementType.SMS,
  title: "SMS to Mutale Banda",
  body: "Hello",
  occurredAt: at("2026-12-02T08:00:00Z"),
  meta: { direction: "OUT", status: "QUEUED" },
  contactId: "c1",
  ...over,
});

describe("channel and direction of a stored event", () => {
  it("maps each message type to its channel and other types to null", () => {
    expect(channelOf(EngagementType.SMS)).toBe("sms");
    expect(channelOf(EngagementType.EMAIL_IN)).toBe("email");
    expect(channelOf(EngagementType.EMAIL_OUT)).toBe("email");
    expect(channelOf(EngagementType.WHATSAPP)).toBe("whatsapp");
    expect(channelOf(EngagementType.MEETING)).toBeNull();
    expect(channelOf(EngagementType.CALL)).toBeNull();
  });

  it("reads direction from the email type, else from meta.direction (default outbound)", () => {
    expect(directionOf(EngagementType.EMAIL_IN, null)).toBe("in");
    expect(directionOf(EngagementType.EMAIL_OUT, { direction: "IN" })).toBe("out");
    expect(directionOf(EngagementType.SMS, { direction: "IN" })).toBe("in");
    expect(directionOf(EngagementType.WHATSAPP, { direction: "OUT" })).toBe("out");
    expect(directionOf(EngagementType.SMS, null)).toBe("out");
  });

  it("shows a status only on outbound messages, and only a known one", () => {
    expect(statusOf("out", { status: "SENT" })).toBe("SENT");
    expect(statusOf("out", { status: "FAILED" })).toBe("FAILED");
    expect(statusOf("out", { status: "weird" })).toBeNull();
    expect(statusOf("out", null)).toBeNull();
    expect(statusOf("in", { status: "SENT" })).toBeNull();
  });

  it("an inbound message is unread only while meta.unread is true", () => {
    expect(isUnread(row({ meta: { direction: "IN", unread: true } }))).toBe(true);
    expect(isUnread(row({ meta: { direction: "IN", unread: false } }))).toBe(false);
    expect(isUnread(row({ meta: { direction: "OUT", unread: true } }))).toBe(false);
    expect(isUnread(row({ type: EngagementType.EMAIL_IN, meta: { unread: true } }))).toBe(true);
  });
});

describe("toThreadMessage", () => {
  it("takes the email subject and WhatsApp title from meta", () => {
    const email = toThreadMessage(
      row({
        type: EngagementType.EMAIL_OUT,
        title: "Email: Proposal",
        meta: { subject: "Proposal" },
      }),
    );
    expect(email).toMatchObject({ channel: "email", direction: "out", subject: "Proposal" });
    const wa = toThreadMessage(
      row({ type: EngagementType.WHATSAPP, meta: { title: "DC tour", direction: "OUT" } }),
    );
    expect(wa).toMatchObject({ channel: "whatsapp", subject: "DC tour", body: "Hello" });
  });

  it("an older email event without a subject in meta shows its title as the subject", () => {
    const m = toThreadMessage(
      row({
        type: EngagementType.EMAIL_IN,
        title: "Replied to the proposal email",
        body: null,
        meta: null,
      }),
    );
    expect(m).toMatchObject({
      direction: "in",
      subject: "Replied to the proposal email",
      body: "",
    });
  });

  it("an SMS without a body shows its title, and a failed send keeps its reason", () => {
    const m = toThreadMessage(
      row({ body: null, meta: { direction: "OUT", status: "FAILED", error: "Invalid number" } }),
    );
    expect(m).toMatchObject({
      body: "SMS to Mutale Banda",
      status: "FAILED",
      error: "Invalid number",
    });
  });

  it("marks a sent message that started as a Brutus draft, with its sources (E16-03)", () => {
    const m = toThreadMessage(
      row({
        meta: {
          direction: "OUT",
          brutusDraft: true,
          sources: [
            { label: "Fibre: Price", detail: "Price list", href: "/products?open=FIB" },
            { label: "Off-site", detail: "x", href: "https://example.com" },
            "junk",
          ],
        },
      }),
    );
    expect(m).toMatchObject({
      brutusDraft: true,
      sources: [{ label: "Fibre: Price", detail: "Price list", href: "/products?open=FIB" }],
    });
    expect(toThreadMessage(row({ meta: { direction: "OUT" } }))).toMatchObject({
      brutusDraft: false,
      sources: [],
    });
    // What a customer sent is never a draft of ours.
    expect(
      toThreadMessage(row({ meta: { direction: "IN", brutusDraft: true } }))?.brutusDraft,
    ).toBe(false);
  });

  it("is null for an event that is not a message", () => {
    expect(toThreadMessage(row({ type: EngagementType.MEETING }))).toBeNull();
  });
});

describe("previewOf", () => {
  it('starts what we sent with "You: " and prefers the subject', () => {
    expect(previewOf({ direction: "out", subject: null, body: "Hi  there\nMutale" })).toBe(
      "You: Hi there Mutale",
    );
    expect(previewOf({ direction: "in", subject: "Re: Demo", body: "Friday works" })).toBe(
      "Re: Demo",
    );
  });
});

describe("which channels a contact can receive", () => {
  it("SMS and WhatsApp need a phone, email an email address", () => {
    expect(channelsFor({ phone: "+260971234567", email: null })).toEqual({
      sms: true,
      whatsapp: true,
      email: false,
    });
    expect(channelsFor({ phone: " ", email: "a@b.zm" })).toEqual({
      sms: false,
      whatsapp: false,
      email: true,
    });
  });

  it("says why a channel is off", () => {
    expect(unavailableReason({ sms: false, whatsapp: false, email: true })).toBe(
      "No phone on file: SMS and WhatsApp are off.",
    );
    expect(unavailableReason({ sms: true, whatsapp: true, email: false })).toBe(
      "No email on file: Email is off.",
    );
    expect(unavailableReason({ sms: false, whatsapp: false, email: false })).toMatch(
      /No phone or email/,
    );
    expect(unavailableReason({ sms: true, whatsapp: true, email: true })).toBeNull();
  });

  it("the composer starts on the last channel used if the contact can still receive it", () => {
    const all = { sms: true, whatsapp: true, email: true };
    expect(defaultChannel(all, "email")).toBe("email");
    expect(defaultChannel(all, null)).toBe("whatsapp");
    expect(defaultChannel({ sms: false, whatsapp: false, email: true }, "sms")).toBe("email");
    expect(defaultChannel({ sms: false, whatsapp: false, email: false }, "sms")).toBeNull();
  });
});

describe("SMS counter", () => {
  it("one part up to 160 characters, then parts of 153", () => {
    expect(smsParts(0)).toEqual({ length: 0, parts: 1, limit: 160 });
    expect(smsParts(160)).toEqual({ length: 160, parts: 1, limit: 160 });
    expect(smsParts(161)).toEqual({ length: 161, parts: 2, limit: 306 });
    expect(smsParts(307)).toEqual({ length: 307, parts: 3, limit: 459 });
    expect(smsCounter(34)).toBe("34 / 160");
    expect(smsCounter(170)).toBe("170 / 306 · 2 SMS");
  });
});

describe("outboundTitle", () => {
  it("names the channel and contact, and an email by its subject", () => {
    expect(outboundTitle("sms", "Mutale Banda")).toBe("SMS to Mutale Banda");
    expect(outboundTitle("whatsapp", "Mutale Banda")).toBe("WhatsApp to Mutale Banda");
    expect(outboundTitle("email", "Mutale Banda", "Proposal")).toBe("Email: Proposal");
    expect(outboundTitle("email", "Mutale Banda", null)).toBe("Email to Mutale Banda");
  });
});

describe("buildConversations", () => {
  const contacts = new Map([
    ["c1", { name: "Mutale Banda", accountId: "a1", accountName: "Kafue Valley Foods" }],
    ["c2", { name: "Chanda Mwila", accountId: "a2", accountName: "Lusaka Freight Lines" }],
  ]);
  const rows: MessageEventRow[] = [
    row({ id: "1", contactId: "c1", occurredAt: at("2026-12-01T09:00:00Z") }),
    row({
      id: "2",
      contactId: "c1",
      type: EngagementType.WHATSAPP,
      body: "Thanks, see you then",
      meta: { direction: "IN", unread: true },
      occurredAt: at("2026-12-02T09:40:00Z"),
    }),
    row({ id: "3", contactId: "c2", occurredAt: at("2026-12-02T10:00:00Z") }),
    row({ id: "4", contactId: null, occurredAt: at("2026-12-02T11:00:00Z") }),
    row({ id: "5", contactId: "gone", occurredAt: at("2026-12-02T12:00:00Z") }),
    row({
      id: "6",
      contactId: "c2",
      type: EngagementType.MEETING,
      occurredAt: at("2026-12-02T13:00:00Z"),
    }),
  ];

  it("gives one row per known contact, newest conversation first, with its last message", () => {
    const list = buildConversations(rows, contacts);
    expect(list.map((r) => r.contactId)).toEqual(["c2", "c1"]);
    expect(list[1]).toMatchObject({
      name: "Mutale Banda",
      accountName: "Kafue Valley Foods",
      lastChannel: "whatsapp",
      lastDirection: "in",
      preview: "Thanks, see you then",
      unread: true,
    });
    expect(list[1]!.channels.sort()).toEqual(["sms", "whatsapp"]);
    expect(list[0]).toMatchObject({ unread: false, preview: "You: Hello" });
  });

  it("knows when the customer's unanswered message arrived (E14-09)", () => {
    const list = buildConversations(rows, contacts);
    // c1: we wrote on the 1st, they answered on the 2nd and nobody has replied.
    expect(list[1]!.waitingSince).toEqual(at("2026-12-02T09:40:00Z"));
    // c2: we spoke last.
    expect(list[0]!.waitingSince).toBeNull();
    const more = buildConversations(
      [
        ...rows,
        row({
          id: "7",
          contactId: "c1",
          body: "Are you there?",
          meta: { direction: "IN" },
          occurredAt: at("2026-12-02T11:00:00Z"),
        }),
        row({
          id: "8",
          contactId: "c2",
          body: "Hello?",
          meta: { direction: "IN" },
          occurredAt: at("2026-12-01T08:00:00Z"),
        }),
      ],
      contacts,
    );
    // A second message from them does not restart the wait; one we already answered is over.
    expect(more.find((r) => r.contactId === "c1")!.waitingSince).toEqual(
      at("2026-12-02T09:40:00Z"),
    );
    expect(more.find((r) => r.contactId === "c2")!.waitingSince).toBeNull();
  });

  it("filters by search, channel and unread, and the filters combine", () => {
    const list = buildConversations(rows, contacts);
    const all = { q: "", channel: "all" as const, unread: false };
    expect(filterConversations(list, { ...all, q: "freight" }).map((r) => r.contactId)).toEqual([
      "c2",
    ]);
    expect(
      filterConversations(list, { ...all, channel: "whatsapp" }).map((r) => r.contactId),
    ).toEqual(["c1"]);
    expect(filterConversations(list, { ...all, unread: true }).map((r) => r.contactId)).toEqual([
      "c1",
    ]);
    expect(
      filterConversations(list, { ...all, channel: "sms", unread: true, q: "chanda" }),
    ).toEqual([]);
  });
});

describe("delivery and read state in meta", () => {
  it("a resend that worked records the new id and clears the old error", () => {
    expect(
      withDelivery(
        { status: "FAILED", error: "Timeout", messageId: "old", to: "+260" },
        {
          status: "QUEUED",
          messageId: "new",
        },
      ),
    ).toEqual({ status: "QUEUED", messageId: "new", to: "+260" });
  });

  it("a failed send keeps its reason", () => {
    expect(withDelivery(null, { status: "FAILED", error: "Refused" })).toEqual({
      status: "FAILED",
      error: "Refused",
    });
  });

  it("opening a conversation clears unread and keeps the rest", () => {
    expect(markedRead({ unread: true, from: "+260" })).toEqual({ unread: false, from: "+260" });
  });

  it("only an outbound message can be sent again", () => {
    expect(
      resendContent(
        row({ type: EngagementType.WHATSAPP, meta: { direction: "OUT", title: "Hi" } }),
      ),
    ).toEqual({ channel: "whatsapp", subject: "Hi", body: "Hello" });
    expect(resendContent(row({ meta: { direction: "IN" } }))).toBeNull();
  });
});

describe("input schemas", () => {
  it("email needs a subject and WhatsApp a title; an empty message is refused", () => {
    expect(
      sendMessageSchema.safeParse({ channel: "email", contactId: "c1", body: "Hi" }).success,
    ).toBe(false);
    expect(
      sendMessageSchema.safeParse({ channel: "whatsapp", contactId: "c1", body: "Hi" }).success,
    ).toBe(false);
    expect(
      sendMessageSchema.safeParse({ channel: "sms", contactId: "c1", body: "   " }).success,
    ).toBe(false);
    expect(
      sendMessageSchema.safeParse({
        channel: "whatsapp",
        contactId: "c1",
        title: "DC tour",
        body: "Hi",
      }).success,
    ).toBe(true);
  });

  it("an SMS is at most three parts (480 characters)", () => {
    const ok = sendMessageSchema.safeParse({
      channel: "sms",
      contactId: "c1",
      body: "x".repeat(480),
    });
    const tooLong = sendMessageSchema.safeParse({
      channel: "sms",
      contactId: "c1",
      body: "x".repeat(481),
    });
    expect(ok.success).toBe(true);
    expect(tooLong.success).toBe(false);
  });

  it("page params fall back to defaults on anything unexpected", () => {
    expect(messagesParamsSchema.parse({})).toEqual({
      q: "",
      channel: "all",
      unread: false,
      c: null,
    });
    expect(messagesParamsSchema.parse({ channel: "fax", unread: "yes", c: "" })).toEqual({
      q: "",
      channel: "all",
      unread: false,
      c: null,
    });
    expect(
      messagesParamsSchema.parse({ q: " kafue ", channel: "whatsapp", unread: "1", c: "c1" }),
    ).toEqual({
      q: "kafue",
      channel: "whatsapp",
      unread: true,
      c: "c1",
    });
  });
});

describe("scoring", () => {
  it("WhatsApp adds no engagement points (scoring spec lists only tours, demos, events, meetings and email replies)", () => {
    expect(ENGAGEMENT_WEIGHTS.WHATSAPP).toBe(0);
  });
});

describe("addMessageContactSchema", () => {
  const base = { accountId: "a1", firstName: "Chipo", lastName: "Lungu" };
  it("needs a phone or an email, and names the phone field when both are missing", () => {
    const r = addMessageContactSchema.safeParse(base);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]).toMatchObject({
      path: ["phone"],
      message: "Add a phone or an email, so there is a way to message them.",
    });
    expect(addMessageContactSchema.safeParse({ ...base, phone: "0971234567" }).success).toBe(true);
    expect(addMessageContactSchema.safeParse({ ...base, email: "c@kafue.test" }).success).toBe(
      true,
    );
  });
  it("needs an account and both names", () => {
    expect(addMessageContactSchema.safeParse({ ...base, accountId: " ", phone: "1" }).success).toBe(
      false,
    );
    expect(addMessageContactSchema.safeParse({ ...base, lastName: "", phone: "1" }).success).toBe(
      false,
    );
  });
});

describe("leadDraftGoal (Leads drawer, Reach out)", () => {
  it("says hello to a new lead and names the company and where they came from", () => {
    const g = leadDraftGoal({ status: "NEW", company: "Kalulu Freight", source: "Website form" });
    expect(g).toMatch(/new enquiry at Kalulu Freight/);
    expect(g).toContain("Website form");
  });
  it("follows up a contacted lead and checks in with a nurtured one", () => {
    expect(leadDraftGoal({ status: "CONTACTED", company: "", source: null })).toMatch(/follow-up/);
    expect(leadDraftGoal({ status: "NURTURE", company: "", source: null })).toMatch(/check-in/);
  });
  it("stays within the draft's 300 characters", () => {
    const g = leadDraftGoal({ status: "NEW", company: "x".repeat(500), source: "y".repeat(500) });
    expect(g.length).toBeLessThanOrEqual(300);
  });
});
