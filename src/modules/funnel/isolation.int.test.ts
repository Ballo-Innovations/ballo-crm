import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getFunnel } from "./queries";

// E17-02, ADR-005: another organisation's funnel never counts, lists or drills into these deals,
// leads or stage changes, and an owner from here cannot be picked there.
const TAG = `fni${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let repA: string;
let dealId: string;
const RANGE = { from: "2031-01-01", to: "2031-03-31" };
const NOW = new Date("2031-04-01T00:00:00.000Z");

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  repA = (await a.user("rep", "REP")).id;
  const accountId = (
    await a.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: repA },
    })
  ).id;
  dealId = (
    await a.db.opportunity.create({
      data: {
        name: `${TAG} Deal`,
        accountId,
        ownerId: repA,
        amount: 1,
        stage: "PROPOSE",
        closeDate: new Date("2031-06-30"),
        createdAt: new Date("2031-01-05"),
        stageChanges: {
          create: [{ fromStage: null, toStage: "PROPOSE", at: new Date("2031-01-05") }],
        },
      },
    })
  ).id;
  await a.db.lead.create({
    data: {
      company: `${TAG} Lead`,
      contactName: "R",
      ownerId: repA,
      createdAt: new Date("2031-01-06"),
    },
  });
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("funnel isolation", () => {
  it("B's admin sees none of A's deals, leads or owners", async () => {
    const admin = await b.user("adm", "ADMIN");
    const v = await getFunnel(admin, { ...RANGE, ownerId: repA, drill: "reach:PROPOSE" }, NOW);
    expect(v.dealToWon.deals).toBe(0);
    expect(v.leadToDeal.leads).toBe(0);
    expect(v.owners.some((o) => o.id === repA)).toBe(false);
    expect(v.ownerId).toBeNull();
    expect(v.drill?.rows).toEqual([]);
    expect(await b.db.stageChange.count({ where: { opportunityId: dealId } })).toBe(0);
  });

  it("A's own sector is neither offered to B nor a filter there (page review)", async () => {
    await a.db.sectorOption.create({ data: { key: "A_ONLY", name: "Only in A", order: 90 } });
    const admin = await b.user("adm2", "ADMIN");
    const v = await getFunnel(admin, { ...RANGE, sector: "A_ONLY" }, NOW);
    expect(v.sectors.map((s) => s.key)).not.toContain("A_ONLY");
    expect(v.sector).toBeNull();
  });

  it("A's own admin does see them", async () => {
    const admin = await a.user("adm", "ADMIN");
    const v = await getFunnel(admin, RANGE, NOW);
    expect(v.dealToWon.deals).toBe(1);
    expect(v.drill).toBeNull();
  });
});
