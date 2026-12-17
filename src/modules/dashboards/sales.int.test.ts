import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { listBoard } from "@/modules/pipeline/queries";
import { buildBoard, parseBoardParams } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getSalesDashboard } from "./queries";

// E6-05: stage totals equal the kanban column totals; a rep sees their own team's data and a
// manager sees all.
const TAG = `sd${Date.now().toString(36)}`;
const NOW = new Date();
const DAY = 86_400_000;
let org: TestOrg;
let rep: SessionUser;
let teammate: SessionUser;
let outsider: SessionUser;
let manager: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  teammate = await org.user("mate", "REP", `${TAG}-a`);
  outsider = await org.user("out", "REP", `${TAG}-b`);
  manager = await org.user("manager", "MANAGER", null);
  const account = async (owner: SessionUser) => {
    const a = await org.db.account.create({
      data: { name: `${TAG} ${owner.name}`, sector: "RETAIL", ownerId: owner.id },
    });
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
    org.db.opportunity.create({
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
  await org.remove();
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
    // Weighted is the sum of the deals' stored weighted values (the scoring spec's
    // `weighted_value`, dashboards spec "Weighted value"), as on the kanban since #105. The
    // deals above are stored with a weighted value of a third of their amount.
    expect(d.stages.map((s) => s.weighted)).toEqual([
      Math.round(100_000_00 / 3),
      0,
      Math.round(400_000_00 / 3),
      Math.round(800_000_00 / 3),
    ]);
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

// Page review (E22-05): a second pipeline's stages show only to someone with a deal in it, and
// its funnel runs on its own, ending in won under its own name.
describe("pipelines in view", () => {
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
    const account = await org.db.account.create({
      data: { name: `${TAG} renewing`, sector: "RETAIL", ownerId: teammate.id },
    });
    await org.db.opportunity.create({
      data: {
        accountId: account.id,
        ownerId: teammate.id,
        name: `${TAG} renewal`,
        stage: "RENEWAL_DUE",
        pipelineKey: "RENEWALS",
        amount: 200_000_00,
        weightedValue: 100_000_00,
        closeDate: new Date(NOW.getTime() + 30 * DAY),
        lastActivityAt: NOW,
      },
    });
  });

  it("leaves another pipeline's stages out for someone with no deal in it", async () => {
    const d = await getSalesDashboard(outsider, NOW);
    expect(d.pipelines.map((p) => p.key)).toEqual(["MAIN"]);
    expect(d.stages.map((s) => s.stage)).not.toContain("RENEWAL_DUE");
    expect(d.funnel.some((f) => f.pipeline)).toBe(false);
  });

  it("shows it, with its own funnel, to someone who has a deal in it", async () => {
    const d = await getSalesDashboard(manager, NOW);
    expect(d.pipelines.map((p) => p.key)).toEqual(["MAIN", "RENEWALS"]);
    expect(d.stages.find((s) => s.stage === "RENEWAL_DUE")).toMatchObject({
      count: 1,
      pipeline: "RENEWALS",
    });
    expect(
      d.funnel.filter((f) => f.pipeline === "RENEWALS").map((f) => [f.step, f.label, f.count]),
    ).toEqual([
      ["RENEWAL_DUE", "Renewal due", 1],
      ["CLOSED_WON", "Renewed", 0],
    ]);
  });
});
