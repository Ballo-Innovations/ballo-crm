// intelligence module - writes. The scoring engine's side of the database: it reads a deal's
// facts, runs the pure `computeScore`, and stores the result. These are system writes (derived
// values), so they are not user actions and are not audited; ScoreHistory is their record.

import "server-only";

import type { EngagementType, Prisma, Sector } from "@prisma/client";

import { db } from "@/lib/db";
import { accountEngagementScore, engagementWindowStart } from "@/modules/engagement/service";
import { OPEN_STAGES } from "@/modules/pipeline/types";

import { computeScore, daysBetween, median } from "./service";
import type { ScoreExplanation } from "./types";

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof db;

export type RecomputeOptions = {
  now?: Date;
  tx?: Tx;
  /** Sector medians loaded once by a batch run, so each deal does not query them again. */
  medians?: Map<Sector, number | null>;
};

const DEAL_FACTS = {
  id: true,
  stage: true,
  amount: true,
  competitorPresent: true,
  budgetConfirmed: true,
  lastActivityAt: true,
  score: true,
  grade: true,
  weightedValue: true,
  committee: { select: { role: true, engaged: true } },
  account: { select: { id: true, sector: true, lifecycle: true } },
  _count: { select: { scoreHistory: true } },
} as const;

/**
 * Median amount of the sector's deals that are open or won (lost deals say nothing about what
 * a normal deal looks like). Null when the sector has none.
 */
export async function sectorMedianAmount(client: Client, sector: Sector): Promise<number | null> {
  const rows = await client.opportunity.findMany({
    where: { account: { sector }, stage: { not: "CLOSED_LOST" } },
    select: { amount: true },
  });
  return median(rows.map((r) => r.amount));
}

/**
 * Recomputes one deal from its current facts and stores score, grade, weighted value and the
 * explanation. Adds a ScoreHistory point when the score or grade changed (and always the first
 * one). Returns the explanation, or null when the deal does not exist.
 */
export async function recomputeOpportunity(
  id: string,
  opts: RecomputeOptions = {},
): Promise<ScoreExplanation | null> {
  const now = opts.now ?? new Date();
  const client: Client = opts.tx ?? db;
  const deal = await client.opportunity.findUnique({ where: { id }, select: DEAL_FACTS });
  if (!deal) return null;

  const [events, lastLinked, sectorMedian] = await Promise.all([
    client.engagementEvent.findMany({
      where: {
        accountId: deal.account.id,
        occurredAt: { gte: engagementWindowStart(now), lte: now },
      },
      select: { type: true, occurredAt: true },
    }),
    client.engagementEvent.findFirst({
      where: { opportunityId: id, occurredAt: { lte: now } },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true },
    }),
    opts.medians?.has(deal.account.sector)
      ? Promise.resolve(opts.medians.get(deal.account.sector) ?? null)
      : sectorMedianAmount(client, deal.account.sector),
  ]);

  // An event logged against the deal is activity on it, whichever screen it was logged from.
  const lastActivityAt =
    lastLinked && lastLinked.occurredAt > deal.lastActivityAt
      ? lastLinked.occurredAt
      : deal.lastActivityAt;
  const mix: Partial<Record<EngagementType, number>> = {};
  for (const e of events) mix[e.type] = (mix[e.type] ?? 0) + 1;

  const explanation = computeScore({
    stage: deal.stage,
    amount: deal.amount,
    committee: deal.committee,
    engagementScore: accountEngagementScore(events, now),
    engagementMix: mix,
    daysSinceActivity: daysBetween(lastActivityAt, now),
    sectorMedianAmount: sectorMedian,
    lifecycle: deal.account.lifecycle,
    competitorPresent: deal.competitorPresent,
    budgetConfirmed: deal.budgetConfirmed,
  });

  const changed = explanation.score !== deal.score || explanation.grade !== deal.grade;
  await client.opportunity.update({
    where: { id },
    data: {
      score: explanation.score,
      grade: explanation.grade,
      weightedValue: explanation.weightedValue,
      explanation: explanation as unknown as Prisma.InputJsonValue,
      lastActivityAt,
      ...(changed || deal._count.scoreHistory === 0
        ? {
            scoreHistory: {
              create: { score: explanation.score, grade: explanation.grade, at: now },
            },
          }
        : {}),
    },
    select: { id: true },
  });
  return explanation;
}

/**
 * Recomputes every open deal on an account. Call it after anything that changes the account's
 * engagement events, lifecycle or health, inside the same transaction when there is one.
 */
export async function recomputeAccountOpportunities(
  accountId: string,
  opts: RecomputeOptions = {},
): Promise<number> {
  const client: Client = opts.tx ?? db;
  const deals = await client.opportunity.findMany({
    where: { accountId, stage: { in: [...OPEN_STAGES] } },
    select: { id: true },
  });
  for (const d of deals) await recomputeOpportunity(d.id, opts);
  return deals.length;
}
