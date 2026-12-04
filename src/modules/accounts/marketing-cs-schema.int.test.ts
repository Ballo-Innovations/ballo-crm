import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

// E19-01: the marketing and customer success tables. Each belongs to one organisation: a row
// made in A is not visible, countable or changeable from B, and children go with their parent.
const TAG = `e19s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let ownerId: string;
let accountId: string;
let contactId: string;
let leadId: string;
let opportunityId: string;

const failed = (p: Promise<unknown>) =>
  p.then(
    () => false,
    () => true,
  );

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  ownerId = (await a.user("rep", "REP")).id;
  accountId = (
    await a.db.account.create({ data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId } })
  ).id;
  contactId = (
    await a.db.contact.create({ data: { accountId, firstName: "Ruth", lastName: "Phiri" } })
  ).id;
  leadId = (await a.db.lead.create({ data: { company: `${TAG} Lead`, contactName: "Joe" } })).id;
  opportunityId = (
    await a.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} Deal`,
        amount: 1,
        closeDate: new Date("2031-01-31"),
        ownerId,
      },
    })
  ).id;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("existing rows keep working", () => {
  it("a contact made the old way has no marketing consent; organisations get an approval size", async () => {
    const c = await a.db.contact.findUniqueOrThrow({ where: { id: contactId } });
    expect(c).toMatchObject({ consentMarketing: false, consentAt: null, consentSource: null });
    const org = await db.organisation.findUniqueOrThrow({ where: { id: a.id } });
    expect(org.campaignApprovalOver).toBe(500);
  });
});

describe("Segment, Campaign and CampaignSend", () => {
  it("stay in their organisation; a person is in a segment and sent a campaign once", async () => {
    const seg = await a.db.segment.create({
      data: {
        name: "Retail",
        filter: { sector: ["RETAIL"] },
        kind: "STATIC",
        members: { create: [{ contactId }, { leadId }] },
      },
      include: { members: true },
    });
    expect(seg.members).toHaveLength(2);
    expect(
      await failed(a.db.segmentMember.create({ data: { segmentId: seg.id, contactId } })),
    ).toBe(true);
    const camp = await a.db.campaign.create({
      data: { name: "Launch", channel: "EMAIL", segmentId: seg.id, createdById: ownerId },
    });
    expect(camp).toMatchObject({ status: "DRAFT", sendTime: "NOW", variants: null });
    await a.db.campaignSend.create({
      data: { campaignId: camp.id, contactId, address: "ruth@kafue.test" },
    });
    expect(
      await failed(
        a.db.campaignSend.create({ data: { campaignId: camp.id, contactId, address: "x" } }),
      ),
    ).toBe(true);
    for (const model of ["segment", "campaign"] as const) {
      expect(
        await (b.db[model] as { count: (x: object) => Promise<number> }).count({ where: {} }),
      ).toBe(0);
    }
    expect(await b.db.segmentMember.count({ where: { segmentId: seg.id } })).toBe(0);
    expect(await b.db.campaignSend.count({ where: { campaignId: camp.id } })).toBe(0);
    expect(
      await failed(b.db.campaign.update({ where: { id: camp.id }, data: { name: "x" } })),
    ).toBe(true);
    // Deleting the segment keeps the campaign, without its segment.
    await a.db.segment.delete({ where: { id: seg.id } });
    expect(
      (await a.db.campaign.findUniqueOrThrow({ where: { id: camp.id } })).segmentId,
    ).toBeNull();
  });

  it("SendTimeStat is one row per channel, weekday and hour", async () => {
    await a.db.sendTimeStat.create({
      data: { channel: "SMS", weekday: 2, hour: 10, sent: 5, replied: 2 },
    });
    expect(
      await failed(a.db.sendTimeStat.create({ data: { channel: "SMS", weekday: 2, hour: 10 } })),
    ).toBe(true);
    await b.db.sendTimeStat.create({ data: { channel: "SMS", weekday: 2, hour: 10 } });
    expect(await b.db.sendTimeStat.count({ where: {} })).toBe(1);
  });
});

describe("Handover", () => {
  it("one per deal, its steps go with it, and B cannot see it", async () => {
    await a.db.handoverTemplate.create({
      data: { productCode: null, steps: [{ label: "Kick-off", dueDays: 3 }] },
    });
    const h = await a.db.handover.create({
      data: {
        opportunityId,
        accountId,
        wonAt: new Date("2031-01-31"),
        items: {
          create: [
            { position: 0, label: "Kick-off" },
            { position: 1, label: "Install" },
          ],
        },
      },
    });
    expect(h.status).toBe("OPEN");
    expect(
      await failed(a.db.handover.create({ data: { opportunityId, accountId, wonAt: new Date() } })),
    ).toBe(true);
    expect(await b.db.handover.findUnique({ where: { id: h.id } })).toBeNull();
    expect(await b.db.handoverItem.count({ where: { handoverId: h.id } })).toBe(0);
    expect(await b.db.handoverTemplate.count({ where: {} })).toBe(0);
    await a.db.handover.delete({ where: { id: h.id } });
    expect(await a.db.handoverItem.count({ where: { handoverId: h.id } })).toBe(0);
  });
});

describe("SupportCase", () => {
  it("opens with defaults, a help desk's id is taken once, and B cannot change it", async () => {
    const c = await a.db.supportCase.create({
      data: { accountId, contactId, subject: "Link down", source: "helpdesk", externalRef: "HD-1" },
    });
    expect(c).toMatchObject({ severity: "MEDIUM", status: "OPEN", resolvedAt: null });
    expect(
      await failed(
        a.db.supportCase.create({
          data: { accountId, subject: "Again", source: "helpdesk", externalRef: "HD-1" },
        }),
      ),
    ).toBe(true);
    expect(await b.db.supportCase.findUnique({ where: { id: c.id } })).toBeNull();
    expect(
      await failed(b.db.supportCase.update({ where: { id: c.id }, data: { status: "RESOLVED" } })),
    ).toBe(true);
  });
});
