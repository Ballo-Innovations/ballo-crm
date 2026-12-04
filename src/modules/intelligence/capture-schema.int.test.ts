import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

// E17-01: the capture and visibility tables. Each belongs to one organisation: a row made in A
// is not visible, countable or changeable from B, and children go with their parent.
const TAG = `e17s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let ownerId: string;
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
  const accountId = (
    await a.db.account.create({ data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId } })
  ).id;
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
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("StageChange", () => {
  it("records a move, a creation has no from-stage, and B cannot see it", async () => {
    const c = await a.db.stageChange.create({
      data: { opportunityId, fromStage: null, toStage: "QUALIFY", byId: ownerId },
    });
    await a.db.stageChange.create({
      data: { opportunityId, fromStage: "QUALIFY", toStage: "DISCOVER" },
    });
    expect(await a.db.stageChange.count({ where: { opportunityId } })).toBe(2);
    expect(await b.db.stageChange.count({ where: { opportunityId } })).toBe(0);
    expect(await b.db.stageChange.findUnique({ where: { id: c.id } })).toBeNull();
    expect(
      await failed(b.db.stageChange.update({ where: { id: c.id }, data: { byId: null } })),
    ).toBe(true);
  });
});

describe("Target and ForecastSnapshot", () => {
  it("hold amounts above 2^31 ngwee and stay in their organisation", async () => {
    const big = BigInt(5_000_000_000);
    const t = await a.db.target.create({
      data: {
        periodStart: new Date("2031-01-01"),
        periodEnd: new Date("2031-03-31"),
        userId: ownerId,
        amount: big,
      },
    });
    expect((await a.db.target.findUniqueOrThrow({ where: { id: t.id } })).amount).toBe(big);
    expect(await b.db.target.findUnique({ where: { id: t.id } })).toBeNull();

    const s = await a.db.forecastSnapshot.create({
      data: {
        periodStart: new Date("2031-01-01"),
        periodEnd: new Date("2031-03-31"),
        commit: big,
        bestCase: big,
        closed: BigInt(0),
        weighted: BigInt(1),
        deals: {
          create: [
            { opportunityId, stage: "DISCOVER", amount: 100, closeDate: new Date("2030-01-31") },
          ],
        },
      },
      include: { deals: true },
    });
    expect(s.deals).toHaveLength(1);
    expect(s.deals[0]!.organisationId).toBe(a.id);
    expect(await b.db.forecastSnapshotDeal.count({ where: { snapshotId: s.id } })).toBe(0);
    await a.db.forecastSnapshot.delete({ where: { id: s.id } });
    expect(await a.db.forecastSnapshotDeal.count({ where: { snapshotId: s.id } })).toBe(0);
  });
});

describe("MailboxConnection and SyncedItem", () => {
  it("one mailbox per user and provider, an item is synced once", async () => {
    const m = await a.db.mailboxConnection.create({
      data: {
        userId: ownerId,
        provider: "GOOGLE",
        address: "rep@kafue.test",
        accessTokenEnc: "enc",
      },
    });
    expect(m).toMatchObject({ status: "ACTIVE", scopes: [], lastSyncAt: null });
    expect(
      await failed(
        a.db.mailboxConnection.create({
          data: {
            userId: ownerId,
            provider: "GOOGLE",
            address: "x@kafue.test",
            accessTokenEnc: "e",
          },
        }),
      ),
    ).toBe(true);
    await a.db.syncedItem.create({
      data: { connectionId: m.id, externalId: "msg-1", kind: "EMAIL" },
    });
    expect(
      await failed(
        a.db.syncedItem.create({
          data: { connectionId: m.id, externalId: "msg-1", kind: "EMAIL" },
        }),
      ),
    ).toBe(true);
    expect(await b.db.mailboxConnection.findUnique({ where: { id: m.id } })).toBeNull();
    expect(await b.db.syncedItem.count({ where: { connectionId: m.id } })).toBe(0);
  });
});

describe("WebVisitor and WebVisit", () => {
  it("a cookie is one visitor per organisation, and its visits go with it", async () => {
    const v = await a.db.webVisitor.create({
      data: { cookieId: "ck1", visits: { create: [{ page: "/pricing" }, { page: "/fibre" }] } },
    });
    // The same cookie id in another organisation is a different visitor.
    await b.db.webVisitor.create({ data: { cookieId: "ck1" } });
    expect(await failed(a.db.webVisitor.create({ data: { cookieId: "ck1" } }))).toBe(true);
    expect(await b.db.webVisit.count({ where: { visitorId: v.id } })).toBe(0);
    await a.db.webVisitor.delete({ where: { id: v.id } });
    expect(await a.db.webVisit.count({ where: { visitorId: v.id } })).toBe(0);
  });
});

describe("SavedReport", () => {
  it("keeps its definition and is private to the organisation", async () => {
    const r = await a.db.savedReport.create({
      data: { name: "Won by sector", ownerId, definition: { entity: "deals", groupBy: "sector" } },
    });
    expect(r.shared).toBe(false);
    expect(r.definition).toEqual({ entity: "deals", groupBy: "sector" });
    expect(await b.db.savedReport.findMany({ where: { id: r.id } })).toEqual([]);
    expect(await failed(b.db.savedReport.delete({ where: { id: r.id } }))).toBe(true);
  });
});
