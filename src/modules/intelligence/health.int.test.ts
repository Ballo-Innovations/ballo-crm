import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";

import { recomputeOpportunity, rollUpAccountHealth } from "./mutations";
import type { ScoreExplanation } from "./types";

// E2-06: the roll-up job stores Account.healthScore = lifecycle x (1 - open escalations x 0.1)
// and the account's open deals follow.
const TAG = `hr${Date.now().toString(36)}`;
let userId = "";
const ids = { active: "", prospect: "", atRisk: "" };
let dealId = "";

const health = async (id: string) =>
  (await db.account.findUniqueOrThrow({ where: { id }, select: { healthScore: true } }))
    .healthScore;

beforeAll(async () => {
  const u = await db.user.create({
    data: { email: `${TAG}@test.local`, name: TAG, password: "x", role: "REP" },
  });
  userId = u.id;
  const mk = async (name: string, lifecycle: "ACTIVE" | "PROSPECT" | "AT_RISK") =>
    (
      await db.account.create({
        // healthScore is left at the column default (1.0) so the job has something to correct.
        data: { name: `${TAG} ${name}`, sector: "ENERGY", lifecycle, ownerId: u.id },
      })
    ).id;
  ids.active = await mk("Active Co", "ACTIVE");
  ids.prospect = await mk("Prospect Co", "PROSPECT");
  ids.atRisk = await mk("At Risk Co", "AT_RISK");
  await db.engagementEvent.createMany({
    data: [
      { accountId: ids.active, type: "NOTE", title: "Outage", meta: { escalation: "OPEN" } },
      { accountId: ids.active, type: "NOTE", title: "Billing", meta: { escalation: "OPEN" } },
      { accountId: ids.active, type: "NOTE", title: "Old", meta: { escalation: "RESOLVED" } },
      { accountId: ids.active, type: "MEETING", title: "Review" },
    ],
  });
  dealId = (
    await db.opportunity.create({
      data: {
        accountId: ids.active,
        name: `${TAG} deal`,
        amount: 100_000_00,
        stage: "NEGOTIATE",
        ownerId: u.id,
        closeDate: new Date(Date.now() + 30 * 86_400_000),
      },
    })
  ).id;
});

afterAll(async () => {
  const accountIds = Object.values(ids);
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accountIds } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: accountIds } } });
  await db.account.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { id: userId } });
});

describe("rollUpAccountHealth", () => {
  it("stores lifecycle x (1 - open escalations x 0.1) for every account", async () => {
    const out = await rollUpAccountHealth();
    expect(out.accounts).toBeGreaterThanOrEqual(3);
    expect(out.changed).toBeGreaterThanOrEqual(3);
    expect(await health(ids.active)).toBe(0.8); // 1.0 x (1 - 2 x 0.1); the resolved one is ignored
    expect(await health(ids.prospect)).toBe(0.8);
    expect(await health(ids.atRisk)).toBe(0.5);
  });

  it("changes nothing when run again", async () => {
    const again = await rollUpAccountHealth({ accountIds: Object.values(ids) });
    expect(again).toEqual({ accounts: 3, changed: 0 });
  });

  it("rescores the account's open deals with the new health", async () => {
    const stored = await db.opportunity.findUniqueOrThrow({
      where: { id: dealId },
      select: { explanation: true },
    });
    const factor = (stored.explanation as unknown as ScoreExplanation).factors.find(
      (f) => f.key === "health",
    )!;
    expect(factor).toMatchObject({
      value: 0.8,
      label: "Account health: Active, 2 open escalations",
    });
  });

  it("resolving an escalation raises the health and the deal's score on the next run", async () => {
    const before = await db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    await db.engagementEvent.updateMany({
      where: { accountId: ids.active, title: "Outage" },
      data: { meta: { escalation: "RESOLVED" } },
    });
    const out = await rollUpAccountHealth({ accountIds: [ids.active] });
    expect(out).toEqual({ accounts: 1, changed: 1 });
    expect(await health(ids.active)).toBe(0.9);
    const after = await db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    expect(after.score).toBeGreaterThan(before.score);
  });

  it("a recompute on its own reads the live escalation count, not a stale stored value", async () => {
    await db.account.update({ where: { id: ids.active }, data: { healthScore: 0.1 } });
    const out = await recomputeOpportunity(dealId);
    expect(out!.factors.find((f) => f.key === "health")!.value).toBe(0.9);
  });
});
