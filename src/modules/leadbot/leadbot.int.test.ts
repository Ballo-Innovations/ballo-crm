import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { NarrativeDeps, Transport } from "@/lib/narrative-client";
import type { ConversationDeps } from "@/modules/integrations/conversation";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { savePublicPage } from "@/modules/publicpages/mutations";
import { DEFAULT_FIELDS } from "@/modules/publicpages/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runLeadBot, saveBotSettings, setAgentKillSwitch, type BotDeps } from "./mutations";
import { agentStats, getBotAdminView } from "./queries";
import { WORDS, readMark } from "./service";

// E13-16 and E16-04 against a real database and the mock adapters. A whole qualify conversation
// through intake; a scripted agent conversation to a booking and to a hand-over; the kill
// switch, the do-not-contact list, a rep's reply and a failed send; and two organisations that
// never see each other. No test calls Brutus.
const TAG = `lb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// Monday 7 December 2026, 08:00 in Lusaka.
const NOW = new Date("2026-12-07T06:00:00Z");
const FIBRE = `${TAG} Metro Fibre`;
const phone = () => `+26097${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let outsider: SessionUser;

const sent: HttpRequest[] = [];
let failing = false;
const http: HttpClient = async (req) => {
  sent.push(req);
  if (failing) return { status: 500, body: { error: "down" } };
  return { status: 200, body: { id: `${TAG}-${sent.length}`, status: "QUEUED" } };
};
const registry = {
  http,
  config: {
    mode: "mock" as const,
    integrationsUrl: "http://mock.test",
    balloads: { appEnv: "local" as const },
  },
};
const conversation: ConversationDeps = {
  http,
  mode: "mock",
  integrationsUrl: "http://mock.test",
  registry,
};

const NO_KEY: Partial<NarrativeDeps> = {
  env: { url: undefined, apiKey: undefined },
  warn: () => undefined,
};
function brutus(text: string): Partial<NarrativeDeps> {
  const transport: Transport = async () => ({
    status: 200,
    body: { success: true, data: { text }, metadata: { model: "fake" } },
  });
  return {
    env: { url: "https://brutus.test", apiKey: "fake-key" },
    transport,
    warn: () => undefined,
  };
}

const say = (
  leadId: string,
  body: string,
  deps: BotDeps = { conversation, narrative: NO_KEY },
  organisationId = org.id,
) => runLeadBot(organisationId, leadId, { channel: "WHATSAPP", body, at: NOW }, deps, NOW);

async function newLead(name: string, ownerId: string | null = rep.id) {
  const lead = await org.db.lead.create({
    data: {
      company: `${TAG} ${name}`,
      contactName: name,
      phone: phone(),
      channel: "WHATSAPP",
      ownerId,
    },
  });
  return lead.id;
}

const outbound = (leadId: string) =>
  org.db.leadMessage.findMany({
    where: { leadId, direction: "OUT" },
    orderBy: { sentAt: "asc" },
  });
const lastOut = async (leadId: string) => (await outbound(leadId)).at(-1)!;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  rep = await org.user("rep", "REP");
  outsider = await other.user("adm", "ADMIN");

  await org.db.product.create({
    data: {
      code: "MF",
      name: FIBRE,
      category: "Connectivity",
      listPrice: 36_000_00,
      summary: "A fibre line into the building.",
      sla: "99.5% uptime a month, with a fault fixed within 8 hours.",
    },
  });
  await org.db.productFaq.create({
    data: {
      productCode: "MF",
      position: 0,
      question: "How long does installation take?",
      answer: "About 21 working days after the site survey.",
    },
  });
  await savePublicPage(admin, {
    kind: "BOOKING",
    slug: "meet-us",
    title: "Meet the team",
    fields: DEFAULT_FIELDS,
    consentText: "",
    thankYou: "Thanks.",
    minutes: 60,
    ownerIds: [rep.id],
    weekdays: [1],
    startMinute: 9 * 60,
    endMinute: 11 * 60,
  });
}, 120_000);

afterAll(async () => {
  await org?.remove();
  await other?.remove();
});

