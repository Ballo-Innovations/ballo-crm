import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runWeeklySnapshot, takeSnapshot } from "./mutations";
import { getSnapshots } from "./queries";

// E17-04, ADR-005: a snapshot holds one organisation's deals only, and another organisation
// cannot see or compare it.
const TAG = `sni${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let managerB: SessionUser;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  const rep = await a.user("rep", "REP");
  managerB = await b.user("mgr", "MANAGER");
  const account = await a.db.account.create({
    data: { name: `${TAG} Co`, sector: "RETAIL", ownerId: rep.id },
  });
  await a.db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} A deal`,
      ownerId: rep.id,
      amount: 5,
      closeDate: new Date("2031-02-01"),
    },
  });
  await takeSnapshot(a.db, new Date("2031-02-03T08:00:00Z"));
  await takeSnapshot(a.db, new Date("2031-02-10T08:00:00Z"));
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("snapshots across organisations", () => {
  it("B sees none of A's snapshots, cannot compare them by id, and B's job snapshots only B", async () => {
    const aIds = (await a.db.forecastSnapshot.findMany({ select: { id: true } })).map((s) => s.id);
    const view = await getSnapshots(managerB, { from: aIds[0], to: aIds[1] });
    expect(view.snapshots).toEqual([]);
    expect(view.diff).toBeNull();
    expect(await runWeeklySnapshot(b.id, new Date("2031-02-10T09:00:00Z"))).toBe(true);
    const bDeals = await b.db.forecastSnapshotDeal.count({});
    expect(bDeals).toBe(0);
    expect(await a.db.forecastSnapshot.count({})).toBe(2);
  });
});
