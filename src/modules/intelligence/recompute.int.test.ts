import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  addCommitteeMember,
  removeCommitteeMember,
  updateCommitteeMember,
} from "@/modules/abm/mutations";
import { logEngagementEvent } from "@/modules/engagement/mutations";
import { lusakaDate } from "@/modules/engagement/service";
import {
  changeOpportunityStage,
  createOpportunity,
  logActivity,
  updateOpportunity,
} from "@/modules/pipeline/mutations";

import { recomputeOpportunity } from "./mutations";
import type { ScoreExplanation } from "./types";

// E4-02: recomputeOpportunity stores the score, grade, weighted value and explanation and keeps
// ScoreHistory; a change to the deal, its committee or an engagement event on its account
// recomputes it inside the same request.
const TAG = `rc${Date.now().toString(36)}`;
let rep: SessionUser;
let accountId = "";
let oppId = "";
const contacts: Record<"cfo" | "champ" | "tech", string> = { cfo: "", champ: "", tech: "" };

const DAY = 86_400_000;
const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

const opp = () =>
  db.opportunity.findUniqueOrThrow({
    where: { id: oppId },
    select: {
      score: true,
      grade: true,
      weightedValue: true,
      explanation: true,
      lastActivityAt: true,
    },
  });
const history = () =>
  db.scoreHistory.findMany({
    where: { opportunityId: oppId },
    orderBy: [{ at: "asc" }, { id: "asc" }],
    select: { score: true, grade: true },
  });

