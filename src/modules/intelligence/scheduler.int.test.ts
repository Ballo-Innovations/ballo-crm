import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

import { countUnscoredDeals } from "./mutations";
import { schedulerTick, withSchedulerLock } from "./scheduler";

// The scheduler runs in every app instance. With two instances the nightly job must still run
// once: each tick takes a Postgres advisory lock, and an instance that cannot get it skips.
const TAG = `sl${Date.now().toString(36)}`;
let org: TestOrg;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  const admin = await org.user("admin", "ADMIN");
  const account = await org.db.account.create({
    data: { name: `${TAG} Co`, sector: "MINING", lifecycle: "ACTIVE", ownerId: admin.id },
  });
  await org.db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} deal`,
      amount: 100_00,
      stage: "QUALIFY",
      ownerId: admin.id,
      closeDate: new Date(Date.now() + 30 * 86_400_000),
    },
  });
});

afterAll(async () => {
  await org?.remove();
});

/** A run that does not finish until `release` is called, counting how often it started. */
function gatedRun() {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const run = { starts: 0, release, started: Promise.withResolvers<void>() };
  const work = async () => {
    run.starts += 1;
    run.started.resolve();
    await gate;
    return "done" as const;
  };
  return { run, work };
}

describe("scheduler lock", () => {
  it("two concurrent runs: one does the work, the other skips", async () => {
    const { run, work } = gatedRun();
    const first = withSchedulerLock(work);
    await run.started.promise; // the first instance holds the lock
    const second = await withSchedulerLock(work);
    run.release();
    expect(await first).toBe("done");
    expect(second).toBe("locked");
    expect(run.starts).toBe(1);
  });

  it("a scheduler tick skips while another instance holds the lock, and scores nothing", async () => {
    const { run, work } = gatedRun();
    const holder = withSchedulerLock(work);
    await run.started.promise;
    expect(await schedulerTick()).toBe("locked");
    expect(await countUnscoredDeals(org.db)).toBe(1);
    run.release();
    await holder;
  });

  it("the lock is given back when a run ends, so the next run gets it", async () => {
    expect(await withSchedulerLock(async () => "first")).toBe("first");
    expect(await withSchedulerLock(async () => "second")).toBe("second");
  });

  it("the lock is given back when a run fails", async () => {
    await expect(
      withSchedulerLock(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await withSchedulerLock(async () => "after")).toBe("after");
  });
});
