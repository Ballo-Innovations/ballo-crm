import type { StageKey as Stage } from "@/modules/pipeline/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  changeOpportunityStage,
  convertLead,
  createOpportunity,
} from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getFunnel } from "./queries";

// E17-02 against a real database: every stage change writes its row, who sees which deals,
// the filters, the records behind a figure, and the figures against SQL.
const TAG = `fn${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let rep: SessionUser;
let mate: SessionUser;
let far: SessionUser;
let manager: SessionUser;
let admin: SessionUser;
let retailId: string;
let miningId: string;

const NOW = new Date("2031-04-01T00:00:00.000Z");
const RANGE = { from: "2031-01-01", to: "2031-03-31" };
const at = (day: number) => new Date(Date.UTC(2031, 0, 1 + day, 9));

async function seedDeal(
  name: string,
  owner: SessionUser,
  accountId: string,
  steps: [Stage, number][],
  extra: { lostReason?: string; amount?: number } = {},
) {
  const stage = steps[steps.length - 1]![0];
  return org.db.opportunity.create({
    data: {
      name: `${TAG} ${name}`,
      accountId,
      ownerId: owner.id,
      amount: extra.amount ?? 1_000,
      stage,
      lostReason: extra.lostReason ?? null,
      closeDate: new Date("2031-06-30"),
      createdAt: at(steps[0]![1]),
      stageChanges: {
        create: steps.map(([toStage, day], i) => ({
          fromStage: i ? steps[i - 1]![0] : null,
          toStage,
          at: at(day),
        })),
      },
    },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  mate = await org.user("mate", "REP", `${TAG}-a`);
  far = await org.user("far", "REP", `${TAG}-b`);
  // Since E18-02 a manager's team is the reporting line the session carries: team a.
  const mgr = await org.user("mgr", "MANAGER", `${TAG}-a`);
  manager = { ...mgr, reportIds: [mgr.id, rep.id, mate.id] };
  admin = await org.user("adm", "ADMIN");
  retailId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  miningId = (
    await org.db.account.create({
      data: { name: `${TAG} Ndola Mines`, sector: "MINING", ownerId: far.id },
    })
  ).id;
  // Rep: one won, one that went back from Propose. Mate: one lost on price. Far (other team): one
  // lost on timing at a mining account.
  await seedDeal("Won", rep, retailId, [
    ["QUALIFY", 0],
    ["DISCOVER", 5],
    ["PROPOSE", 10],
    ["NEGOTIATE", 15],
    ["CLOSED_WON", 20],
  ]);
  await seedDeal("Back", rep, retailId, [
    ["QUALIFY", 1],
    ["DISCOVER", 3],
    ["PROPOSE", 7],
    ["DISCOVER", 9],
  ]);
  await seedDeal(
    "Price",
    mate,
    retailId,
    [
      ["QUALIFY", 2],
      ["DISCOVER", 6],
      ["CLOSED_LOST", 12],
    ],
    {
      lostReason: "Price: cheaper elsewhere",
      amount: 5_000,
    },
  );
  const timing = await seedDeal(
    "Timing",
    far,
    miningId,
    [
      ["QUALIFY", 3],
      ["PROPOSE", 8],
      ["CLOSED_LOST", 30],
    ],
    {
      lostReason: "Timing",
    },
  );
  // Leads: rep's touched after 2 hours and converted (from the web form) into Timing's deal for the
  // source filter; mate's untouched; far's touched after 10 hours; a suggested one never counts.
  await org.db.lead.createMany({
    data: [
      {
        company: `${TAG} L1`,
        contactName: "A",
        ownerId: far.id,
        status: "CONVERTED",
        channel: "WEB_FORM",
        sector: "MINING",
        createdAt: at(2),
        firstTouchAt: new Date(at(2).getTime() + 2 * 3_600_000),
        convertedOpportunityId: timing.id,
      },
      {
        company: `${TAG} L2`,
        contactName: "B",
        ownerId: mate.id,
        status: "NEW",
        sector: "RETAIL",
        createdAt: at(4),
      },
      {
        company: `${TAG} L3`,
        contactName: "C",
        ownerId: far.id,
        status: "CONTACTED",
        sector: "MINING",
        createdAt: at(5),
        firstTouchAt: new Date(at(5).getTime() + 10 * 3_600_000),
      },
      {
        company: `${TAG} L4`,
        contactName: "D",
        ownerId: rep.id,
        status: "SUGGESTED",
        createdAt: at(6),
      },
    ],
  });
});

afterAll(() => org.remove());

describe("stage history is written with every move", () => {
  it("creating, moving and converting each write one row; marking lost again writes none", async () => {
    const o = await createOpportunity(rep, {
      accountId: retailId,
      name: `${TAG} Live`,
      amount: "1,000",
      closeDate: "2032-03-31",
      productCodes: "",
      competitorPresent: "false",
      budgetConfirmed: "false",
    });
    await changeOpportunityStage(rep, o.id, { stage: "PROPOSE" });
    await changeOpportunityStage(rep, o.id, { stage: "CLOSED_LOST", lostReason: "Price" });
    await changeOpportunityStage(rep, o.id, { stage: "CLOSED_LOST", lostReason: "Timing" });
    const rows = await org.db.stageChange.findMany({
      where: { opportunityId: o.id },
      orderBy: { at: "asc" },
    });
    expect(rows.map((r) => [r.fromStage, r.toStage, r.byId])).toEqual([
      [null, "QUALIFY", rep.id],
      ["QUALIFY", "PROPOSE", rep.id],
      ["PROPOSE", "CLOSED_LOST", rep.id],
    ]);

    const lead = await org.db.lead.create({
      data: {
        company: `${TAG} Convert me`,
        contactName: "Ruth",
        sector: "RETAIL",
        status: "QUALIFIED",
        ownerId: rep.id,
      },
    });
    const r = await convertLead(rep, lead.id, {
      accountId: retailId,
      sector: "",
      name: `${TAG} Converted`,
      amount: "250,000",
      closeDate: "2032-03-31",
    });
    const conv = await org.db.stageChange.findMany({
      where: { opportunityId: r.opportunityId },
    });
    expect(conv.map((c) => [c.fromStage, c.toStage])).toEqual([[null, "QUALIFY"]]);
  });
});

describe("who sees what", () => {
  it("a rep sees their own deals and leads, with no owner to pick", async () => {
    const v = await getFunnel(rep, { ...RANGE, ownerId: far.id }, NOW);
    expect(v.scope).toBe("own");
    expect(v.owners).toEqual([]);
    expect(v.ownerId).toBeNull();
    expect(v.dealToWon).toEqual({ deals: 2, won: 1, lost: 0, rate: 0.5 });
    expect(v.leadToDeal.leads).toBe(0);
  });

  it("a manager sees the team's, and cannot pick someone outside it", async () => {
    const v = await getFunnel(manager, { ...RANGE, ownerId: far.id }, NOW);
    expect(v.scope).toBe("team");
    expect(v.owners.map((o) => o.id).sort()).toEqual([rep.id, mate.id, manager.id].sort());
    expect(v.ownerId).toBeNull();
    expect(v.dealToWon).toEqual({ deals: 3, won: 1, lost: 1, rate: 1 / 3 });
    const one = await getFunnel(manager, { ...RANGE, ownerId: mate.id }, NOW);
    expect(one.dealToWon.deals).toBe(1);
    expect(one.leadToDeal).toEqual({ leads: 1, converted: 0, rate: 0 });
  });

  it("an admin sees everyone's", async () => {
    const v = await getFunnel(admin, RANGE, NOW);
    expect(v.scope).toBe("all");
    expect(v.dealToWon.deals).toBe(4);
    expect(v.leadToDeal).toEqual({ leads: 3, converted: 1, rate: 1 / 3 });
    expect(v.firstTouch).toEqual({ touched: 2, untouched: 1, medianHours: 6 });
    expect(v.lostReasons).toEqual([
      { reason: "Price", count: 1, value: 5_000 },
      { reason: "Timing", count: 1, value: 1_000 },
    ]);
    // Reached: all four qualified and got past Discover (Timing skipped it, which passes it), three
    // proposed (Back went back, it still counts), one negotiated, one won.
    expect(v.conversion.map((s) => s.reached)).toEqual([4, 4, 3, 1, 1]);
  });
});

describe("filters and drill-down", () => {
  it("filters by sector and by the source of the lead a deal came from", async () => {
    const mining = await getFunnel(admin, { ...RANGE, sector: "MINING" }, NOW);
    expect(mining.dealToWon.deals).toBe(1);
    expect(mining.leadToDeal.leads).toBe(2);
    const web = await getFunnel(admin, { ...RANGE, source: "WEB_FORM" }, NOW);
    expect(web.dealToWon.deals).toBe(1);
    expect(web.leadToDeal).toEqual({ leads: 1, converted: 1, rate: 1 });
    const bad = await getFunnel(admin, { ...RANGE, sector: "NOPE", source: "NOPE" }, NOW);
    expect([bad.sector, bad.source]).toEqual([null, null]);
    expect(bad.dealToWon.deals).toBe(4);
  });

  it("each figure lists the records behind it", async () => {
    const v = await getFunnel(admin, { ...RANGE, drill: "reach:PROPOSE" }, NOW);
    expect(v.drill?.kind).toBe("deal");
    expect(v.drill?.rows.map((r) => ("name" in r ? r.name : "")).sort()).toEqual(
      [`${TAG} Back`, `${TAG} Timing`, `${TAG} Won`].sort(),
    );
    const leads = await getFunnel(admin, { ...RANGE, drill: "untouched" }, NOW);
    expect(leads.drill?.rows.map((r) => ("company" in r ? r.company : ""))).toEqual([`${TAG} L2`]);
    expect((await getFunnel(admin, { ...RANGE, drill: "bogus" }, NOW)).drill).toBeNull();
  });

  it("a range with nothing in it is empty, not an error", async () => {
    const v = await getFunnel(admin, { from: "2020-01-01", to: "2020-01-31" }, NOW);
    expect(v.dealToWon.deals).toBe(0);
    expect(v.leadToDeal.leads).toBe(0);
    expect(v.conversion.every((s) => s.reached === 0)).toBe(true);
  });
});

describe("the figures equal SQL", () => {
  it("deals that reached Propose, and the median first touch", async () => {
    const [reached] = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(DISTINCT o.id) AS n
      FROM "Opportunity" o JOIN "StageChange" s ON s."opportunityId" = o.id
      WHERE o."organisationId" = ${org.id}
        AND o."createdAt" BETWEEN ${new Date("2031-01-01T00:00:00Z")} AND ${new Date("2031-03-31T23:59:59.999Z")}
        AND s."toStage" IN ('PROPOSE', 'NEGOTIATE', 'CLOSED_WON')`;
    const [touch] = await db.$queryRaw<{ h: number }[]>`
      SELECT percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch FROM ("firstTouchAt" - "createdAt")) / 3600) AS h
      FROM "Lead"
      WHERE "organisationId" = ${org.id} AND "firstTouchAt" IS NOT NULL
        AND status NOT IN ('SUGGESTED', 'REJECTED')
        AND "createdAt" BETWEEN ${new Date("2031-01-01T00:00:00Z")} AND ${new Date("2031-03-31T23:59:59.999Z")}`;
    const v = await getFunnel(admin, RANGE, NOW);
    expect(v.conversion.find((s) => s.stage === "PROPOSE")?.reached).toBe(Number(reached!.n));
    expect(v.firstTouch.medianHours).toBe(Number(touch!.h));
  });
});