beforeAll(async () => {
  const u = await db.user.create({
    data: { email: `${TAG}@test.local`, name: TAG, password: "x", role: "REP" },
  });
  rep = { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  // A sector of its own would be ideal; the deal's amount is the sector median of this test's
  // only deal unless other rows exist, so size fit is asserted from the explanation, not assumed.
  const account = await db.account.create({
    data: {
      name: `${TAG} Zambezi Test Bank`,
      sector: "BANKING",
      lifecycle: "ACTIVE",
      ownerId: u.id,
    },
  });
  accountId = account.id;
  const mk = (firstName: string) =>
    db.contact.create({ data: { accountId, firstName, lastName: TAG } });
  contacts.cfo = (await mk("Ruth")).id;
  contacts.champ = (await mk("Peter")).id;
  contacts.tech = (await mk("Tech")).id;
  // The spec's worked example: Negotiate, economic buyer + champion (0.7), engagement 60
  // (a DC tour 25, a demo 20 and five replied emails 15, all in the last 90 days).
  const deal = await db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} DRaaS`,
      amount: 1_200_000_00,
      stage: "NEGOTIATE",
      ownerId: u.id,
      budgetConfirmed: true,
      closeDate: new Date(NOW.getTime() + 45 * DAY),
      lastActivityAt: daysAgo(3),
      committee: {
        create: [
          { contactId: contacts.cfo, role: "ECONOMIC_BUYER" },
          { contactId: contacts.champ, role: "CHAMPION" },
        ],
      },
    },
  });
  oppId = deal.id;
  await db.engagementEvent.createMany({
    data: [
      { accountId, type: "DC_TOUR", title: "tour", occurredAt: daysAgo(20) },
      { accountId, type: "DEMO", title: "demo", occurredAt: daysAgo(15) },
      ...[4, 5, 6, 7, 8].map((d) => ({
        accountId,
        type: "EMAIL_IN" as const,
        title: "reply",
        occurredAt: daysAgo(d),
      })),
      // Outside the 90-day window: must not count.
      { accountId, type: "DC_TOUR", title: "old tour", occurredAt: daysAgo(120) },
    ],
  });
});

afterAll(async () => {
  await db.engagementEvent.deleteMany({ where: { accountId } });
  await db.auditLog.deleteMany({ where: { actorId: rep.id } });
  await db.opportunity.deleteMany({ where: { accountId } });
  await db.contact.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: rep.id } });
});

describe("recomputeOpportunity", () => {
  it("stores score, grade, weighted value and the explanation for the worked example", async () => {
    const out = await recomputeOpportunity(oppId, { now: NOW });
    const size = out!.factors.find((f) => f.key === "size")!.value; // depends on other rows
    const expected = Math.round(58.08 * size);
    expect(out).toMatchObject({ score: expected, grade: size === 1 ? "GOLD" : "SILVER" });
    const saved = await opp();
    expect(saved.score).toBe(expected);
    expect(saved.grade).toBe(out!.grade);
    expect(saved.weightedValue).toBe(
      Math.round(1_200_000_00 * 0.75 * (0.8 + (0.4 * expected) / 100)),
    );
    const explanation = saved.explanation as unknown as ScoreExplanation;
    expect(explanation.factors.map((f) => f.key)).toEqual([
      "stage",
      "committee",
      "engagement",
      "recency",
      "size",
      "health",
      "competitor",
      "budget",
    ]);
    expect(explanation.factors[1]).toMatchObject({ value: 0.88, impact: "-" });
    expect(explanation.factors[2]).toMatchObject({
      value: 0.88,
      label: "Engagement 60/100 (DC tour, demo, 5 email replies)",
    });
    expect(explanation.factors[3]!.label).toBe("Last activity 3 days ago");
    expect(explanation.nextBestActions).toContain("Add a technical stakeholder");
  });

  it("writes the first ScoreHistory point, and no second one when nothing changed", async () => {
    const first = await history();
    expect(first).toHaveLength(1);
    await recomputeOpportunity(oppId, { now: NOW });
    expect(await history()).toHaveLength(1);
  });

  it("returns null for a deal that does not exist", async () => {
    expect(await recomputeOpportunity("nope", { now: NOW })).toBeNull();
  });
});

describe("recompute triggers: the score changes inside the request", () => {
  let techMemberId = "";

  it("adding a technical buyer raises the score and adds a history point (TC-21, TC-24)", async () => {
    const before = await opp();
    const m = await addCommitteeMember(rep, oppId, {
      contactId: contacts.tech,
      role: "TECHNICAL_BUYER",
    });
    techMemberId = m.id;
    const after = await opp();
    expect(after.score).toBeGreaterThan(before.score);
    const explanation = after.explanation as unknown as ScoreExplanation;
    expect(explanation.factors[1]).toMatchObject({ value: 0.96 });
    expect(explanation.nextBestActions).not.toContain("Add a technical stakeholder");
    const points = await history();
    expect(points.length).toBeGreaterThanOrEqual(2);
    expect(points.at(-1)).toEqual({ score: after.score, grade: after.grade });
  });

  it("changing a member's role recomputes", async () => {
    const before = await opp();
    await updateCommitteeMember(rep, techMemberId, { role: "USER", engaged: false });
    expect((await opp()).score).toBeLessThan(before.score);
    await updateCommitteeMember(rep, techMemberId, { role: "TECHNICAL_BUYER", engaged: true });
    expect((await opp()).score).toBe(before.score);
  });

  it("removing a member recomputes", async () => {
    const before = await opp();
    await removeCommitteeMember(rep, techMemberId);
    expect((await opp()).score).toBeLessThan(before.score);
  });

  it("an engagement event on the account raises the linked deal's score (TC-30)", async () => {
    const before = await opp();
    const out = await logEngagementEvent(rep, {
      accountId,
      type: "DC_TOUR",
      title: `${TAG} second tour`,
      date: lusakaDate(new Date()),
    });
    expect(out.engagementScore).toBe(85);
    const after = await opp();
    expect(after.score).toBeGreaterThan(before.score);
    expect((after.explanation as unknown as ScoreExplanation).factors[2]!.value).toBe(0.955);
  });

  it("an activity logged on the deal counts as its last activity and recomputes", async () => {
    await db.opportunity.update({ where: { id: oppId }, data: { lastActivityAt: daysAgo(20) } });
    await recomputeOpportunity(oppId);
    const quiet = await opp();
    expect((quiet.explanation as unknown as ScoreExplanation).factors[3]!.value).toBe(0.5);
    await logActivity(rep, oppId, { type: "CALL", title: `${TAG} call` });
    const after = await opp();
    expect((after.explanation as unknown as ScoreExplanation).factors[3]!.value).toBe(1);
    expect(after.score).toBeGreaterThan(quiet.score);
  });

  it("editing the deal (competitor flag) recomputes", async () => {
    const before = await opp();
    const current = await db.opportunity.findUniqueOrThrow({ where: { id: oppId } });
    await updateOpportunity(rep, oppId, {
      accountId,
      name: current.name,
      amount: String(current.amount / 100),
      closeDate: current.closeDate.toISOString().slice(0, 10),
      productCodes: current.productCodes,
      competitorPresent: true,
      budgetConfirmed: true,
    });
    const after = await opp();
    expect((after.explanation as unknown as ScoreExplanation).factors[6]).toMatchObject({
      value: 0.85,
      impact: "-",
    });
    expect(after.score).toBeLessThan(before.score);
  });

  it("moving the stage recomputes and the stored weighted value follows the score", async () => {
    await changeOpportunityStage(rep, oppId, { stage: "PROPOSE" });
    const after = await opp();
    const explanation = after.explanation as unknown as ScoreExplanation;
    expect(explanation.factors[0]).toMatchObject({ value: 0.5, label: "Stage: Propose" });
    expect(after.weightedValue).toBe(
      Math.round(1_200_000_00 * 0.5 * (0.8 + (0.4 * after.score) / 100)),
    );
    expect((await history()).at(-1)).toEqual({ score: after.score, grade: after.grade });
  });

  it("a new deal is scored as soon as it is created", async () => {
    const created = await createOpportunity(rep, {
      accountId,
      name: `${TAG} new deal`,
      amount: "500000",
      closeDate: new Date(NOW.getTime() + 30 * DAY).toISOString().slice(0, 10),
    });
    const saved = await db.opportunity.findUniqueOrThrow({
      where: { id: created.id },
      select: { score: true, grade: true, explanation: true, scoreHistory: true },
    });
    // Qualify (10) x empty committee 0.6 x ... can never be above 6.
    expect(saved.score).toBeGreaterThan(0);
    expect(saved.score).toBeLessThanOrEqual(6);
    expect(saved.grade).toBe("BRONZE");
    expect(saved.explanation).not.toBeNull();
    expect(saved.scoreHistory).toHaveLength(1);
  });
});