describe("settings", () => {
  it("lets an admin switch a source's bot on, audited, and refuses a rep", async () => {
    expect((await caught(saveBotSettings(rep, { sourceKey: "sms", mode: "qualify" }))).code).toBe(
      "FORBIDDEN",
    );
    expect(await saveBotSettings(admin, { sourceKey: "sms", mode: "qualify" })).toEqual({
      mode: "qualify",
      greeting: "",
    });
    await saveBotSettings(admin, { sourceKey: "whatsapp", mode: "agent", greeting: "" });
    const source = await org.db.leadSource.findFirstOrThrow({ where: { key: "sms" } });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "LeadSource", entityId: source.id, action: "UPDATE" },
    });
    expect(audit).not.toBeNull();

    const view = await getBotAdminView(admin, NOW);
    expect(view.sources.find((s) => s.sourceKey === "sms")?.mode).toBe("qualify");
    expect(view.sources.find((s) => s.sourceKey === "whatsapp")?.mode).toBe("agent");
    expect(view.sources.find((s) => s.sourceKey === "email")?.mode).toBe("off");
    expect((await caught(getBotAdminView(rep, NOW))).code).toBe("FORBIDDEN");
  });

  it("refuses an unknown source and a placeholder it cannot fill", async () => {
    expect(
      (await caught(saveBotSettings(admin, { sourceKey: "tenders", mode: "qualify" }))).code,
    ).toBe("VALIDATION");
    const err = await caught(
      saveBotSettings(admin, { sourceKey: "sms", mode: "qualify", greeting: "Hi {name}" }),
    );
    expect(err.fields).toEqual({ greeting: "Only {organisation} can be used as a placeholder." });
  });
});

describe("the three questions, through intake (E13-16)", () => {
  const from = phone();
  let leadId = "";
  const text = (message: string, n: number) =>
    ingestLead(
      { channel: "SMS", channelRef: `${TAG}-q-${n}`, phone: from, message },
      { actor: null, organisationId: org.id, now: new Date(), sendDeps: registry },
    );

  it("sends the first reply with the first question, and stamps the first touch", async () => {
    sent.length = 0;
    const out = await text("Hello, we need internet at our farm office", 1);
    expect(out.kind).toBe("CREATED");
    leadId = out.kind === "CREATED" ? out.leadId : "";

    const messages = await outbound(leadId);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ channel: "SMS", automated: true, sentById: null });
    expect(messages[0]!.body).toContain("I am an automated assistant");
    const { name } = await org.db.organisation.findFirstOrThrow({
      where: { id: org.id },
      select: { name: true },
    });
    expect(messages[0]!.body).toContain(name);
    expect(messages[0]!.body).toContain("Which company or organisation are you with?");
    expect(readMark(messages[0]!.meta)).toMatchObject({ asked: "company", closed: false });
    expect(sent.filter((r) => new URL(r.url).pathname === "/sms")).toHaveLength(1);
    const lead = await org.db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead.firstTouchAt).not.toBeNull();
  });

  it("asks one question at a time and keeps each answer on the lead", async () => {
    expect(await text("Kafue Farms Ltd", 2)).toEqual({ kind: "MERGED", leadId });
    expect((await lastOut(leadId)).body).toBe("Which town or area are you in?");
    await text("Kafue", 3);
    expect((await lastOut(leadId)).body).toBe("Which service do you need?");
    await text("Fibre for the office", 4);
    const done = await lastOut(leadId);
    expect(done.body).toContain("a person will follow up with you shortly");
    expect(readMark(done.meta)).toMatchObject({ asked: null, closed: true });

    const lead = await org.db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead.company).toBe("Kafue Farms Ltd");
    expect(lead.notes).toContain("Service needed: Fibre for the office");
    expect(lead.enrichment).toMatchObject({
      statedCompany: { value: "Kafue Farms Ltd", quote: "Kafue Farms Ltd" },
      town: { value: "Kafue" },
      serviceNeeded: { value: "Fibre for the office" },
    });
    expect(
      await org.db.auditLog.count({
        where: { entity: "Lead", entityId: leadId, action: "UPDATE" },
      }),
    ).toBeGreaterThanOrEqual(3);
  });

  it("says nothing more once the flow is finished", async () => {
    const before = (await outbound(leadId)).length;
    await text("Thank you", 5);
    expect(await outbound(leadId)).toHaveLength(before);
  });

  it("keeps the lead when the reply cannot be sent", async () => {
    failing = true;
    try {
      const out = await ingestLead(
        {
          channel: "SMS",
          channelRef: `${TAG}-fail-1`,
          phone: phone(),
          message: "Hello, please tell me about your internet",
        },
        { actor: null, organisationId: org.id, now: new Date(), sendDeps: registry },
      );
      expect(out.kind).toBe("CREATED");
      const id = out.kind === "CREATED" ? out.leadId : "";
      const lead = await org.db.lead.findUniqueOrThrow({ where: { id } });
      expect(lead.firstTouchAt).toBeNull();
    } finally {
      failing = false;
    }
  });
});