// Page review (E22-05): the funnel follows one pipeline, the main one unless another is picked,
// so a second pipeline's stages never sit in the main funnel.
describe("one pipeline at a time", () => {
  beforeAll(async () => {
    await org.db.pipeline.create({
      data: { key: "RENEWALS", name: "Renewals", order: 1, wonName: "Renewed" },
    });
    await org.db.pipelineStage.create({
      data: {
        key: "RENEWAL_DUE",
        name: "Renewal due",
        probability: 0.5,
        order: 1,
        pipelineKey: "RENEWALS",
      },
    });
    await org.db.opportunity.create({
      data: {
        name: `${TAG} renewal`,
        accountId: retailId,
        ownerId: rep.id,
        amount: 1_000,
        stage: "RENEWAL_DUE",
        pipelineKey: "RENEWALS",
        closeDate: new Date("2031-06-30"),
        createdAt: at(5),
        stageChanges: { create: [{ fromStage: null, toStage: "RENEWAL_DUE", at: at(5) }] },
      },
    });
  });

  it("counts the main pipeline's deals under its own stages by default", async () => {
    const v = await getFunnel(admin, RANGE, NOW);
    expect(v.pipeline).toBe("MAIN");
    expect(v.pipelines.map((p) => p.key)).toEqual(["MAIN", "RENEWALS"]);
    expect(v.conversion.map((s) => s.stage)).not.toContain("RENEWAL_DUE");
    expect(v.dealToWon.deals).toBe(4);
  });

  it("follows another pipeline when it is picked, won under that pipeline's name", async () => {
    const v = await getFunnel(admin, { ...RANGE, pipeline: "RENEWALS" }, NOW);
    expect(v.pipeline).toBe("RENEWALS");
    expect(v.conversion.map((s) => [s.stage, s.reached])).toEqual([
      ["RENEWAL_DUE", 1],
      ["CLOSED_WON", 0],
    ]);
    expect(v.dealToWon.deals).toBe(1);
    expect(v.stageNames.CLOSED_WON).toBe("Renewed");
    // A pipeline the organisation does not have is its main one.
    expect((await getFunnel(admin, { ...RANGE, pipeline: "NOPE" }, NOW)).pipeline).toBe("MAIN");
  });
});

