import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { addCommitteeMember } from "@/modules/abm/mutations";

import { getScoreView } from "./queries";

// E4-03: the Score tab reads the stored explanation and history, scoped to what the user may see.
const TAG = `sv${Date.now().toString(36)}`;
let owner: SessionUser;
let stranger: SessionUser;
let accountId = "";
let dealId = "";
let contactId = "";

beforeAll(async () => {
  const mk = async (suffix: string, teamId: string) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: TAG, password: "x", role: "REP", teamId },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  owner = await mk("owner", `${TAG}-a`);
  stranger = await mk("stranger", `${TAG}-b`);
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Co`, sector: "MINING", lifecycle: "ACTIVE", ownerId: owner.id },
    })
  ).id;
  contactId = (await db.contact.create({ data: { accountId, firstName: "T", lastName: TAG } })).id;
  // Created straight in the database, like a seeded deal: a score but no explanation yet.
  dealId = (
    await db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} deal`,
        amount: 300_000_00,
        stage: "PROPOSE",
        ownerId: owner.id,
        closeDate: new Date(Date.now() + 40 * 86_400_000),
        score: 99,
        grade: "PLATINUM",
      },
    })
  ).id;
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: [owner.id, stranger.id] } } });
  await db.opportunity.deleteMany({ where: { accountId } });
  await db.contact.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: { in: [owner.id, stranger.id] } } });
});

describe("getScoreView", () => {
  it("scores a deal that has no explanation yet, and lists every factor with a sign", async () => {
    const v = await getScoreView(owner, dealId);
    expect(v).not.toBeNull();
    expect(v!.factors.map((f) => f.key)).toEqual([
      "stage",
      "committee",
      "engagement",
      "recency",
      "size",
      "health",
      "competitor",
      "budget",
    ]);
    for (const f of v!.factors) expect(["+", "-"]).toContain(f.impact);
    expect(v!.summary).toMatchObject({ stage: "Propose", start: 50 });
    // Propose with nobody on the committee can never be the seeded 99 / Platinum.
    expect(v!.score).toBeLessThanOrEqual(21);
    expect(v!.grade).toBe("BRONZE");
    expect(v!.waterfall.at(-1)).toMatchObject({ kind: "total", points: v!.score });
    expect(v!.history).toHaveLength(1);
    const stored = await db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    expect(stored.score).toBe(v!.score);
  });

  it("shows two history points after a change, oldest first (TC-24)", async () => {
    const before = await getScoreView(owner, dealId);
    await addCommitteeMember(owner, dealId, { contactId, role: "ECONOMIC_BUYER" });
    const after = await getScoreView(owner, dealId);
    expect(after!.score).toBeGreaterThan(before!.score);
    expect(after!.history.length).toBeGreaterThanOrEqual(2);
    expect(after!.history.at(-1)!.score).toBe(after!.score);
    expect(after!.history[0]!.at.getTime()).toBeLessThanOrEqual(
      after!.history.at(-1)!.at.getTime(),
    );
    expect(after!.actions.length).toBeGreaterThan(0);
    expect(after!.actions.length).toBeLessThanOrEqual(3);
  });

  it("is null for a deal on another team's account, and for one that does not exist", async () => {
    expect(await getScoreView(stranger, dealId)).toBeNull();
    expect(await getScoreView(owner, "missing")).toBeNull();
  });
});
