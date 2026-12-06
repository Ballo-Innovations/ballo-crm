import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { changeOpportunityStage } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createCompetitor,
  setCompetitorActive,
  setDealCompetitors,
  updateCompetitor,
} from "./mutations";
import {
  getCompetitorWinRates,
  getDealCompetitors,
  getHeadToHead,
  listCompetitors,
} from "./queries";

// E15-07 against a real database: who keeps the list, naming competitors on a deal (and the
// derived flag), lost-to, win rates matched by a SQL count, and isolation between organisations.
const TAG = `cmp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

async function deal(name: string, stage = "PROPOSE", closeDate = "2026-06-30", ownerId = rep.id) {
  return (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} ${name}`,
        accountId,
        ownerId,
        amount: 1_000_000,
        stage: stage as "PROPOSE",
        closeDate: new Date(`${closeDate}T00:00:00Z`),
      },
      select: { id: true },
    })
  ).id;
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  rep2 = await org.user("rep2", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("the competitor list", () => {
  it("admins and managers keep it; reps and read-only users read it", async () => {
    const a = await createCompetitor(manager, { name: "Kafue Wireless", strengths: "Cheap" });
    expect(a).toMatchObject({ name: "Kafue Wireless", strengths: "Cheap", weaknesses: null });
    for (const u of [rep, readonly]) {
      expect((await caught(createCompetitor(u, { name: "Nope" }))).code).toBe("FORBIDDEN");
      expect((await caught(updateCompetitor(u, a.id, { name: "Nope" }))).code).toBe("FORBIDDEN");
    }
    const list = await listCompetitors(readonly);
    expect(list.map((c) => c.name)).toEqual(["Kafue Wireless"]);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Competitor", entityId: a.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(manager.id);
  });

  it("refuses a second competitor with the same name, with the field named", async () => {
    const err = await caught(createCompetitor(admin, { name: "Kafue Wireless" }));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.name).toBe("There is already a competitor called Kafue Wireless.");
  });

  it("saves the battlecard and retires and restores a competitor", async () => {
    const z = await createCompetitor(admin, { name: "Zambezi Datacom" });
    const saved = await updateCompetitor(admin, z.id, {
      name: "Zambezi Datacom",
      positioning: "Show both data-centre halls.",
    });
    expect(saved.positioning).toBe("Show both data-centre halls.");
    await setCompetitorActive(admin, z.id, false);
    expect((await listCompetitors(rep)).find((c) => c.id === z.id)?.active).toBe(false);
    await setCompetitorActive(admin, z.id, true);
    expect((await listCompetitors(rep)).find((c) => c.id === z.id)?.active).toBe(true);
  });
});