// Page review: the sector filter offers the organisation's own list (its own sectors, archived
// ones too, as every list filter does) and filters by any of them, not only the standard keys.
describe("the organisation's own sectors", () => {
  beforeAll(async () => {
    await org.db.sectorOption.createMany({
      data: [
        { key: "AGRI_FOOD", name: "Agriculture & food", order: 90 },
        { key: "OLD_LINE", name: "Old line", order: 91, archived: true },
      ],
    });
    const farmsId = (
      await org.db.account.create({
        data: { name: `${TAG} Chisamba Farms`, sector: "AGRI_FOOD", ownerId: rep.id },
      })
    ).id;
    await seedDeal("Farm", rep, farmsId, [["QUALIFY", 4]]);
    await org.db.lead.create({
      data: {
        company: `${TAG} Mkushi Grain`,
        contactName: "E",
        ownerId: rep.id,
        status: "NEW",
        sector: "AGRI_FOOD",
        createdAt: at(7),
      },
    });
  });

  it("offers every sector of the organisation, its own and archived ones included", async () => {
    const v = await getFunnel(admin, RANGE, NOW);
    expect(v.sectors).toContainEqual({
      key: "AGRI_FOOD",
      name: "Agriculture & food",
      archived: false,
    });
    expect(v.sectors).toContainEqual({ key: "OLD_LINE", name: "Old line", archived: true });
    expect(v.sectors.map((s) => s.key)).toContain("MINING");
  });

  it("filters by the organisation's own sector", async () => {
    const v = await getFunnel(admin, { ...RANGE, sector: "AGRI_FOOD" }, NOW);
    expect(v.sector).toBe("AGRI_FOOD");
    expect(v.dealToWon.deals).toBe(1);
    expect(v.leadToDeal.leads).toBe(1);
    // An archived sector still filters: records may keep it.
    const old = await getFunnel(admin, { ...RANGE, sector: "OLD_LINE" }, NOW);
    expect(old.sector).toBe("OLD_LINE");
    expect(old.dealToWon.deals).toBe(0);
  });
});
