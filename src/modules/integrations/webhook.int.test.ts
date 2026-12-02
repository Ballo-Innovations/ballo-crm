import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";

import { signWebhookBody } from "./service";
import { handleBalloAdsWebhook } from "./webhook";
import { prismaWebhookStore } from "./webhook-store";

// E9-08 against a real database: the BalloAds webhook with the real Prisma store and log writer.
// Bodies use the format the mock-integrations service posts (our assumed BalloAds format).
const TAG = `bw${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const SECRET = `${TAG}-secret`;
// A phone no other test uses: +260 97 then seven digits from the clock.
const PHONE = `+26097${String(Date.now()).slice(-7)}`;
const MESSAGE_ID = `sms_${TAG}`;
let ownerId: string;
let accountId: string;
let contactId: string;
let outboundEventId: string;

function post(body: unknown, signed = true) {
  const rawBody = JSON.stringify(body);
  return handleBalloAdsWebhook(
    { rawBody, signature: signed ? `sha256=${signWebhookBody(rawBody, SECRET)}` : null },
    { secret: SECRET, store: prismaWebhookStore },
  );
}

const countRows = async () => ({
  logs: await db.integrationLog.count(),
  events: await db.engagementEvent.count(),
});

/** IN log rows whose payload mentions `text`. */
async function inboundLogsWith(text: string) {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "IntegrationLog" WHERE direction = 'IN' AND payload::text LIKE ${`%${text}%`}`;
  return db.integrationLog.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
}

beforeAll(async () => {
  ownerId = (
    await db.user.create({
      data: { email: `${TAG}@test.local`, name: TAG, password: "x", role: "REP" },
    })
  ).id;
  accountId = (
    await db.account.create({ data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId } })
  ).id;
  contactId = (
    await db.contact.create({
      data: {
        accountId,
        firstName: "Ruth",
        lastName: "Phiri",
        phone: PHONE,
        email: `${TAG}.ruth@kafue.zm`,
      },
    })
  ).id;
  outboundEventId = (
    await db.engagementEvent.create({
      data: {
        accountId,
        contactId,
        type: "SMS",
        title: "SMS sent",
        meta: { messageId: MESSAGE_ID, provider: "balloads", status: "QUEUED" },
      },
    })
  ).id;
  await db.integrationLog.create({
    data: {
      adapter: "SMS",
      direction: "OUT",
      status: "OK",
      payload: { op: "send", provider: "balloads", messageId: MESSAGE_ID },
    },
  });
});

afterAll(async () => {
  await db.$executeRaw`DELETE FROM "IntegrationLog" WHERE payload::text LIKE ${`%${TAG}%`}`;
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: ownerId } });
});

