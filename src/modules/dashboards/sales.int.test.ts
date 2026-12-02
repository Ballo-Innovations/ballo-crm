import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { listBoard } from "@/modules/pipeline/queries";
import { buildBoard, parseBoardParams } from "@/modules/pipeline/service";

import { getSalesDashboard } from "./queries";

// E6-05: stage totals equal the kanban column totals; a rep sees their own team's data and a
// manager sees all.
const TAG = `sd${Date.now().toString(36)}`;
const NOW = new Date();
const DAY = 86_400_000;
let rep: SessionUser;
let teammate: SessionUser;
let outsider: SessionUser;
let manager: SessionUser;
const accountIds: string[] = [];

beforeAll(async () => {
  const mk = async (suffix: string, role: "REP" | "MANAGER", teamId: string | null) => {
    const u = await db.user.create({
      data: {
        email: `${TAG}-${suffix}@test.local`,
        name: `${TAG} ${suffix}`,
        password: "x",
        role,
        teamId,
      },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", "REP", `${TAG}-a`);
  teammate = await mk("mate", "REP", `${TAG}-a`);
  outsider = await mk("out", "REP", `${TAG}-b`);
  manager = await mk("manager", "MANAGER", null);
  const account = async (owner: SessionUser) => {
    const a = await db.account.create({
      data: { name: `${TAG} ${owner.name}`, sector: "RETAIL", ownerId: owner.id },
    });
    accountIds.push(a.id);
    return a.id;
  };
  const mine = await account(rep);
  const theirs = await account(teammate);
  const other = await account(outsider);
  const deal = (
    accountId: string,
    ownerId: string,
    name: string,
    stage: "QUALIFY" | "PROPOSE" | "NEGOTIATE" | "CLOSED_WON" | "CLOSED_LOST",
    amount: number,
    quietDays = 1,
  ) =>
    db.opportunity.create({
      data: {
        accountId,
        ownerId,
        name: `${TAG} ${name}`,
        stage,
        amount,
        weightedValue: Math.round(amount / 3),
        closeDate: new Date(NOW.getTime() + 30 * DAY),
        lastActivityAt: new Date(NOW.getTime() - quietDays * DAY),
      },
    });
  await deal(mine, rep.id, "q1", "QUALIFY", 100_000_00);
  await deal(mine, rep.id, "p1", "PROPOSE", 400_000_00, 20);
  await deal(mine, rep.id, "won", "CLOSED_WON", 900_000_00);
  await deal(theirs, teammate.id, "n1", "NEGOTIATE", 800_000_00);
  await deal(theirs, teammate.id, "lost", "CLOSED_LOST", 50_000_00);
  await deal(other, outsider.id, "x1", "NEGOTIATE", 777_000_00);
});

afterAll(async () => {
  await db.opportunity.deleteMany({ where: { accountId: { in: accountIds } } });
  await db.account.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({
    where: { id: { in: [rep.id, teammate.id, outsider.id, manager.id] } },
  });
});

const kanban = async (user: SessionUser) =>
  buildBoard((await listBoard(user, parseBoardParams({}))).cards).map((c) => ({
    stage: c.stage,
    count: c.count,
    total: c.total,
    weighted: c.weighted,
  }));

describe("getSalesDashboard", () => {
  it("a rep's stage totals equal their kanban column totals", async () => {
    const d = await getSalesDashboard(rep, NOW);
    expect(d.stages).toEqual(await kanban(rep));
    expect(d.stages.map((s) => [s.stage, s.count, s.total])).toEqual([
      ["QUALIFY", 1, 100_000_00],
      ["DISCOVER", 0, 0],
      ["PROPOSE", 1, 400_000_00],
      ["NEGOTIATE", 1, 800_000_00],
    ]);
    // Weighted by stage probability, as on the kanban: 10%, 50% and 75%.
    expect(d.stages.map((s) => s.weighted)).toEqual([10_000_00, 0, 200_000_00, 600_000_00]);
  });

  it("a rep sees their own team's deals and nobody else's", async () => {
    const d = await getSalesDashboard(rep, NOW);
    expect(d.open.count).toBe(3);
    expect(d.leaderboard.map((r) => r.owner).sort()).toEqual([`${TAG} mate`, `${TAG} rep`]);
    expect(d.leaderboard[0]).toMatchObject({ owner: `${TAG} rep`, won: 900_000_00, winRate: 1 });
    expect(d.leaderboard[1]).toMatchObject({ owner: `${TAG} mate`, won: 0, winRate: 0 });
    expect(d.stale.map((s) => s.name)).toEqual([`${TAG} p1`]);
    expect(d.stale[0]!.daysQuiet).toBe(20);
    expect(d.funnel.map((f) => f.count)).toEqual([5, 3, 3, 2, 1]);
  });

  it("a manager's totals cover every team and still equal the kanban's", async () => {
    const d = await getSalesDashboard(manager, NOW);
    expect(d.stages).toEqual(await kanban(manager));
    expect(d.leaderboard.some((r) => r.owner === `${TAG} out`)).toBe(true);
    const negotiate = d.stages.find((s) => s.stage === "NEGOTIATE")!;
    expect(negotiate.total).toBeGreaterThanOrEqual(800_000_00 + 777_000_00);
  });

  it("the other team's rep sees only their own", async () => {
    const d = await getSalesDashboard(outsider, NOW);
    expect(d.open).toMatchObject({ count: 1, total: 777_000_00 });
  });
});
