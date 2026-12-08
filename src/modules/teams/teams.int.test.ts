import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { opportunityReadFilter } from "@/lib/rbac";
import { withReportingLine } from "@/lib/reporting-line";
import { assignStep } from "@/modules/leadgen/steps/assign";
import type { StepLead } from "@/modules/leadgen/steps/types";
import { getOpportunity } from "@/modules/pipeline/queries";
import { getTargets } from "@/modules/targets/queries";
import { setTarget } from "@/modules/targets/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { deleteTeam, saveTeam, saveTerritory, setMemberTeam } from "./mutations";
import { getTeamPerformance } from "./performance-queries";
import { getTeamsSettings, listTeamOptions, scopeToTeam } from "./queries";

// E18-02: teams with a manager, nested; a manager sees their team tree only; moves keep owners.
const TAG = `tms${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let admin: SessionUser;
let boss: SessionUser; // manages Sales (top)
let cbManager: SessionUser; // manages Copperbelt (inside Sales)
let lskManager: SessionUser; // manages Lusaka (a separate top team)
let repCb: SessionUser;
let repLsk: SessionUser;
let sales: string;
let copperbelt: string;
let lusaka: string;
let dealCb: string;
let dealLsk: string;

async function deal(owner: SessionUser, name: string) {
  const account = await org.db.account.create({
    data: { name: `${TAG} ${name} account`, sector: "RETAIL", ownerId: owner.id },
  });
  const opp = await org.db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} ${name}`,
      ownerId: owner.id,
      amount: 100_000_00,
      stage: "CLOSED_WON",
      wonAt: new Date("2031-02-01"),
      closeDate: new Date("2031-02-10"),
    },
  });
  return opp.id;
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  boss = await org.user("boss", "MANAGER");
  cbManager = await org.user("cbm", "MANAGER");
  lskManager = await org.user("lskm", "MANAGER");
  repCb = await org.user("repcb", "REP");
  repLsk = await org.user("replsk", "REP");
  dealCb = await deal(repCb, "copper deal");
  dealLsk = await deal(repLsk, "lusaka deal");
});

afterAll(async () => {
  await org?.remove();
});

describe("an organisation with no teams", () => {
  it("leaves every manager unbounded, exactly as before teams", async () => {
    const m = await withReportingLine(cbManager);
    expect(m.reportIds).toBeNull();
    expect(await getOpportunity(m, dealLsk)).not.toBeNull();
    expect(await listTeamOptions(admin)).toEqual([]);
  });
});

