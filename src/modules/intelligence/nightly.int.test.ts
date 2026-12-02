import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { recomputeOpportunity, runNightlyJob, sectorMedianAmount } from "./mutations";
import { withSchedulerLock } from "./scheduler";
import type { ScoreExplanation } from "./types";

// E4-05: the nightly job recomputes every open opportunity and writes ScoreHistory; a deal with
// no activity for more than 30 days drops a grade, once, and says why; it can be run by hand.
const TAG = `nj${Date.now().toString(36)}`;
const DAY = 86_400_000;
// The job also warms the narrative cache (E10-02); no test may reach Brutus.
const OFFLINE = { env: { url: undefined, apiKey: undefined }, warn: () => {} };
const T = new Date();
// Each test runs the whole job (scores, recommendations, insights, cache warm-up). On a busy
// machine that can pass Vitest's 5 s default, and a run cut off half way left the next test
// reading a half-scored organisation. Give the job the time it needs.
const JOB_MS = 60_000;
// This organisation starts with deals the engine has never scored, which is exactly what a
// scheduler on the same database (a local `pnpm dev` or the compose demo with jobs on) picks
// up on its next tick, rescoring them between these tests. Hold the scheduler's lock for the
// whole file so no scheduler can run while it does.
let releaseSchedulers = () => {};
let schedulersParked: Promise<unknown> = Promise.resolve();
let org: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let accountId = "";
const deals = { fresh: "", quiet: "", won: "" };

const deal = (id: string) =>
  org.db.opportunity.findUniqueOrThrow({
    where: { id },
    select: {
      score: true,
      grade: true,
      explanation: true,
      _count: { select: { scoreHistory: true } },
    },
  });

beforeAll(async () => {
  const held = new Promise<void>((parked) => {
    const gate = new Promise<void>((r) => (releaseSchedulers = r));
    schedulersParked = withSchedulerLock(async () => {
      parked();
      await gate;
    }).finally(parked); // "locked": another test file holds it, which parks schedulers too
  });
  await held;
  org = await createTestOrg(TAG);
  const mk = org.user;
  admin = await mk("admin", "ADMIN");
  manager = await mk("manager", "MANAGER");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Co`, sector: "TELECOMS", lifecycle: "ACTIVE", ownerId: admin.id },
    })
  ).id;
  const roles = ["ECONOMIC_BUYER", "CHAMPION", "TECHNICAL_BUYER", "PROCUREMENT"] as const;
  const contacts = await Promise.all(
    roles.map((r) => org.db.contact.create({ data: { accountId, firstName: r, lastName: TAG } })),
  );
  // A deal at the sector's median amount does not move the median, so its size always fits.
  const amount = (await sectorMedianAmount(org.db, "TELECOMS")) ?? 600_000_00;
  const mkDeal = (
    name: string,
    stage: "NEGOTIATE" | "QUALIFY" | "CLOSED_WON",
    lastActivityAt: Date,
  ) =>
    org.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${name}`,
        amount: Math.round(amount),
        stage,
        ownerId: admin.id,
        budgetConfirmed: true,
        closeDate: new Date(T.getTime() + 30 * DAY),
        lastActivityAt,
        // Seeded numbers the engine has never seen.
        score: 88,
        grade: "PLATINUM",
        ...(stage === "NEGOTIATE"
          ? {
              committee: {
                create: contacts.map((c, i) => ({
                  contactId: c.id,
                  role: roles[i]!,
                  engaged: true,
                })),
              },
            }
          : {}),
      },
    });
  deals.fresh = (await mkDeal("fresh", "QUALIFY", T)).id;
  // Last touched 29 days before T: still inside the 30 days.
  deals.quiet = (await mkDeal("quiet", "NEGOTIATE", new Date(T.getTime() - 29 * DAY))).id;
  deals.won = (await mkDeal("won", "CLOSED_WON", T)).id;
  // Engagement 100 for the account, from events on the account only (not linked to a deal, so
  // they are not the deal's own activity).
  await org.db.engagementEvent.createMany({
    data: [1, 2, 3, 4].map((d) => ({
      accountId,
      type: "DC_TOUR" as const,
      title: `${TAG} tour`,
      occurredAt: new Date(T.getTime() - d * DAY),
    })),
  });
}, JOB_MS);

afterAll(async () => {
  await org?.remove();
  releaseSchedulers();
  await schedulersParked;
});

