import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { NarrativeDeps, Transport } from "@/lib/narrative-client";
import { listGaps } from "@/modules/answers/queries";
import { sendMessage } from "@/modules/messages/mutations";
import { getThread } from "@/modules/messages/queries";
import type { HttpClient } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { draftReply } from "./queries";
import { HOLDING_REPLY, NOTE_HOLDING, NOTE_TEMPLATE } from "./service";

// E16-03 against a real database: the draft is written from the asker's own thread, record and
// knowledge base, a failed guard gives the template, the sent message carries the mark, and a
// person on the do-not-contact list is never drafted to. No test calls Brutus.
const TAG = `rd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PHONE = `+26096${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let rival: SessionUser;
let outsider: SessionUser;
let contactId = "";
let blockedId = "";
let rivalContactId = "";

const FIBRE = `${TAG} Metro Fibre`;

function brutus(text: string | null) {
  const calls: { body: unknown }[] = [];
  const transport: Transport = async ({ body }) => {
    calls.push({ body });
    if (text === null) return { status: 503, body: null };
    return { status: 200, body: { success: true, data: { text }, metadata: { model: "fake" } } };
  };
  const deps: Partial<NarrativeDeps> = {
    env: { url: "https://brutus.test", apiKey: "fake-key" },
    transport,
    warn: () => undefined,
  };
  return { deps, calls };
}

const NO_KEY: Partial<NarrativeDeps> = {
  env: { url: undefined, apiKey: undefined },
  warn: () => undefined,
};

const http: HttpClient = async (req) => {
  const path = new URL(req.url).pathname;
  if (path === "/sms" || path === "/whatsapp/send") {
    return { status: 200, body: { id: `${TAG}-${Math.random()}`, status: "QUEUED" } };
  }
  return { status: 200, body: { messageId: `${TAG}-${Math.random()}` } };
};
const SEND = {
  http,
  config: {
    mode: "mock" as const,
    integrationsUrl: "http://mock.test",
    balloads: { appEnv: "local" as const },
  },
};

async function inbound(contact: string, accountId: string, body: string, at: Date) {
  await org.db.engagementEvent.create({
    data: {
      accountId,
      contactId: contact,
      type: "WHATSAPP",
      title: "WhatsApp reply",
      body,
      occurredAt: at,
      meta: { direction: "IN", channel: "whatsapp" },
    },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  rep = await org.user("rep", "REP");
  rival = await org.user("rival", "REP");
  outsider = await other.user("adm", "ADMIN");

  await org.db.product.create({
    data: {
      code: "MF",
      name: FIBRE,
      category: "Connectivity",
      listPrice: 36_000_00,
      sla: "99.5% uptime a month, with a fault fixed within 8 hours.",
    },
  });
  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Fresh`, sector: "ENERGY", ownerId: rep.id },
  });
  await org.db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} Branch fibre`,
      amount: 36_000_00,
      weightedValue: 10_000_00,
      stage: "PROPOSE",
      ownerId: rep.id,
      closeDate: new Date("2027-01-20T00:00:00Z"),
      productCodes: ["MF"],
    },
  });
  const contact = await org.db.contact.create({
    data: { accountId: account.id, firstName: "Mutale", lastName: "Banda", phone: PHONE },
  });
  contactId = contact.id;
  await inbound(
    contactId,
    account.id,
    `What uptime does ${FIBRE} come with?`,
    new Date(Date.now() - 60_000),
  );

  const blocked = await org.db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Chanda",
      lastName: "Zulu",
      email: `${TAG}-stop@example.test`,
    },
  });
  blockedId = blocked.id;
  await org.db.doNotContact.create({
    data: { kind: "EMAIL", value: `${TAG}-stop@example.test`, origin: "STOP_REPLY" },
  });

  const rivalAccount = await org.db.account.create({
    data: { name: `${TAG} Hidden Co`, sector: "MINING", ownerId: rival.id },
  });
  rivalContactId = (
    await org.db.contact.create({
      data: { accountId: rivalAccount.id, firstName: "Hidden", lastName: "Person", phone: PHONE },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("draftReply", () => {
  it("returns Brutus's draft with the sources it was written from, and caches it", async () => {
    const fake = brutus(
      `Thanks Mutale. ${FIBRE} comes with 99.5% uptime a month, and a fault is fixed within 8 hours.`,
    );
    const draft = await draftReply(rep, { contactId, channel: "whatsapp" }, fake.deps);
    expect(draft).toMatchObject({ ai: true, note: null });
    expect(draft.body).toContain("99.5% uptime a month");
    expect(draft.subject).toBe(`Re: ${TAG} Branch fibre`.slice(0, 60));
    expect(draft.sources).toEqual([
      { label: `${FIBRE}: Service level`, detail: "Product sheet", href: "/products?open=MF" },
    ]);
    const prompt = JSON.stringify(fake.calls[0]!.body);
    expect(prompt).toContain("Propose stage");
    expect(prompt).toContain("99.5% uptime a month");

    const again = await draftReply(rep, { contactId, channel: "whatsapp" }, fake.deps);
    expect(again.body).toBe(draft.body);
    expect(fake.calls).toHaveLength(1);
    expect(await org.db.aiArtifact.count({ where: { kind: "THREAD_DRAFT" } })).toBe(1);
  });

  it("asks again when the rep wants another draft", async () => {
    const fake = brutus(`Thanks Mutale. ${FIBRE} has 99.5% uptime a month.`);
    const draft = await draftReply(
      rep,
      { contactId, channel: "whatsapp", regenerate: true },
      fake.deps,
    );
    expect(fake.calls).toHaveLength(1);
    expect(draft.body).toBe(`Thanks Mutale. ${FIBRE} has 99.5% uptime a month.`);
  });

  it("falls back to the holding reply, with a note, when the draft promises a discount", async () => {
    const fake = brutus("Thanks Mutale. We can give you a discount of 99.5% this month.");
    const draft = await draftReply(rep, { contactId, channel: "sms", regenerate: true }, fake.deps);
    expect(fake.calls).toHaveLength(1);
    expect(draft).toEqual({
      subject: null,
      body: HOLDING_REPLY,
      ai: false,
      note: NOTE_HOLDING,
      sources: [],
    });
  });

  it("falls back to the best matching approved template when Brutus cannot be used", async () => {
    await org.db.messageTemplate.createMany({
      data: [
        {
          name: `${TAG} Proposal follow up`,
          channel: "SMS",
          body: "Hi {{contact_first_name}}, did the proposal answer your questions?",
          stageKey: "PROPOSE",
        },
        { name: `${TAG} Any stage`, channel: "SMS", body: "Hi, just checking in." },
        {
          name: `${TAG} Not approved`,
          channel: "SMS",
          body: "Draft wording.",
          stageKey: "PROPOSE",
          approval: "DRAFT",
        },
      ],
    });
    for (const deps of [NO_KEY, brutus(null).deps]) {
      const draft = await draftReply(rep, { contactId, channel: "sms", regenerate: true }, deps);
      expect(draft).toEqual({
        subject: null,
        body: "Hi Mutale, did the proposal answer your questions?",
        ai: false,
        note: NOTE_TEMPLATE(`${TAG} Proposal follow up`),
        sources: [],
      });
    }
  });

  it("notes a product question the knowledge base cannot answer", async () => {
    const account = await org.db.contact.findFirstOrThrow({
      where: { id: contactId },
      select: { accountId: true },
    });
    const question = `What are the prerequisites for ${FIBRE}?`;
    await inbound(contactId, account.accountId, question, new Date());
    await draftReply(rep, { contactId, channel: "sms", regenerate: true }, NO_KEY);
    const gap = (await listGaps(admin)).open.find((g) => g.question === question);
    expect(gap).toMatchObject({ channel: "draft", askedBy: rep.name });
  });

  it("is refused for a person on the do-not-contact list, with no call", async () => {
    const fake = brutus("Hello Chanda.");
    const err = await caught(
      draftReply(rep, { contactId: blockedId, channel: "email" }, fake.deps),
    );
    expect(err.code).toBe("FORBIDDEN");
    expect(err.message).toContain("do-not-contact list");
    expect(fake.calls).toHaveLength(0);
    expect((await getThread(rep, blockedId))?.canDraft).toBe(false);
    expect((await getThread(rep, contactId))?.canDraft).toBe(true);
  });

  it("is refused for a conversation the user cannot see, and for another organisation", async () => {
    expect(
      (await caught(draftReply(rep, { contactId: rivalContactId, channel: "sms" }, NO_KEY))).code,
    ).toBe("NOT_FOUND");
    expect((await caught(draftReply(outsider, { contactId, channel: "sms" }, NO_KEY))).code).toBe(
      "NOT_FOUND",
    );
  });

  it("never sends: only a person pressing Send stores a message, marked as drafted", async () => {
    const before = await org.db.engagementEvent.count({ where: { contactId } });
    const fake = brutus("Thanks Mutale. Let me check that and come back to you.");
    const draft = await draftReply(
      rep,
      { contactId, channel: "whatsapp", regenerate: true },
      fake.deps,
    );
    expect(draft.ai).toBe(true);
    expect(await org.db.engagementEvent.count({ where: { contactId } })).toBe(before);
    const sources = [
      { label: `${FIBRE}: Service level`, detail: "Product sheet", href: "/products?open=MF" },
    ];

    const sent = await sendMessage(
      rep,
      {
        channel: "whatsapp",
        contactId,
        title: draft.subject ?? "Reply",
        body: `${draft.body} Edited by me.`,
        brutusDraft: true,
        sources,
      },
      SEND,
    );
    const thread = await getThread(rep, contactId);
    const message = thread!.messages.find((m) => m.id === sent.eventId);
    expect(message).toMatchObject({ direction: "out", brutusDraft: true, sources });

    const plain = await sendMessage(
      rep,
      { channel: "sms", contactId, body: "Typed by hand." },
      SEND,
    );
    expect(
      (await getThread(rep, contactId))!.messages.find((m) => m.id === plain.eventId),
    ).toMatchObject({ brutusDraft: false, sources: [] });
  });
});
