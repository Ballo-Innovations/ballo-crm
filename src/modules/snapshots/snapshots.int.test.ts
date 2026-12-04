import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runWeeklySnapshot, takeSnapshot, takeSnapshotNow } from "./mutations";
import { getSnapshots, lastQuarterAccuracy } from "./queries";

// E17-04: snapshots store the forecast and every open deal; the weekly job is idempotent for a
// week; What changed compares two; accuracy shows once a period has closed.
const TAG = `sn${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let accountId: string;

const deal = (o: Record<string, unknown>) =>
  org.db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} deal`,
      ownerId: rep.id,
      amount: 100_000_00,
      stage: "PROPOSE",
      grade: "GOLD",
      weightedValue: 50_000_00,
      closeDate: new Date("2031-02-20"),
      ...o,
    },
  });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  accountId = (
    await org.db.account.create({ data: { name: `${TAG} Co`, sector: "RETAIL", ownerId: rep.id } })
  ).id;
});

afterAll(async () => {
  await org?.remove();
});

describe("taking snapshots", () => {
  it("stores the quarter's forecast and every open deal, equal to the database", async () => {
    await deal({ name: `${TAG} A` });
    await deal({ name: `${TAG} B`, grade: "SILVER", weightedValue: 20_000_00 });
    await deal({ name: `${TAG} Won`, stage: "CLOSED_WON", amount: 70_000_00, weightedValue: 0 });
    await deal({
      name: `${TAG} Later`,
      closeDate: new Date("2031-08-01"),
      weightedValue: 5_000_00,
    });
    const s = await takeSnapshot(org.db, new Date("2031-02-03T08:00:00Z"));
    const row = await org.db.forecastSnapshot.findUniqueOrThrow({
      where: { id: s.id },
      include: { deals: true },
    });
    expect(row).toMatchObject({
      periodStart: new Date("2031-01-01T00:00:00Z"),
      periodEnd: new Date("2031-04-01T00:00:00Z"),
      commit: BigInt(50_000_00),
      bestCase: BigInt(70_000_00),
      closed: BigInt(70_000_00),
      weighted: BigInt(75_000_00),
    });
    const open = await org.db.opportunity.count({
      where: { stage: { in: ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"] } },
    });
    expect(row.deals.filter((d) => d.stage !== "CLOSED_WON")).toHaveLength(open);
    expect(row.deals.some((d) => d.stage === "CLOSED_WON")).toBe(true);
  });

  it("the weekly job takes one a week, and running it again that week does nothing", async () => {
    await org.db.forecastSnapshot.deleteMany({});
    expect(await runWeeklySnapshot(org.id, new Date("2031-02-10T06:00:00Z"))).toBe(true); // Mon
    expect(await runWeeklySnapshot(org.id, new Date("2031-02-12T06:00:00Z"))).toBe(false); // Wed
    expect(await runWeeklySnapshot(org.id, new Date("2031-02-16T23:00:00Z"))).toBe(false); // Sun
    expect(await runWeeklySnapshot(org.id, new Date("2031-02-17T00:10:00Z"))).toBe(true); // next Mon
    expect(await org.db.forecastSnapshot.count({})).toBe(2);
  });

  it("a manager takes one now, audited; a rep cannot", async () => {
    const s = await takeSnapshotNow(manager, new Date("2031-02-18T09:00:00Z"));
    expect(
      await platformDb.auditLog.count({ where: { entity: "ForecastSnapshot", entityId: s.id } }),
    ).toBe(1);
    expect((await caught(takeSnapshotNow(rep))).code).toBe("FORBIDDEN");
  });
});

describe("What changed and accuracy", () => {
  it("compares the latest two by default, with the deals behind each bar", async () => {
    await org.db.forecastSnapshot.deleteMany({});
    await org.db.opportunity.deleteMany({});
    const a = await deal({ name: `${TAG} Grows`, amount: 100_000_00 });
    const b = await deal({ name: `${TAG} Wins`, amount: 300_000_00 });
    await takeSnapshot(org.db, new Date("2031-02-03T08:00:00Z"));
    await org.db.opportunity.update({ where: { id: a.id }, data: { amount: 150_000_00 } });
    await org.db.opportunity.update({ where: { id: b.id }, data: { stage: "CLOSED_WON" } });
    await deal({ name: `${TAG} New`, amount: 20_000_00 });
    await takeSnapshot(org.db, new Date("2031-02-10T08:00:00Z"));

    const view = await getSnapshots(manager, {}, new Date("2031-02-11T00:00:00Z"));
    expect(view.snapshots).toHaveLength(2);
    expect(view.diff).toMatchObject({ from: 400_000_00, to: 170_000_00 });
    const byKind = Object.fromEntries(view.diff!.bars.map((x) => [x.kind, x]));
    expect(byKind.WON).toMatchObject({ total: -300_000_00, deals: [{ name: `${TAG} Wins` }] });
    expect(byKind.AMOUNT_UP).toMatchObject({ total: 50_000_00 });
    expect(byKind.ADDED).toMatchObject({ total: 20_000_00, deals: [{ name: `${TAG} New` }] });
    expect(view.canTake).toBe(true);

    // Picking the same snapshot twice compares nothing.
    const same = await getSnapshots(manager, { from: view.toId, to: view.toId });
    expect(same.diff).toBeNull();
  });

  it("accuracy for a closed quarter is closed over the commit taken at its start; none without a snapshot", async () => {
    const may = new Date("2031-05-02T00:00:00Z"); // Q2: last quarter is Q1 2031
    // Q1 had snapshots on 3 Feb and 10 Feb, more than 14 days in: no start-of-quarter snapshot.
    expect(await lastQuarterAccuracy(org.db, may)).toEqual({
      status: "NO_SNAPSHOT",
      periodLabel: "Q1 2031",
    });

    const start = await takeSnapshot(org.db, new Date("2031-01-05T08:00:00Z"));
    const commit = Number(
      (await org.db.forecastSnapshot.findUniqueOrThrow({ where: { id: start.id } })).commit,
    );
    const won = await org.db.opportunity.aggregate({
      where: {
        stage: "CLOSED_WON",
        closeDate: { gte: new Date("2031-01-01"), lt: new Date("2031-04-01") },
      },
      _sum: { amount: true },
    });
    const acc = await lastQuarterAccuracy(org.db, may);
    expect(acc).toMatchObject({
      status: "OK",
      periodLabel: "Q1 2031",
      commit,
      closed: won._sum.amount,
    });
    if (acc.status === "OK") expect(acc.accuracy).toBeCloseTo((won._sum.amount ?? 0) / commit, 6);
  });

  it("a rep cannot open the company-wide comparison", async () => {
    expect((await caught(getSnapshots(rep, {}))).code).toBe("FORBIDDEN");
  });
});
