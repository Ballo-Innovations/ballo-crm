import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { setTarget } from "./mutations";
import { getTargets } from "./queries";

// E17-03, ADR-005: another organisation cannot see, set or be matched against this one's targets.
const TAG = `tgi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2031-02-10T09:00:00Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let a: TestOrg;
let b: TestOrg;
let repA: SessionUser;
let managerB: SessionUser;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  const managerA = await a.user("mgr", "MANAGER");
  repA = await a.user("rep", "REP");
  managerB = await b.user("mgr", "MANAGER");
  await setTarget(managerA, { userId: repA.id, period: "2031-Q1", amount: "1000" });
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("targets across organisations", () => {
  it("B's manager cannot set a target for A's rep, and B's view has nobody from A", async () => {
    expect(
      (await caught(setTarget(managerB, { userId: repA.id, period: "2031-Q1", amount: "5" }))).code,
    ).toBe("VALIDATION");
    const view = await getTargets(managerB, "2031-Q1", NOW);
    expect(view.rows.map((r) => r.userId)).toEqual([managerB.id]);
    expect(view.total.target).toBeNull();
    expect(await b.db.target.count({})).toBe(0);
    expect(await a.db.target.count({ where: { userId: repA.id } })).toBe(1);
  });
});
