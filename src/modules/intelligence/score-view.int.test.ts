import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { addCommitteeMember } from "@/modules/abm/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getScoreView } from "./queries";

// E4-03: the Score tab reads the stored explanation and history, scoped to what the user may see.
const TAG = `sv${Date.now().toString(36)}`;
let org: TestOrg;
let owner: SessionUser;
let stranger: SessionUser;
let accountId = "";
let dealId = "";
let contactId = "";

beforeAll(async () => {
  org = await createTestOrg(TAG);
  owner = await org.user("owner", "REP", `${TAG}-a`);
  stranger = await org.user("stranger", "REP", `${TAG}-b`);
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Co`, sector: "MINING", lifecycle: "ACTIVE", ownerId: owner.id },
    })
  ).id;
  contactId = (await org.db.contact.create({ data: { accountId, firstName: "T", lastName: TAG } }))
    .id;
  // Created straight in the database, like a seeded deal: a score but no explanation yet.
  dealId = (
    await org.db.opportunity.create({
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
  await org?.remove();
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
    const stored = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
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
