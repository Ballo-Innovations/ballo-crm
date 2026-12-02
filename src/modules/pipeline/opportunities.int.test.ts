import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { changeOpportunityStage, createOpportunity, updateOpportunity } from "./mutations";

// E1-03 against a real database. Builds its own users and accounts under a unique tag.
const TAG = `op${Date.now().toString(36)}`;
let org: TestOrg;
let rep: SessionUser;
let teammate: SessionUser;
let otherTeam: SessionUser;
let manager: SessionUser;
let marketing: SessionUser;
let accountId: string;
let otherAccountId: string;

const input = (over: Record<string, string> = {}) => ({
  accountId,
  name: `${TAG} Colocation, 2 racks`,
  amount: "1,000,000",
  closeDate: "2027-03-31",
  productCodes: "",
  competitorPresent: "false",
  budgetConfirmed: "false",
  ...over,
});

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  teammate = await org.user("mate", "REP", `${TAG}-a`);
  otherTeam = await org.user("other", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER", null);
  marketing = await org.user("mkt", "MARKETING", null);
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  otherAccountId = (
    await org.db.account.create({
      data: { name: `${TAG} Ndola Mines`, sector: "MINING", ownerId: otherTeam.id },
    })
  ).id;
});

afterAll(() => org.remove());

describe("createOpportunity", () => {
  it("creates a Qualify deal owned by the rep, weighted by stage, and audits it", async () => {
    const o = await createOpportunity(rep, input());
    expect(o).toMatchObject({
      stage: "QUALIFY",
      ownerId: rep.id,
      amount: 100_000_000,
      weightedValue: 10_000_000,
    });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Opportunity", entityId: o.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
  });

  it("refuses an account the rep cannot see", async () => {
    expect((await caught(createOpportunity(rep, input({ accountId: otherAccountId })))).code).toBe(
      "NOT_FOUND",
    );
  });

  it("stops roles that cannot edit records", async () => {
    expect((await caught(createOpportunity(marketing, input()))).code).toBe("FORBIDDEN");
  });

  it("explains bad input", async () => {
    const err = await caught(createOpportunity(rep, input({ name: "" })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.name).toBe("Enter a name for the deal.");
  });
});

describe("updateOpportunity", () => {
  it("changes the fields, reweights, and audits only what changed", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Fibre link` }));
    // Since E4-02 the scoring engine scores a new deal and replaces the stage-only stand-in, so
    // the value the edit starts from is the engine's (amount x p_stage x (0.8 + 0.4 x score/100)).
    const scored = await org.db.opportunity.findUniqueOrThrow({
      where: { id: o.id },
      select: { weightedValue: true, score: true },
    });
    expect(scored.weightedValue).toBe(
      Math.round(100_000_000 * 0.1 * (0.8 + (0.4 * scored.score) / 100)),
    );
    const u = await updateOpportunity(
      rep,
      o.id,
      input({ name: `${TAG} Fibre link`, amount: "2,000,000" }),
    );
    expect(u).toMatchObject({ amount: 200_000_000, weightedValue: 20_000_000 });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Opportunity", entityId: o.id, action: "UPDATE" },
    });
    expect(audit?.before).toEqual({
      amount: 100_000_000,
      weightedValue: scored.weightedValue,
    });
    expect(audit?.after).toEqual({ amount: 200_000_000, weightedValue: 20_000_000 });
  });

  it("lets a teammate see but not change, hides it from another team, lets a manager change", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Cloud backup` }));
    expect((await caught(updateOpportunity(teammate, o.id, input()))).code).toBe("FORBIDDEN");
    expect((await caught(updateOpportunity(otherTeam, o.id, input()))).code).toBe("NOT_FOUND");
    const u = await updateOpportunity(
      manager,
      o.id,
      input({ name: `${TAG} Cloud backup`, budgetConfirmed: "true" }),
    );
    expect(u.budgetConfirmed).toBe(true);
  });
});