describe("POST /api/v1/webhooks/balloads", () => {
  it("an unsigned or badly signed request returns 401 and writes nothing", async () => {
    const before = await countRows();
    const reply = { event: "sms.reply", from: PHONE, message: `${TAG} hi` };

    expect((await post(reply, false)).status).toBe(401);
    const rawBody = JSON.stringify(reply);
    const forged = await handleBalloAdsWebhook(
      { rawBody, signature: `sha256=${signWebhookBody(rawBody, "wrong-secret")}` },
      { secret: SECRET, store: prismaWebhookStore },
    );
    expect(forged.status).toBe(401);
    expect(await countRows()).toEqual(before);
  });

  it("a delivery receipt updates the message status and writes an IN log row", async () => {
    const res = await post({
      event: "sms.status",
      id: MESSAGE_ID,
      status: "SENT",
      recipients: [PHONE],
      occurredAt: "2026-11-30T08:00:00.000Z",
    });
    expect(res.status).toBe(200);

    const event = await db.engagementEvent.findUniqueOrThrow({ where: { id: outboundEventId } });
    expect(event.meta).toMatchObject({
      messageId: MESSAGE_ID,
      status: "SENT",
      providerStatus: "SENT",
      statusAt: "2026-11-30T08:00:00.000Z",
    });
    const out = await db.integrationLog.findFirstOrThrow({
      where: { direction: "OUT", payload: { path: ["messageId"], equals: MESSAGE_ID } },
    });
    expect(out.payload).toMatchObject({ deliveryStatus: { status: "SENT" } });
    const inbound = await inboundLogsWith(MESSAGE_ID);
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({ adapter: "SMS", direction: "IN", status: "OK" });
  });

  it("an SMS reply becomes an SMS EngagementEvent on the matching contact's account", async () => {
    const reply = {
      event: "sms.reply",
      id: `${TAG}-evt1`,
      from: `0${PHONE.slice(4)}`, // the same number in local form
      message: `${TAG} yes please`,
    };
    expect((await post(reply)).status).toBe(200);

    const events = await db.engagementEvent.findMany({
      where: { accountId, body: `${TAG} yes please` },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "SMS", contactId, title: "SMS reply" });
    expect(await inboundLogsWith(`${TAG}-evt1`)).toHaveLength(1);

    // A redelivery of the same event creates no second event but is still logged.
    expect((await post(reply)).status).toBe(200);
    expect(
      await db.engagementEvent.count({ where: { accountId, body: `${TAG} yes please` } }),
    ).toBe(1);
    expect(await inboundLogsWith(`${TAG}-evt1`)).toHaveLength(2);
  });

  it("an email reply matches the contact by email, case-insensitively, as EMAIL_IN", async () => {
    const res = await post({
      event: "email.reply",
      from: `${TAG}.RUTH@Kafue.zm`,
      subject: "Re: proposal",
      message: `${TAG} email body`,
    });
    expect(res.status).toBe(200);
    const event = await db.engagementEvent.findFirstOrThrow({
      where: { accountId, body: `${TAG} email body` },
    });
    expect(event).toMatchObject({
      type: "EMAIL_IN",
      contactId,
      title: "Email reply: Re: proposal",
    });
  });

  it("a reply from an unknown sender is logged but creates no event", async () => {
    const before = await db.engagementEvent.count();
    const res = await post({
      event: "email.reply",
      from: `${TAG}.nobody@nowhere.zm`,
      message: `${TAG} stranger`,
    });
    expect(res.status).toBe(200);
    expect(await db.engagementEvent.count()).toBe(before);
    const rows = await inboundLogsWith(`${TAG}.nobody`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload).toMatchObject({ outcome: { matched: false } });
  });
});

// E9-09: a reply from someone who is not a contact becomes a lead instead of being dropped.
describe("unknown repliers become leads (E9-09)", () => {
  const STRANGER = `+26096${String(Date.now()).slice(-7)}`;

  afterAll(async () => {
    const leads = await db.lead.findMany({
      where: { OR: [{ email: { contains: TAG } }, { phone: STRANGER }] },
      select: { id: true },
    });
    await db.auditLog.deleteMany({ where: { entityId: { in: leads.map((l) => l.id) } } });
    await db.lead.deleteMany({ where: { id: { in: leads.map((l) => l.id) } } });
  });

  it("an SMS reply from an unknown number creates an SMS lead with that phone", async () => {
    const res = await post({
      event: "sms.reply",
      id: `${TAG}-sms-lead`,
      from: STRANGER,
      message: `${TAG} Yes, interested in fibre for my lodge`,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: { matched: false, lead: { outcome: "CREATED" } } });
    const lead = await db.lead.findFirstOrThrow({ where: { phone: STRANGER } });
    expect(lead).toMatchObject({ channel: "SMS", channelRef: `${TAG}-sms-lead`, status: "NEW" });
    expect(lead.notes).toContain("interested in fibre for my lodge");
  });

  it("an email reply from an unknown address creates an EMAIL lead", async () => {
    const from = `${TAG}.newco@chipata-agro.zm`;
    await post({
      event: "email.reply",
      id: `${TAG}-em-lead`,
      from,
      message: "Send the price list",
    });
    const lead = await db.lead.findFirstOrThrow({ where: { email: from } });
    expect(lead).toMatchObject({ channel: "EMAIL", company: "Chipata Agro" });
  });
});