describe("competitors on a deal", () => {
  it("naming one sets competitor present and rescores; removing the last clears it", async () => {
    const id = await deal("Named");
    const [kafue] = await listCompetitors(rep);
    await setDealCompetitors(rep, id, { competitorIds: [kafue!.id] });
    let row = await org.db.opportunity.findUniqueOrThrow({
      where: { id },
      select: { competitorPresent: true, score: true },
    });
    expect(row.competitorPresent).toBe(true);
    const withScore = row.score;

    const view = await getDealCompetitors(rep, id);
    expect(view.named.map((c) => c.name)).toEqual(["Kafue Wireless"]);
    expect(view.named[0]!.strengths).toBe("Cheap");
    expect(view.options.map((o) => o.name)).not.toContain("Kafue Wireless");
    expect(view.canEdit).toBe(true);

    await setDealCompetitors(rep, id, { competitorIds: [] });
    row = await org.db.opportunity.findUniqueOrThrow({
      where: { id },
      select: { competitorPresent: true, score: true },
    });
    expect(row.competitorPresent).toBe(false);
    // The scoring spec docks a deal with a competitor present, so the score rises without one.
    expect(row.score).toBeGreaterThanOrEqual(withScore);
    const audits = await org.db.auditLog.count({
      where: { entity: "Opportunity", entityId: id, action: "UPDATE", actorId: rep.id },
    });
    expect(audits).toBe(2);
  });

  it("only the owner or a manager names competitors; read-only users only read", async () => {
    const id = await deal("Not yours");
    const [kafue] = await listCompetitors(rep);
    expect(
      (await caught(setDealCompetitors(rep2, id, { competitorIds: [kafue!.id] }))).code,
    ).toMatch(/FORBIDDEN|NOT_FOUND/);
    expect(
      (await caught(setDealCompetitors(readonly, id, { competitorIds: [kafue!.id] }))).code,
    ).toBe("FORBIDDEN");
    await setDealCompetitors(manager, id, { competitorIds: [kafue!.id] });
    expect((await getDealCompetitors(readonly, id)).canEdit).toBe(false);
  });

  it("refuses an unknown or retired competitor, but keeps a retired one already named", async () => {
    const id = await deal("Retired");
    const retired = await createCompetitor(admin, { name: `${TAG} Old Rival` });
    await setDealCompetitors(rep, id, { competitorIds: [retired.id] });
    await setCompetitorActive(admin, retired.id, false);
    // Still named: saving the list again keeps it.
    await setDealCompetitors(rep, id, { competitorIds: [retired.id] });
    const other = await deal("Retired 2");
    const err = await caught(setDealCompetitors(rep, other, { competitorIds: [retired.id] }));
    expect(err.fields?.competitorIds).toBe("Pick a competitor from the list.");
    const unknown = await caught(setDealCompetitors(rep, other, { competitorIds: ["nope"] }));
    expect(unknown.code).toBe("VALIDATION");
  });

  it("a deal lost to a competitor records it and names it on the deal", async () => {
    const id = await deal("Lost to");
    const [kafue] = await listCompetitors(rep);
    await changeOpportunityStage(rep, id, {
      stage: "CLOSED_LOST",
      lostReason: "Chose a competitor",
      lostToCompetitorId: kafue!.id,
    });
    const row = await org.db.opportunity.findUniqueOrThrow({
      where: { id },
      select: { lostToCompetitorId: true, competitorPresent: true, competitors: true },
    });
    expect(row.lostToCompetitorId).toBe(kafue!.id);
    expect(row.competitorPresent).toBe(true);
    expect(row.competitors.map((c) => c.competitorId)).toEqual([kafue!.id]);

    const bad = await deal("Lost to nobody");
    const err = await caught(
      changeOpportunityStage(rep, bad, {
        stage: "CLOSED_LOST",
        lostReason: "Chose a competitor",
        lostToCompetitorId: "nope",
      }),
    );
    expect(err.fields?.lostToCompetitorId).toBe("Pick a competitor from the list.");
    // Another reason ignores the competitor.
    const timing = await deal("Lost on timing");
    await changeOpportunityStage(rep, timing, {
      stage: "CLOSED_LOST",
      lostReason: "Timing",
      lostToCompetitorId: kafue!.id,
    });
    const t = await org.db.opportunity.findUniqueOrThrow({
      where: { id: timing },
      select: { lostToCompetitorId: true, competitorPresent: true },
    });
    expect(t).toEqual({ lostToCompetitorId: null, competitorPresent: false });
  });
});

