import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

// E15-01: the product knowledge and quoting tables. Each new table belongs to one organisation:
// a row made in A is not visible, countable or changeable from B. A file sits on one record.
const TAG = `e15s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let ownerId: string;
let accountId: string;
let leadId: string;
let opportunityId: string;
const CODE = "E15FIBRE";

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
  leadId = (await a.db.lead.create({ data: { company: `${TAG} Lead`, contactName: "Ruth" } })).id;
  opportunityId = (
    await a.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} Deal`,
        amount: 100,
        closeDate: new Date("2030-01-31"),
        ownerId,
      },
    })
  ).id;
  await a.db.product.create({
    data: { code: CODE, name: "Fibre", category: "Connectivity", listPrice: 120_000_00 },
  });
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("existing rows keep working", () => {
  it("a product made the old way gets empty knowledge and no setup fee", async () => {
    const p = await a.db.product.findFirstOrThrow({ where: { code: CODE } });
    expect(p).toMatchObject({ summary: null, benefits: [], setupFee: 0, knowledgeUpdatedAt: null });
    const deal = await a.db.opportunity.findUniqueOrThrow({ where: { id: opportunityId } });
    expect(deal).toMatchObject({ competitorPresent: false, lostToCompetitorId: null });
  });
});

describe("Attachment", () => {
  const file = { storageKey: "k", name: "brief.pdf", size: 10, mime: "application/pdf" };
  it("sits on exactly one lead, deal or account", async () => {
    for (const subject of [{ leadId }, { opportunityId }, { accountId }]) {
      expect(await failed(a.db.attachment.create({ data: { ...file, ...subject } }))).toBe(false);
    }
    expect(await failed(a.db.attachment.create({ data: file }))).toBe(true);
    expect(await failed(a.db.attachment.create({ data: { ...file, leadId, accountId } }))).toBe(
      true,
    );
  });
});

describe("each new table belongs to one organisation", () => {
  // One row in A per table; B sees none of them and cannot change them.
  const rows: Record<string, () => Promise<{ id: string }>> = {
    productFaq: () =>
      a.db.productFaq.create({ data: { productCode: CODE, question: "Q?", answer: "A." } }),
    competitor: () => a.db.competitor.create({ data: { name: `${TAG} Rival Networks` } }),
    objection: () => a.db.objection.create({ data: { text: "Too dear", answer: "Value." } }),
    discoveryGuide: () =>
      a.db.discoveryGuide.create({
        data: { productCode: CODE, stageKey: "DISCOVER", questions: ["How many sites?"] },
      }),
    discoveryAnswer: () =>
      a.db.discoveryAnswer.create({
        data: { opportunityId, question: "How many sites?", answer: "3" },
      }),
    salesAsset: () =>
      a.db.salesAsset.create({
        data: {
          title: "Case study",
          kind: "CASE_STUDY",
          storageKey: "k",
          size: 1,
          mime: "application/pdf",
        },
      }),
    attachment: () =>
      a.db.attachment.create({
        data: { storageKey: "k2", name: "x.pdf", size: 1, mime: "application/pdf", accountId },
      }),
    priceRule: () =>
      a.db.priceRule.create({ data: { productCode: CODE, kind: "TIER", config: { tiers: [] } } }),
    quote: () =>
      a.db.quote.create({ data: { number: 1, opportunityId, validUntil: new Date("2030-02-01") } }),
    discountLimit: () => a.db.discountLimit.create({ data: { role: "REP", maxBps: 1000 } }),
    bookingPage: () =>
      a.db.bookingPage.create({ data: { userId: ownerId, handle: `${TAG}-rep`.toLowerCase() } }),
    meetingType: () =>
      a.db.meetingType.create({ data: { userId: ownerId, name: "Intro", minutes: 30 } }),
    availability: () =>
      a.db.availability.create({
        data: { userId: ownerId, weekday: 1, startMinute: 480, endMinute: 1020 },
      }),
    dealRoom: () => a.db.dealRoom.create({ data: { opportunityId, tokenHash: `${TAG}-room` } }),
    trackedLink: () =>
      a.db.trackedLink.create({ data: { code: `${TAG}-l`, targetUrl: "https://example.zm" } }),
    messageEvent: () => a.db.messageEvent.create({ data: { kind: "OPEN" } }),
    learningProgress: () =>
      a.db.learningProgress.create({ data: { userId: ownerId, productCode: CODE } }),
  };
  const made: Record<string, string> = {};

  beforeAll(async () => {
    for (const [table, make] of Object.entries(rows)) made[table] = (await make()).id;
    const quote = await a.db.quote.findUniqueOrThrow({ where: { id: made.quote! } });
    made.quoteLine = (
      await a.db.quoteLine.create({
        data: {
          quoteId: quote.id,
          productCode: CODE,
          description: "Fibre",
          unitPrice: 1,
          listTotal: 1,
          total: 1,
        },
      })
    ).id;
    made.quoteApproval = (
      await a.db.quoteApproval.create({
        data: { quoteId: quote.id, requestedById: ownerId, reason: "Big order", discountBps: 1500 },
      })
    ).id;
    const type = await a.db.meetingType.findUniqueOrThrow({ where: { id: made.meetingType! } });
    made.booking = (
      await a.db.booking.create({
        data: {
          meetingTypeId: type.id,
          hostId: ownerId,
          startsAt: new Date("2030-01-07T08:00:00Z"),
          endsAt: new Date("2030-01-07T08:30:00Z"),
          name: "Ruth",
          manageTokenHash: `${TAG}-manage`,
        },
      })
    ).id;
    made.dealRoomStep = (
      await a.db.dealRoomStep.create({
        data: { roomId: made.dealRoom!, title: "Sign", side: "BUYER" },
      })
    ).id;
    made.dealRoomView = (
      await a.db.dealRoomView.create({ data: { roomId: made.dealRoom!, email: "ruth@example.zm" } })
    ).id;
    const rival = made.competitor!;
    await a.db.opportunityCompetitor.create({ data: { opportunityId, competitorId: rival } });
  });

  it.each([
    "productFaq",
    "competitor",
    "objection",
    "discoveryGuide",
    "discoveryAnswer",
    "salesAsset",
    "attachment",
    "priceRule",
    "quote",
    "quoteLine",
    "quoteApproval",
    "discountLimit",
    "bookingPage",
    "meetingType",
    "availability",
    "booking",
    "dealRoom",
    "dealRoomStep",
    "dealRoomView",
    "trackedLink",
    "messageEvent",
    "learningProgress",
  ])("%s rows are stamped with their organisation and hidden from another", async (table) => {
    type Delegate = {
      findFirst: (args: unknown) => Promise<{ organisationId: string } | null>;
      count: (args?: unknown) => Promise<number>;
      updateMany: (args: unknown) => Promise<{ count: number }>;
    };
    const inA = a.db[table as keyof typeof a.db] as unknown as Delegate;
    const inB = b.db[table as keyof typeof b.db] as unknown as Delegate;
    const id = made[table]!;
    expect((await inA.findFirst({ where: { id } }))?.organisationId).toBe(a.id);
    expect(await inB.findFirst({ where: { id } })).toBeNull();
    expect(await inB.count({ where: { id } })).toBe(0);
    expect((await inB.updateMany({ where: { id }, data: {} })).count).toBe(0);
  });

  it("opportunityCompetitor rows are hidden from another organisation", async () => {
    expect(await a.db.opportunityCompetitor.count({ where: { opportunityId } })).toBe(1);
    expect(await b.db.opportunityCompetitor.count({ where: { opportunityId } })).toBe(0);
  });
});