describe("teams and reporting lines", () => {
  it("lets an admin build a nested tree with managers, and audits it", async () => {
    sales = (await saveTeam(admin, { name: "Sales", managerId: boss.id })).id;
    copperbelt = (
      await saveTeam(admin, { name: "Copperbelt", managerId: cbManager.id, parentTeamId: sales })
    ).id;
    lusaka = (await saveTeam(admin, { name: "Lusaka", managerId: lskManager.id })).id;
    await setMemberTeam(admin, { userId: repCb.id, teamId: copperbelt });
    await setMemberTeam(admin, { userId: repLsk.id, teamId: lusaka });

    const view = await getTeamsSettings(admin);
    expect(view.teams.map((t) => [t.name, t.depth])).toEqual([
      ["Lusaka", 0],
      ["Sales", 0],
      ["Copperbelt", 1],
    ]);
    expect(view.teams.find((t) => t.id === copperbelt)?.members.map((m) => m.id)).toEqual([
      repCb.id,
    ]);
    expect(await org.db.teamMember.count({ where: { userId: repCb.id, teamId: copperbelt } })).toBe(
      1,
    );
    expect(await org.db.auditLog.count({ where: { entity: "Team" } })).toBe(3);
    expect(await org.db.auditLog.count({ where: { entity: "TeamMember" } })).toBe(2);
  });

  it("refuses a team inside its own subtree, a duplicate name and a non-manager", async () => {
    expect(
      (await caught(saveTeam(admin, { id: sales, name: "Sales", parentTeamId: copperbelt }))).fields
        ?.parentTeamId,
    ).toMatch(/inside itself/);
    expect((await caught(saveTeam(admin, { name: "Sales" }))).fields?.name).toMatch(/already/);
    expect(
      (await caught(saveTeam(admin, { name: "X", managerId: repCb.id }))).fields?.managerId,
    ).toMatch(/manager or admin/);
  });

  it("only lets an admin change teams", async () => {
    expect((await caught(saveTeam(boss, { name: "Mine" }))).code).toBe("FORBIDDEN");
    expect((await caught(setMemberTeam(repCb, { userId: repCb.id, teamId: lusaka }))).code).toBe(
      "FORBIDDEN",
    );
  });

  it("a manager cannot read another team's deal; a parent team's manager sees below", async () => {
    const cb = await withReportingLine(cbManager);
    expect(cb.reportIds?.slice().sort()).toEqual([cbManager.id, repCb.id].sort());
    expect(await getOpportunity(cb, dealCb)).not.toBeNull();
    expect(await getOpportunity(cb, dealLsk)).toBeNull();
    const seen = await org.db.opportunity.findMany({
      where: opportunityReadFilter(cb),
      select: { id: true },
    });
    expect(seen.map((o) => o.id)).toEqual([dealCb]);

    const top = await withReportingLine(boss);
    expect(await getOpportunity(top, dealCb)).not.toBeNull();
    expect(await getOpportunity(top, dealLsk)).toBeNull();

    // Admins are never bounded.
    expect(await getOpportunity(await withReportingLine(admin), dealLsk)).not.toBeNull();
  });

  it("moving a person keeps who owns their records, and the new manager sees them at once", async () => {
    await setMemberTeam(admin, { userId: repCb.id, teamId: lusaka });
    expect((await org.db.opportunity.findFirstOrThrow({ where: { id: dealCb } })).ownerId).toBe(
      repCb.id,
    );
    expect(await getOpportunity(await withReportingLine(lskManager), dealCb)).not.toBeNull();
    expect(await org.db.teamMember.count({ where: { userId: repCb.id } })).toBe(1);
    await setMemberTeam(admin, { userId: repCb.id, teamId: copperbelt });
  });

  it("scopes a page to a team, never wider than the user may see", async () => {
    const { user: scoped, teamId } = await scopeToTeam(admin, lusaka);
    expect(teamId).toBe(lusaka);
    expect(await getOpportunity(scoped, dealCb)).toBeNull();
    expect(await getOpportunity(scoped, dealLsk)).not.toBeNull();
    // An unknown team is ignored, not an error.
    expect((await scopeToTeam(admin, "nope")).teamId).toBeNull();
    // Copperbelt's manager filtering to Lusaka sees nothing: a filter never widens.
    const cb = (await scopeToTeam(await withReportingLine(cbManager), lusaka)).user;
    expect(await getOpportunity(cb, dealLsk)).toBeNull();
  });

  it("sets team targets and shows each team's attainment, bounded for a team manager", async () => {
    await setTarget(admin, { teamId: sales, period: "2031-Q1", amount: "2000" });
    const all = await getTargets(admin, "2031-Q1", new Date("2031-02-15T09:00:00Z"));
    const salesRow = all.teams.find((t) => t.teamId === sales);
    expect(salesRow).toMatchObject({ target: 2000_00, closed: 100_000_00 });

    const cb = await withReportingLine(cbManager);
    const mine = await getTargets(cb, "2031-Q1", new Date("2031-02-15T09:00:00Z"));
    expect(mine.rows.map((r) => r.userId).sort()).toEqual([cbManager.id, repCb.id].sort());
    expect(mine.teams.map((t) => t.teamId)).toEqual([copperbelt]);
    expect(
      (await caught(setTarget(cb, { userId: repLsk.id, period: "2031-Q1", amount: "5" }))).code,
    ).toBe("FORBIDDEN");
  });

  it("shows team performance per person and per team, within the manager's tree", async () => {
    const at = new Date("2031-02-15T09:00:00Z");
    const all = await getTeamPerformance(admin, "2031-Q1", at);
    expect(all.people.find((p) => p.userId === repCb.id)).toMatchObject({
      won: 100_000_00,
      wonCount: 1,
      team: "Copperbelt",
    });
    expect(all.teams.find((t) => t.teamId === sales)?.card).toMatchObject({
      won: 100_000_00,
      target: 2000_00,
    });
    const cb = await getTeamPerformance(await withReportingLine(cbManager), "2031-Q1", at);
    expect(cb.people.map((p) => p.userId).sort()).toEqual([cbManager.id, repCb.id].sort());
    expect(cb.teams.map((t) => t.teamId)).toEqual([copperbelt]);
    expect((await caught(getTeamPerformance(repCb, "2031-Q1", at))).code).toBe("FORBIDDEN");
  });

  it("deleting a team leaves its people teamless with their records, and lifts its children", async () => {
    const tmp = (await saveTeam(admin, { name: "Temp", parentTeamId: sales })).id;
    const inner = (await saveTeam(admin, { name: "Inner", parentTeamId: tmp })).id;
    await setMemberTeam(admin, { userId: repLsk.id, teamId: tmp });
    await deleteTeam(admin, { id: tmp });
    expect((await org.db.team.findFirstOrThrow({ where: { id: inner } })).parentTeamId).toBe(sales);
    expect(
      (await org.db.membership.findFirstOrThrow({ where: { userId: repLsk.id } })).teamId,
    ).toBeNull();
    expect((await org.db.opportunity.findFirstOrThrow({ where: { id: dealLsk } })).ownerId).toBe(
      repLsk.id,
    );
    await deleteTeam(admin, { id: inner });
    await setMemberTeam(admin, { userId: repLsk.id, teamId: lusaka });
  });
});

describe("territories and assignment", () => {
  const lead = (o: Partial<StepLead>): StepLead =>
    ({
      ownerId: null,
      sector: null,
      status: "NEW",
      enrichment: {},
      ...o,
    }) as StepLead;

  it("gives a new pool lead to the least-loaded person in the territory's team", async () => {
    await org.db.sectorOption.create({ data: { key: "mining", name: "Mining", order: 1 } });
    await saveTerritory(admin, {
      name: "Copperbelt mines",
      regions: ["Kitwe", "Ndola"],
      sectors: ["mining"],
      teamId: copperbelt,
    });
    const ctx = {
      organisationId: org.id,
      db: org.db,
      now: new Date(),
      actorId: null,
      signal: new AbortController().signal,
    };
    const at = new Date().toISOString();
    const patch = await assignStep.run(
      lead({ sector: "mining", enrichment: { city: { value: "kitwe", at } } }),
      ctx,
    );
    expect(patch).toEqual({ ownerId: repCb.id });
    // An owner already found stands; a lead outside every territory stays in the pool.
    expect(await assignStep.run(lead({ ownerId: repLsk.id, sector: "mining" }), ctx)).toEqual({});
    expect(
      await assignStep.run(lead({ enrichment: { city: { value: "Lusaka", at } } }), ctx),
    ).toEqual({});
  });

  it("refuses a territory with no region or sector, or a sector not in the list", async () => {
    expect((await caught(saveTerritory(admin, { name: "Empty" }))).fields?.regions).toBeTruthy();
    expect(
      (await caught(saveTerritory(admin, { name: "Odd", sectors: ["nope"] }))).fields?.sectors,
    ).toBeTruthy();
  });
});