describe("runNightlyJob", { timeout: JOB_MS }, () => {
  it("recomputes every open opportunity, writes ScoreHistory, and leaves closed deals alone", async () => {
    const openCount = await org.db.opportunity.count({
      where: { stage: { notIn: ["CLOSED_WON", "CLOSED_LOST"] } },
    });
    // The organisation's own open deals, and only those: fresh and quiet.
    expect(openCount).toBe(2);
    const out = await runNightlyJob({ deps: OFFLINE, actor: admin, now: T });
    expect(out.opportunities).toBe(openCount);

    const fresh = await deal(deals.fresh);
    expect(fresh.explanation).not.toBeNull();
    expect(fresh.grade).toBe("BRONZE"); // Qualify can never be Platinum
    expect(fresh._count.scoreHistory).toBe(1);

    // 29 days quiet: recency 0.5, everything else 1.0 -> 75 x 0.5 = 38, Silver.
    const quiet = await deal(deals.quiet);
    expect(quiet).toMatchObject({ score: 38, grade: "SILVER" });
    expect(quiet._count.scoreHistory).toBe(1);

    const won = await deal(deals.won);
    expect(won).toMatchObject({ score: 88, grade: "PLATINUM", explanation: null });
    expect(won._count.scoreHistory).toBe(0);
  });

  it("after more than 30 days with no activity the deal drops exactly one grade and says why (TC-23)", async () => {
    const twoDaysOn = new Date(T.getTime() + 2 * DAY); // now 31 days quiet
    await runNightlyJob({ deps: OFFLINE, actor: admin, now: twoDaysOn });
    const quiet = await deal(deals.quiet);
    expect(quiet.grade).toBe("BRONZE"); // Silver -> Bronze: one grade
    const explanation = quiet.explanation as unknown as ScoreExplanation;
    expect(explanation.gradeNote).toBe(
      "No activity for 31 days: grades drop one level after 30 (Bronze stays Bronze)",
    );
    expect(explanation.factors.find((f) => f.key === "recency")!.label).toBe(
      "Last activity 31 days ago",
    );
    expect(quiet._count.scoreHistory).toBe(2);
  });

  it("running it twice does not downgrade twice, and adds no history point", async () => {
    const twoDaysOn = new Date(T.getTime() + 2 * DAY);
    const before = await deal(deals.quiet);
    const out = await runNightlyJob({ deps: OFFLINE, actor: admin, now: twoDaysOn });
    const after = await deal(deals.quiet);
    expect(after.grade).toBe(before.grade);
    expect(after.score).toBe(before.score);
    expect(after._count.scoreHistory).toBe(before._count.scoreHistory);
    expect(out.changed).toBe(0);
  });

  it("logging activity brings the grade back on the next run", async () => {
    const later = new Date(T.getTime() + 3 * DAY);
    await org.db.opportunity.update({
      where: { id: deals.quiet },
      data: { lastActivityAt: later },
    });
    await recomputeOpportunity(org.db, deals.quiet, { now: later });
    expect(await deal(deals.quiet)).toMatchObject({ score: 75, grade: "PLATINUM" });
  });

  it("can be run by hand by an admin only, and leaves an audit row", async () => {
    let denied: unknown;
    try {
      await runNightlyJob({ deps: OFFLINE, actor: manager, now: T });
    } catch (e) {
      denied = e;
    }
    expect(denied).toBeInstanceOf(AppError);
    expect((denied as AppError).code).toBe("FORBIDDEN");

    const row = await org.db.auditLog.findFirst({
      where: { actorId: admin.id, entity: "Job", entityId: "nightly-recompute" },
      orderBy: { at: "desc" },
    });
    expect(row).not.toBeNull();
    expect(row!.after).toMatchObject({ opportunities: expect.any(Number) });
  });

  it("the scheduler's run has no actor and is audited too", async () => {
    const before = await org.db.auditLog.count({
      where: { actorId: null, entity: "Job", entityId: "nightly-recompute" },
    });
    await runNightlyJob({
      deps: OFFLINE,
      actor: null,
      organisationId: org.id,
      now: new Date(T.getTime() + 3 * DAY),
    });
    const after = await org.db.auditLog.count({
      where: { actorId: null, entity: "Job", entityId: "nightly-recompute" },
    });
    expect(after).toBe(before + 1);
  });
});
