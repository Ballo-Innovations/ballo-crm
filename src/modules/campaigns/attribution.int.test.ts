import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { handleInboundEmail } from "@/modules/integrations/email-inbound/handler";
import { signPayload } from "@/modules/integrations/email-inbound/service";
import { prismaLogWriter } from "@/modules/integrations/log";
import type { RegistryConfig } from "@/modules/integrations/registry";
import { signWebhookBody } from "@/modules/integrations/service";
import type { HttpClient } from "@/modules/integrations/types";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { prismaWebhookStore } from "@/modules/integrations/webhook-store";
import { recordOptOut } from "@/modules/privacy/store";
import { createTestOrg, type TestOrg } from "@/test/tenant";

// The campaign page's new data against a real database: a reply, a STOP and a lead created by a
// reply are credited to the campaign message that reached the person last (CampaignSend
// repliedAt, optedOutAt, createdLeadId), where those events are recorded today.
const TAG = `cat${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const SECRET = `${TAG}-secret`;
const DAY = 86_400_000;
const digits = () => String(Math.floor(1_000_000 + Math.random() * 8_999_999));

let org: TestOrg;
let ownerId: string;
let accountId: string;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};
const http: HttpClient = async () => ({ status: 200, body: { id: `${TAG}-c`, status: "QUEUED" } });
const sendDeps = { config, http };

function post(body: unknown) {
  const rawBody = JSON.stringify(body);
  return handleBalloAdsWebhook(
    { rawBody, signature: `sha256=${signWebhookBody(rawBody, SECRET)}` },
    { secret: SECRET, store: prismaWebhookStore(org.id, sendDeps), log: prismaLogWriter(org.id) },
  );
}

async function contactWith(phone: string, email: string) {
  return org.db.contact.create({
    data: { accountId, firstName: "Ruth", lastName: `Phiri ${digits()}`, phone, email },
  });
}

/** A sent campaign with one message to each person, gone `daysAgo` days ago. */
async function campaignTo(
  name: string,
  daysAgo: number,
  to: { contactId?: string; leadId?: string; address: string }[],
) {
  const sentAt = new Date(Date.now() - daysAgo * DAY);
  return org.db.campaign.create({
    data: {
      name: `${TAG} ${name}`,
      channel: "SMS",
      status: "SENT",
      audience: to[0]?.leadId ? "leads" : "contacts",
      body: "Hi {{contact_first_name}}",
      createdById: ownerId,
      sentAt,
      sends: {
        create: to.map((p) => ({
          ...p,
          status: "DELIVERED" as const,
          sentAt,
          deliveredAt: sentAt,
        })),
      },
    },
    select: { id: true, sends: { select: { id: true } } },
  });
}

const sendOf = async (campaignId: string) =>
  org.db.campaignSend.findFirstOrThrow({ where: { campaignId } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  ownerId = (await org.user("owner", "REP")).id;
  accountId = (
    await org.db.account.create({ data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId } })
  ).id;
});

afterAll(async () => {
  await org.remove();
});

describe("a reply counts on the campaign that reached them last", () => {
  it("credits the latest campaign, and a second reply never credits an older one", async () => {
    const phone = `+26097${digits()}`;
    const contact = await contactWith(phone, `${TAG}.r1@kafue.zm`);
    const older = await campaignTo("older", 5, [{ contactId: contact.id, address: phone }]);
    const newer = await campaignTo("newer", 1, [{ contactId: contact.id, address: phone }]);

    expect((await post({ event: "sms.reply", from: phone, message: "Yes please" })).status).toBe(
      200,
    );
    expect((await sendOf(newer.id)).repliedAt).not.toBeNull();
    expect((await sendOf(older.id)).repliedAt).toBeNull();

    await post({ event: "sms.reply", from: phone, message: "And another thing" });
    expect((await sendOf(older.id)).repliedAt).toBeNull();
  });

  it("does not count a reply that came more than 14 days after the message", async () => {
    const phone = `+26097${digits()}`;
    const contact = await contactWith(phone, `${TAG}.r2@kafue.zm`);
    const old = await campaignTo("too old", 20, [{ contactId: contact.id, address: phone }]);
    await post({ event: "sms.reply", from: phone, message: "Late answer" });
    expect((await sendOf(old.id)).repliedAt).toBeNull();
  });

  it("counts an email reply that arrives by the inbound email webhook", async () => {
    const email = `${TAG}.r3@kafue.zm`;
    const contact = await contactWith(`+26097${digits()}`, email);
    const c = await campaignTo("email", 2, [{ contactId: contact.id, address: email }]);
    const rawBody = JSON.stringify({ from: email.toUpperCase(), subject: "Re: hi", text: "Yes" });
    const res = await handleInboundEmail({
      organisationId: org.id,
      rawBody,
      signature: signPayload(SECRET, rawBody),
      secret: SECRET,
    });
    expect(res.status).toBe(201);
    expect((await sendOf(c.id)).repliedAt).not.toBeNull();
  });
});

describe("an opt-out counts on the campaign, not as a reply", () => {
  it("a STOP by SMS marks the latest campaign message as opted out", async () => {
    const phone = `+26097${digits()}`;
    const contact = await contactWith(phone, `${TAG}.o1@kafue.zm`);
    const older = await campaignTo("older", 6, [{ contactId: contact.id, address: phone }]);
    const c = await campaignTo("offer", 1, [{ contactId: contact.id, address: phone }]);

    // The local form of the same number, as a phone may send it.
    expect(
      (await post({ event: "sms.reply", from: `0${phone.slice(4)}`, message: "STOP" })).status,
    ).toBe(200);
    const send = await sendOf(c.id);
    expect(send.optedOutAt).not.toBeNull();
    expect(send.repliedAt).toBeNull();
    expect((await sendOf(older.id)).optedOutAt).toBeNull();
    expect(await org.db.doNotContact.count({ where: { value: phone } })).toBe(1);
  });

  it("an opt-out recorded by the lead intake (by email) is credited too, once", async () => {
    const email = `${TAG}.o2@chongwe.zm`;
    const lead = await org.db.lead.create({
      data: { company: `${TAG} Chongwe Cold Chain`, contactName: "Bupe Zulu", email, ownerId },
    });
    const c = await campaignTo("leads", 3, [{ leadId: lead.id, address: email }]);
    await recordOptOut(org.db, org.id, { channel: "EMAIL", address: email, email }, sendDeps);
    const first = (await sendOf(c.id)).optedOutAt;
    expect(first).not.toBeNull();
    await recordOptOut(org.db, org.id, { channel: "EMAIL", address: email, email }, sendDeps);
    expect((await sendOf(c.id)).optedOutAt).toEqual(first);
  });
});

describe("a new lead from a reply counts on the campaign", () => {
  it("a reply from a number the campaign reached, now no contact or open lead, makes a lead credited to it", async () => {
    const phone = `+26096${digits()}`;
    const closed = await org.db.lead.create({
      data: {
        company: `${TAG} Mansa Solar`,
        contactName: "Gift Mwale",
        phone,
        ownerId,
        status: "DISQUALIFIED",
      },
    });
    const c = await campaignTo("win back", 2, [{ leadId: closed.id, address: phone }]);
    const res = await post({
      event: "sms.reply",
      id: `${TAG}-newlead`,
      from: phone,
      message: "We are ready to talk about the solar backup now",
    });
    expect(res.body).toMatchObject({ data: { lead: { outcome: "CREATED" } } });
    const created = await org.db.lead.findFirstOrThrow({
      where: { phone, status: { not: "DISQUALIFIED" } },
    });
    const send = await sendOf(c.id);
    expect(send.createdLeadId).toBe(created.id);
    expect(send.repliedAt).not.toBeNull();
  });
});