describe("the agent (E16-04)", () => {
  let booked = "";

  it("answers a product question from the knowledge base, says it is automated, and cites it", async () => {
    booked = await newLead("Mwila Banda");
    const out = await say(booked, `How long does installation take for ${FIBRE}?`);
    expect(out).toMatchObject({ replied: true, move: "ANSWER", sent: true, handover: null });

    const message = await lastOut(booked);
    expect(message.automated).toBe(true);
    expect(message.body).toContain("I am an automated assistant");
    expect(message.body).toContain("21 working days");
    // The flow carries on under the answer.
    expect(message.body).toContain("Which company or organisation are you with?");
    const meta = message.meta as { sources?: { label: string; href: string }[] };
    expect(meta.sources?.length).toBeGreaterThan(0);
    expect(meta.sources?.every((s) => s.href.startsWith("/"))).toBe(true);
    expect(readMark(message.meta)).toMatchObject({ asked: "company" });
  });

  it("drops a reply from Brutus that adds a discount the passages do not have", async () => {
    const id = await newLead("Chanda Zulu");
    await say(id, `What is the uptime on ${FIBRE} and how long is the installation?`, {
      conversation,
      narrative: brutus(
        "Installation takes about 21 working days. We can also give you a 15% discount this month.",
      ),
    });
    const message = await lastOut(id);
    expect(message.body).not.toContain("15%");
    expect(message.body).toContain("I am an automated assistant");
  });

  it("qualifies the lead and offers the owner's free times", async () => {
    await say(booked, "Chilanga Millers");
    expect((await lastOut(booked)).body).toBe("Which town or area are you in?");
    await say(booked, "Chilanga");
    const out = await say(booked, "A fibre line for the mill");
    expect(out).toMatchObject({ replied: true, move: "QUALIFY", handover: null });
    const offer = await lastOut(booked);
    expect(offer.body).toContain("Reply with the number of the time that suits you");
    expect(offer.body).toContain("\n1. ");
    expect(offer.body).toContain("\n2. ");
    const mark = readMark(offer.meta)!;
    expect(mark.asked).toBe("slots");
    expect(mark.slots[0]).toEqual({ startsAt: "2026-12-07T07:00:00.000Z", hostId: rep.id });
  });

  it("books the time the person picks and hands the lead over with a summary", async () => {
    const out = await say(booked, "1");
    expect(out).toMatchObject({ replied: true, move: "BOOK", sent: true, handover: "BOOKED" });
    expect((await lastOut(booked)).body).toContain("You are booked for");

    const booking = await org.db.booking.findFirstOrThrow({ where: { leadId: booked } });
    expect(booking).toMatchObject({
      hostId: rep.id,
      status: "CONFIRMED",
      startsAt: new Date("2026-12-07T07:00:00.000Z"),
    });
    const handover = await org.db.agentHandover.findFirstOrThrow({ where: { leadId: booked } });
    expect(handover).toMatchObject({
      reason: "BOOKED",
      sourceKey: "whatsapp",
      bookingId: booking.id,
    });
    expect(handover.summary).toContain("Reason: Qualified and booked a meeting.");
    expect(handover.summary).toContain("Company: Chilanga Millers");
    expect(handover.summary).toContain("Town: Chilanga");
    expect(handover.summary).toContain("Meeting: ");
    const note = await org.db.notification.findFirst({
      where: { userId: rep.id, kind: "MEETING_BOOKED", href: `/leads?open=${booked}` },
    });
    expect(note).not.toBeNull();

    // Finished: nothing more goes out.
    expect(await say(booked, "Thanks")).toEqual({ replied: false, reason: "CLOSED" });
  });

  it("does not offer a time that has just been taken", async () => {
    const id = await newLead("Luyando Phiri");
    await say(id, "Hello");
    await say(id, "Monze Traders");
    await say(id, "Monze");
    await say(id, "Internet for the shop");
    const offered = readMark((await lastOut(id)).meta)!.slots;
    // 07:00 went to the lead above, so the first time offered is the next one.
    expect(offered[0]?.startsAt).toBe("2026-12-07T08:00:00.000Z");
    await org.db.booking.updateMany({
      where: { leadId: booked },
      data: { startsAt: new Date(offered[0]!.startsAt), endsAt: new Date("2026-12-07T09:00:00Z") },
    });
    const out = await say(id, "1");
    expect(out).toMatchObject({ move: "BOOK", handover: "QUALIFIED" });
    expect((await lastOut(id)).body).toBe(WORDS.slotTaken);
    expect(await org.db.booking.count({ where: { leadId: id } })).toBe(0);
  });

  it("hands over on a price beyond the list price, with what was asked and answered", async () => {
    const id = await newLead("Natasha Mumba");
    await say(id, "Hello");
    await say(id, "Mumba Logistics");
    const out = await say(id, "Can we get a discount for 20 sites?");
    expect(out).toMatchObject({ replied: true, move: "HANDOVER", handover: "PRICE" });

    const message = await lastOut(id);
    expect(message.body).toContain("I am an automated assistant and that needs a person");
    const handover = await org.db.agentHandover.findFirstOrThrow({ where: { leadId: id } });
    expect(handover.reason).toBe("PRICE");
    expect(handover.summary).toBe(
      [
        "Reason: Asked about price beyond the list price.",
        "Company: Mumba Logistics",
        "They asked:",
        "- Can we get a discount for 20 sites?",
        "Last message: Can we get a discount for 20 sites?",
      ].join("\n"),
    );
    const note = await org.db.notification.findFirst({
      where: { userId: rep.id, href: `/leads?open=${id}` },
    });
    expect(note?.title).toBe("Over to you: Natasha Mumba");
    expect(await say(id, "Hello?")).toEqual({ replied: false, reason: "CLOSED" });
  });

  it("hands over a complaint, a contract question and a request for a person", async () => {
    const cases = [
      ["My line has been down since Monday", "COMPLAINT"],
      ["What is the notice period if we cancel?", "CONTRACT"],
      ["Let me talk to a person please", "HUMAN_ASKED"],
    ] as const;
    for (const [body, reason] of cases) {
      const id = await newLead(`Case ${reason}`);
      expect(await say(id, body), reason).toMatchObject({ move: "HANDOVER", handover: reason });
      expect((await org.db.agentHandover.findFirstOrThrow({ where: { leadId: id } })).reason).toBe(
        reason,
      );
    }
  });

  it("does not guess at what the knowledge base does not cover: it notes the question and hands over", async () => {
    const id = await newLead("Bupe Tembo");
    await say(id, "Do you sell satellite phones?");
    const first = await lastOut(id);
    expect(first.body).toContain("I am an automated assistant");
    expect(first.body).not.toMatch(/K\d/);
    const gap = await org.db.knowledgeGap.findFirst({ where: { leadId: id } });
    expect(gap).toMatchObject({ channel: "whatsapp", askedById: null });

    await say(id, "Do you sell solar geysers?");
    const handover = await org.db.agentHandover.findFirst({ where: { leadId: id } });
    expect(["NO_SOURCE", "UNGROUNDED"]).toContain(handover?.reason);
    expect(await say(id, "Anyone there?")).toEqual({ replied: false, reason: "CLOSED" });
  });
});

