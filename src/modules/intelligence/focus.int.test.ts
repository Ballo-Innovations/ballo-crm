import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";

import { listFocus } from "./queries";

// E4-06: top 5 for a rep (their own deals), top 10 for a manager (every deal they can see),
// ranked by weighted value x urgency.
const TAG = `fl${Date.now().toString(36)}`;
const DAY = 86_400_000;
// Mid-morning UTC today: "closes in N days" counts Lusaka calendar days, so a time near
// midnight would make the labels a day out.
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`);
let rep: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let accountId = "";
// Far bigger than any other weighted value in the database (and still inside a 32-bit column),
// so these deals are always the top of any list.
const HUGE = 900_000_000;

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
  rep = await mk("rep", "REP", `${TAG}-team`);
  otherRep = await mk("other", "REP", `${TAG}-team`);
  manager = await mk("manager", "MANAGER", null);
  accountId = (
    await db.account.create({ data: { name: `${TAG} Co`, sector: "MINING", ownerId: rep.id } })
  ).id;
  const mkDeal = (
    name: string,
    ownerId: string,
    weightedValue: number,
    over: { closeIn?: number; quietFor?: number; stage?: "NEGOTIATE" | "CLOSED_WON" } = {},
  ) =>
    db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${name}`,
        amount: weightedValue,
        weightedValue,
        stage: over.stage ?? "NEGOTIATE",
        grade: "GOLD",
        score: 60,
        ownerId,
        closeDate: new Date(NOW.getTime() + (over.closeIn ?? 90) * DAY),
        lastActivityAt: new Date(NOW.getTime() - (over.quietFor ?? 1) * DAY),
        explanation: { nextBestActions: ["Add a technical stakeholder"] },
      },
    });
  // The rep's nine open deals and one won deal.
  await mkDeal("calm", rep.id, HUGE + 100);
  await mkDeal("closing", rep.id, HUGE + 90, { closeIn: 10 }); // x1.5
  await mkDeal("rescue", rep.id, HUGE + 95, { quietFor: 20 }); // x1.2
  for (const n of [1, 2, 3, 4, 5, 6]) await mkDeal(`small${n}`, rep.id, HUGE / 10 + n);
  await mkDeal("won", rep.id, HUGE * 2 + 5, { stage: "CLOSED_WON" });
  // A teammate's deal: a rep's Focus List is their own work.
  await mkDeal("teammate", otherRep.id, HUGE * 2);
});

afterAll(async () => {
  await db.opportunity.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: { in: [rep.id, otherRep.id, manager.id] } } });
});

describe("listFocus", () => {
  it("gives a rep their own top 5 open deals, ranked by weighted value x urgency", async () => {
    const out = await listFocus(rep, NOW);
    expect(out.limit).toBe(5);
    expect(out.items.map((i) => i.name)).toEqual([
      `${TAG} closing`,
      `${TAG} rescue`,
      `${TAG} calm`,
      `${TAG} small6`,
      `${TAG} small5`,
    ]);
    expect(out.items.map((i) => i.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(out.items[0]).toMatchObject({
      account: `${TAG} Co`,
      grade: "GOLD",
      score: 60,
      urgency: { kind: "CLOSING_SOON", label: "Closes in 10 days" },
      reason: "Closes in 10 days. Next: add a technical stakeholder.",
    });
    expect(out.items[1]!.urgency).toMatchObject({ kind: "NEEDS_RESCUE", label: "Quiet 20 days" });
    expect(out.items[2]!.urgency.kind).toBe("NONE");
  });

  it("leaves out closed deals and other people's deals for a rep", async () => {
    const names = (await listFocus(rep, NOW)).items.map((i) => i.name);
    expect(names).not.toContain(`${TAG} won`);
    expect(names).not.toContain(`${TAG} teammate`);
  });

  it("gives a manager the top 10 across every owner", async () => {
    const out = await listFocus(manager, NOW);
    expect(out.limit).toBe(10);
    expect(out.items).toHaveLength(10);
    const mine = out.items.filter((i) => i.name.startsWith(TAG)).map((i) => i.name);
    // The teammate's deal (2 x HUGE) outranks everything; then the rep's by priority.
    expect(mine.slice(0, 4)).toEqual([
      `${TAG} teammate`,
      `${TAG} closing`,
      `${TAG} rescue`,
      `${TAG} calm`,
    ]);
    expect(out.items.find((i) => i.name === `${TAG} teammate`)!.owner).toBe(`${TAG} other`);
  });

  it("is empty for a rep with no open deals", async () => {
    expect((await listFocus(otherRep, new Date(NOW))).items.map((i) => i.name)).toEqual([
      `${TAG} teammate`,
    ]);
    await db.opportunity.updateMany({
      where: { name: `${TAG} teammate` },
      data: { stage: "CLOSED_LOST" },
    });
    expect((await listFocus(otherRep, NOW)).items).toEqual([]);
  });
});
