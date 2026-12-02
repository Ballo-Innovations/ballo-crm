import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";

import { engagementByMonth, listEngagementEvents } from "./queries";
import { lusakaDate, parseEngagementListParams } from "./service";

// E3-06 against a real database: events per month split by type for the last 12 months, with
// monthly totals that match the event log under the same filters, scoped to what the user sees.
const TAG = `ec${Date.now().toString(36)}`;
const NOW = new Date("2026-11-30T10:00:00.000Z");
const userIds: string[] = [];
let rep: SessionUser;
const accountIds: string[] = [];

beforeAll(async () => {
  const mk = async (s: string, teamId: string) => {
    const u = await db.user.create({
      data: {
        email: `${TAG}-${s}@test.local`,
        name: `User ${s}`,
        password: "x",
        role: "REP",
        teamId,
      },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", `${TAG}-a`);
  const otherRep = await mk("other", `${TAG}-b`);
  const mine = await db.account.create({
    data: { name: `${TAG} Copperbelt Mining`, sector: "MINING", ownerId: rep.id },
  });
  const theirs = await db.account.create({
    data: { name: `${TAG} Other Bank`, sector: "BANKING", ownerId: otherRep.id },
  });
  accountIds.push(mine.id, theirs.id);
  const ev = (accountId: string, type: "DC_TOUR" | "DEMO" | "CALL" | "NOTE", at: string) => ({
    accountId,
    type,
    title: `${TAG} ${type}`,
    occurredAt: new Date(at),
  });
  await db.engagementEvent.createMany({
    data: [
      ev(mine.id, "DC_TOUR", "2026-11-20T09:00:00Z"),
      ev(mine.id, "DEMO", "2026-11-21T09:00:00Z"),
      ev(mine.id, "CALL", "2026-11-22T09:00:00Z"),
      ev(mine.id, "NOTE", "2026-06-03T09:00:00Z"),
      ev(mine.id, "CALL", "2025-10-31T09:00:00Z"), // older than the 12 months
      ev(theirs.id, "DEMO", "2026-11-20T09:00:00Z"), // another team's account
    ],
  });
});

afterAll(async () => {
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accountIds } } });
  await db.account.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("engagementByMonth", () => {
  it("counts the user's visible events per month and type for the last 12 months", async () => {
    const months = await engagementByMonth(rep, parseEngagementListParams({ q: TAG }), NOW);
    expect(months[0]?.key).toBe("2025-12");
    expect(months.at(-1)?.key).toBe("2026-11");
    const nov = months.at(-1)!;
    expect(nov.total).toBe(3);
    expect(nov.byType).toMatchObject({ DC_TOUR: 1, DEMO: 1, CALL: 1 });
    expect(months.find((m) => m.key === "2026-06")?.byType.NOTE).toBe(1);
    expect(months.reduce((n, m) => n + m.total, 0)).toBe(4);
  });

  it("matches the event log, month by month, under the same filters", async () => {
    for (const raw of [{ q: TAG }, { q: TAG, types: "CALL" }]) {
      const params = parseEngagementListParams(raw);
      const months = await engagementByMonth(rep, params, NOW);
      const log = await listEngagementEvents(rep, { ...params, page: 1 });
      const fromLog = new Map<string, number>();
      for (const r of log.rows) {
        const key = lusakaDate(r.occurredAt).slice(0, 7);
        if (months.some((m) => m.key === key)) fromLog.set(key, (fromLog.get(key) ?? 0) + 1);
      }
      for (const m of months) expect(m.total).toBe(fromLog.get(m.key) ?? 0);
    }
  });

  it("is all zeros when no event matches", async () => {
    const params = parseEngagementListParams({ q: `${TAG}-none` });
    const months = await engagementByMonth(rep, params, NOW);
    expect(months).toHaveLength(12);
    expect(months.every((m) => m.total === 0)).toBe(true);
  });
});