describe("stop rules", () => {
  it("the kill switch stops every agent reply at once, and only an admin can set it", async () => {
    expect((await caught(setAgentKillSwitch(rep, { off: true }))).code).toBe("FORBIDDEN");
    expect(await setAgentKillSwitch(admin, { off: true })).toBe(true);
    try {
      const id = await newLead("Kill Switch");
      expect(await say(id, "Hello")).toEqual({ replied: false, reason: "KILLED" });
      expect(await outbound(id)).toHaveLength(0);
      expect((await getBotAdminView(admin, NOW)).agentOff).toBe(true);
      const audit = await org.db.auditLog.findFirst({
        where: { entity: "Organisation", entityId: org.id, action: "UPDATE" },
      });
      expect(audit).not.toBeNull();
    } finally {
      await setAgentKillSwitch(admin, { off: false });
    }
  });

  it("never writes to a person on the do-not-contact list", async () => {
    const id = await newLead("Do Not Contact");
    const lead = await org.db.lead.findUniqueOrThrow({ where: { id } });
    await org.db.doNotContact.create({ data: { kind: "PHONE", value: lead.phone! } });
    sent.length = 0;
    const out = await say(id, "Hello");
    expect(out).toMatchObject({ replied: true, sent: false });
    expect(sent).toHaveLength(0);
    expect(await outbound(id)).toHaveLength(0);
    expect((await org.db.lead.findUniqueOrThrow({ where: { id } })).firstTouchAt).toBeNull();
  });

  it("stops on STOP and once a rep has replied", async () => {
    const id = await newLead("Rep Replied");
    await say(id, "Hello");
    expect(await say(id, "STOP")).toEqual({ replied: false, reason: "STOP" });
    await org.db.leadMessage.create({
      data: { leadId: id, channel: "WHATSAPP", direction: "OUT", body: "Hi, Bwalya here." },
    });
    expect(await say(id, "Ndola Hardware")).toEqual({ replied: false, reason: "REP_REPLIED" });
  });

  it("does not greet the same person twice in a day, nor reply outside the channel's window", async () => {
    // Measured on the real clock: the first reply is stored at the moment it is sent.
    const real = new Date();
    const live = (leadId: string, body: string) =>
      runLeadBot(
        org.id,
        leadId,
        { channel: "WHATSAPP", body, at: real },
        { conversation, narrative: NO_KEY },
        real,
      );
    const first = await newLead("Twice A");
    await live(first, "Hello");
    const lead = await org.db.lead.findUniqueOrThrow({ where: { id: first } });
    const second = await org.db.lead.create({
      data: {
        company: `${TAG} Twice B`,
        contactName: "Twice B",
        phone: lead.phone,
        channel: "WHATSAPP",
      },
    });
    expect(await live(second.id, "Hello again")).toEqual({ replied: false, reason: "RECENT" });

    const late = await newLead("Late Reply");
    const out = await runLeadBot(
      org.id,
      late,
      { channel: "WHATSAPP", body: "Hello", at: new Date(NOW.getTime() - 25 * 3_600_000) },
      { conversation, narrative: NO_KEY },
      NOW,
    );
    expect(out).toEqual({ replied: false, reason: "WINDOW" });
  });

  it("says nothing on a source whose bot is off", async () => {
    const id = await newLead("Messenger Lead");
    const out = await runLeadBot(
      org.id,
      id,
      { channel: "FACEBOOK", body: "Hello", at: NOW },
      { conversation, narrative: NO_KEY },
      NOW,
    );
    expect(out).toEqual({ replied: false, reason: "OFF" });
  });
});