describe("win rates", () => {
  it("count closed deals in the range with and without each competitor, as SQL does", async () => {
    const z = (await listCompetitors(admin)).find((c) => c.name === "Zambezi Datacom")!;
    const won = await deal("Won vs Z", "CLOSED_WON", "2026-02-10");
    const lost = await deal("Lost vs Z", "CLOSED_LOST", "2026-02-11");
    await deal("Won alone", "CLOSED_WON", "2026-02-12");
    await deal("Outside range", "CLOSED_WON", "2025-01-01");
    await deal("Still open", "PROPOSE", "2026-02-15");
    for (const id of [won, lost]) await setDealCompetitors(admin, id, { competitorIds: [z.id] });

    const view = await getCompetitorWinRates(admin, { from: "2026-02-01", to: "2026-02-28" });
    const row = view.rows.find((r) => r.name === "Zambezi Datacom")!;
    expect(row.with).toEqual({ won: 1, closed: 2, rate: 0.5 });
    expect(row.without).toEqual({ won: 1, closed: 1, rate: 1 });
    expect(view.closed).toBe(3);

    // A SQL spot-check over the same rows.
    const [sql] = await org.db.$queryRaw<{ with_won: bigint; with_closed: bigint }[]>`
      SELECT count(*) FILTER (WHERE o.stage = 'CLOSED_WON') AS with_won, count(*) AS with_closed
      FROM "Opportunity" o
      JOIN "OpportunityCompetitor" oc ON oc."opportunityId" = o.id
      WHERE o."organisationId" = ${org.id} AND oc."competitorId" = ${z.id}
        AND o.stage IN ('CLOSED_WON', 'CLOSED_LOST')
        AND o."closeDate" BETWEEN '2026-02-01' AND '2026-02-28T23:59:59.999Z'`;
    expect(Number(sql!.with_won)).toBe(row.with.won);
    expect(Number(sql!.with_closed)).toBe(row.with.closed);
  });
});

describe("head to head", () => {
  it("is on the competitor met most, with its win rate, sectors and top loss reason", async () => {
    const z = (await listCompetitors(admin)).find((c) => c.name === "Zambezi Datacom")!;
    const a = await deal("H2H won", "CLOSED_WON", "2026-03-10");
    const b = await deal("H2H lost", "CLOSED_LOST", "2026-03-11");
    const c = await deal("H2H lost 2", "CLOSED_LOST", "2026-03-12");
    for (const id of [a, b, c]) await setDealCompetitors(admin, id, { competitorIds: [z.id] });
    await org.db.opportunity.update({ where: { id: b }, data: { lostReason: "Price" } });

    const h = (await getHeadToHead(admin, { from: "2026-03-01", to: "2026-03-31" }))!;
    expect(h).toMatchObject({ id: z.id, name: "Zambezi Datacom", fromIso: "2026-03-01" });
    expect(h.met).toEqual({ won: 1, closed: 3, rate: 1 / 3 });
    expect(h.bySector).toEqual([{ sector: "RETAIL", won: 1, closed: 3, rate: 1 / 3 }]);
    expect(h.topLossReason).toEqual({ reason: "Price", count: 1 });
  });

  it("is null when no closed deal in the range named a competitor", async () => {
    expect(await getHeadToHead(admin, { from: "2020-01-01", to: "2020-01-31" })).toBeNull();
    expect(await getHeadToHead(outsider, {})).toBeNull();
  });
});

describe("isolation", () => {
  it("another organisation sees none of this organisation's competitors or deals", async () => {
    expect(await listCompetitors(outsider)).toEqual([]);
    const [kafue] = await listCompetitors(admin);
    const id = await deal("Theirs");
    expect((await caught(getDealCompetitors(outsider, id))).code).toBe("NOT_FOUND");
    expect((await caught(updateCompetitor(outsider, kafue!.id, { name: "Mine" }))).code).toBe(
      "NOT_FOUND",
    );
    const mine = await other.db.opportunity.create({
      data: {
        name: `${TAG} Outsider deal`,
        accountId: (
          await other.db.account.create({
            data: { name: `${TAG} Theirs`, sector: "RETAIL", ownerId: outsider.id },
          })
        ).id,
        ownerId: outsider.id,
        amount: 1,
        stage: "PROPOSE",
        closeDate: new Date("2026-06-30"),
      },
    });
    const err = await caught(setDealCompetitors(outsider, mine.id, { competitorIds: [kafue!.id] }));
    expect(err.code).toBe("VALIDATION");
    // The same name is free in another organisation.
    await createCompetitor(outsider, { name: "Kafue Wireless" });
  });
});