describe("changeOpportunityStage", () => {
  it("moves the stage, updates lastActivityAt and the weighted value, and audits it", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Move me` }));
    const old = new Date("2026-01-01T00:00:00Z");
    await org.db.opportunity.update({ where: { id: o.id }, data: { lastActivityAt: old } });
    const moved = await changeOpportunityStage(rep, o.id, { stage: "PROPOSE" });
    expect(moved.stage).toBe("PROPOSE");
    expect(moved.weightedValue).toBe(50_000_000);
    expect(moved.lastActivityAt.getTime()).toBeGreaterThan(old.getTime());
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Opportunity", entityId: o.id, action: "UPDATE" },
    });
    expect(audit?.before).toMatchObject({ stage: "QUALIFY" });
    expect(audit?.after).toMatchObject({ stage: "PROPOSE" });
  });

  it("stamps wonAt on a win", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Win me` }));
    const won = await changeOpportunityStage(rep, o.id, { stage: "CLOSED_WON" });
    expect(won.wonAt).toBeInstanceOf(Date);
    expect(won.weightedValue).toBe(100_000_000);
  });

  it("needs a reason to lose, then keeps it with the note", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Lose me` }));
    const err = await caught(changeOpportunityStage(rep, o.id, { stage: "CLOSED_LOST" }));
    expect(err.fields?.lostReason).toBe("Pick a reason.");
    const lost = await changeOpportunityStage(rep, o.id, {
      stage: "CLOSED_LOST",
      lostReason: "Chose a competitor",
      lostNote: "Went with a cheaper rack",
    });
    expect(lost).toMatchObject({
      lostReason: "Chose a competitor: Went with a cheaper rack",
      weightedValue: 0,
    });
  });

  it("clears the close details when a deal is reopened", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Reopen me` }));
    await changeOpportunityStage(rep, o.id, { stage: "CLOSED_LOST", lostReason: "Timing" });
    const reopened = await changeOpportunityStage(rep, o.id, { stage: "NEGOTIATE" });
    expect(reopened).toMatchObject({ stage: "NEGOTIATE", lostReason: null, wonAt: null });
  });

  it("does nothing, and audits nothing, when the deal is already in that stage", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Stay put` }));
    await changeOpportunityStage(rep, o.id, { stage: "DISCOVER" });
    await changeOpportunityStage(rep, o.id, { stage: "DISCOVER" });
    const updates = await org.db.auditLog.count({
      where: { entity: "Opportunity", entityId: o.id, action: "UPDATE" },
    });
    expect(updates).toBe(1);
  });

  it("does not let a teammate move another rep's deal", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} Not yours` }));
    expect((await caught(changeOpportunityStage(teammate, o.id, { stage: "DISCOVER" }))).code).toBe(
      "FORBIDDEN",
    );
  });
});

describe("deal owner reassignment", () => {
  const assigned = (userId: string, dealId: string) =>
    org.db.notification.findMany({
      where: { userId, kind: "DEAL_ASSIGNED", href: `/pipeline?open=${dealId}` },
    });

  it("lets a manager hand a deal to an active user, audits it and tells the new owner", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} reassign` }));
    const saved = await updateOpportunity(
      manager,
      o.id,
      input({ name: `${TAG} reassign`, ownerId: teammate.id }),
    );
    expect(saved.ownerId).toBe(teammate.id);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Opportunity", entityId: o.id, actorId: manager.id, action: "UPDATE" },
      orderBy: { at: "desc" },
    });
    expect(audit?.before).toMatchObject({ ownerId: rep.id });
    expect(audit?.after).toMatchObject({ ownerId: teammate.id });
    const notes = await assigned(teammate.id, o.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: `${TAG} reassign was assigned to you` });
    // The new owner hears it once, as an assignment, not also as "was edited".
    expect(
      await org.db.notification.count({
        where: { userId: teammate.id, kind: "DEAL_UPDATED", href: `/pipeline?open=${o.id}` },
      }),
    ).toBe(0);
  });

  it("refuses an inactive or unknown owner", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} inactive` }));
    const membership = { userId: otherTeam.id, organisationId: org.id };
    await db.membership.updateMany({ where: membership, data: { active: false } });
    try {
      const e = await caught(
        updateOpportunity(manager, o.id, input({ name: `${TAG} inactive`, ownerId: otherTeam.id })),
      );
      expect(e.code).toBe("VALIDATION");
      expect(e.fields?.ownerId).toBeTruthy();
      const unknown = await caught(
        updateOpportunity(manager, o.id, input({ name: `${TAG} inactive`, ownerId: "nobody" })),
      );
      expect(unknown.code).toBe("VALIDATION");
    } finally {
      await db.membership.updateMany({ where: membership, data: { active: true } });
    }
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: o.id } })).ownerId).toBe(
      rep.id,
    );
  });

  it("ignores an owner a rep sends, and sends no assignment", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} rep-keeps` }));
    const saved = await updateOpportunity(
      rep,
      o.id,
      input({ name: `${TAG} rep-keeps`, ownerId: teammate.id }),
    );
    expect(saved.ownerId).toBe(rep.id);
    expect(await assigned(teammate.id, o.id)).toHaveLength(0);
  });

  it("sends nothing new when the owner is unchanged", async () => {
    const o = await createOpportunity(rep, input({ name: `${TAG} same` }));
    await updateOpportunity(manager, o.id, input({ name: `${TAG} same`, ownerId: rep.id }));
    expect(await assigned(rep.id, o.id)).toHaveLength(0);
  });
});