describe("two organisations", () => {
  it("another organisation's bot cannot reach this one's lead, and its counts are its own", async () => {
    const id = await newLead("Tenant Lead");
    expect(await say(id, "Hello", undefined, other.id)).toEqual({ replied: false, reason: "OFF" });
    await saveBotSettings(outsider, { sourceKey: "whatsapp", mode: "agent" });
    expect(await say(id, "Hello", undefined, other.id)).toEqual({
      replied: false,
      reason: "NO_LEAD",
    });
    expect(await outbound(id)).toHaveLength(0);
    expect(await agentStats(outsider, new Date())).toEqual([]);
    // Its own other sources are untouched.
    expect(
      (await getBotAdminView(outsider, NOW)).sources.find((s) => s.sourceKey === "sms")?.mode,
    ).toBe("off");
  });

  it("counts conversations handled, handed over and booked per source", async () => {
    const stats = await agentStats(admin, new Date());
    const whatsapp = stats.find((s) => s.sourceKey === "whatsapp")!;
    expect(whatsapp.label).toBe("WhatsApp");
    expect(whatsapp.booked).toBe(1);
    expect(whatsapp.handedOver).toBeGreaterThanOrEqual(5);
    expect(whatsapp.handled).toBeGreaterThanOrEqual(whatsapp.handedOver + whatsapp.booked);
    expect(stats.find((s) => s.sourceKey === "sms")?.handled).toBeGreaterThanOrEqual(1);
  });
});
