// intelligence module - writes. The scoring engine's side of the database: it reads a deal's
// facts, runs the pure `computeScore`, and stores the result. These are system writes (derived
// values), so they are not user actions and are not audited; ScoreHistory is their record.

import "server-only";

import { getIndustryView } from "@/modules/industry/queries";

import { Prisma, type EngagementType } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import { getOrganisationLocale, organisationIndustryRow } from "@/lib/organisation";
import type { SessionUser } from "@/lib/auth";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { generateNarrativeResult } from "@/lib/llm";
import { parseInput } from "@/lib/validation";
import { createNotifications } from "@/modules/notifications/mutations";
import { insightNotice } from "@/modules/notifications/service";
import { createRateLimiter, type NarrativeDeps } from "@/lib/narrative-client";
import { accountReadFilter, assertCan, assertRole } from "@/lib/rbac";
import { accountEngagementScore, engagementWindowStart } from "@/modules/engagement/service";
import { EMPTY_PLAN_TEXT, parsePlaybook } from "@/modules/abm/service";
import { getStageConfig } from "@/modules/pipeline/queries";
import { lastOpenStage, stageName, stageProbability } from "@/modules/pipeline/service";
import { LOST_STAGE, OPEN_STAGE_FILTER, type StageConfig } from "@/modules/pipeline/types";
import { listSectorOptions } from "@/modules/sectors/queries";
import { sectorNames } from "@/modules/sectors/service";
import type { SectorKey } from "@/modules/sectors/types";

import {
  accountHealth,
  computeScore,
  daysBetween,
  ESCALATION_META_KEY,
  ESCALATION_OPEN,
  isOpenEscalation,
  median,
  focusLimit,
  playbookFromGaps,
  rankFocus,
} from "./service";
import {
  acceptNarrative,
  acceptOneLiner,
  buildFocusPrompt,
  buildRecommendationPrompt,
  focusTask,
  recommendationTask,
  recommendationFallback,
  type RecommendationFacts,
} from "./narrative/service";
import { generateInsights, planInsightSync } from "./insights/service";
import type { InsightSnapshot } from "./insights/types";
import { buildWhitespaceMatrix, peerAdoption, topRecommendations } from "./recommender/service";
import type { RecommendationResult } from "./recommender/types";
import { loadRules } from "./rules/queries";
import type {
  FocusItem,
  FocusList,
  RecommendationCard,
  ScoreExplanation,
  ScoringProfile,
} from "./types";
import { scoringProfileFor } from "@/modules/industry/service";
import { runContractJobs } from "@/modules/contracts/mutations";
import { runInvoiceReminders } from "@/modules/invoices/mutations";

/** The tenant client or a transaction on it; every function here runs for one organisation. */
type Client = TenantClient;

export type RecomputeOptions = {
  now?: Date;
  /** The organisation's stage settings, loaded once by a batch run (ADR-005). */
  stages?: StageConfig;
  /** Sector medians loaded once by a batch run, so each deal does not query them again. */
  medians?: Map<SectorKey, number | null>;
  /** E22-07: the organisation's scoring profile, loaded once by a batch run. */
  profile?: ScoringProfile;
};

/** E22-07: which score factors apply to an organisation, from its pack and its features. */
export async function organisationScoringProfile(organisationId: string): Promise<ScoringProfile> {
  const row = await organisationIndustryRow(organisationId);
  return scoringProfileFor(row.industryPack, row.disabledFeatures);
}

const DEAL_FACTS = {
  id: true,
  organisationId: true,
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

/** Engagement events that are open escalations (see `isOpenEscalation`). */
const OPEN_ESCALATION = {
  meta: { path: [ESCALATION_META_KEY], equals: ESCALATION_OPEN },
} satisfies Prisma.EngagementEventWhereInput;

/**
 * Median amount of the sector's deals that are open or won (lost deals say nothing about what
 * a normal deal looks like). Null when the sector has none.
 */
export async function sectorMedianAmount(
  client: Client,
  sector: SectorKey,
): Promise<number | null> {
  const rows = await client.opportunity.findMany({
    where: { account: { sector }, stage: { not: LOST_STAGE } },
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
  client: Client,
  id: string,
  opts: RecomputeOptions = {},
): Promise<ScoreExplanation | null> {
  const now = opts.now ?? new Date();
  const deal = await client.opportunity.findUnique({ where: { id }, select: DEAL_FACTS });
  if (!deal) return null;

  const [events, lastLinked, sectorMedian, openEscalations] = await Promise.all([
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
    client.engagementEvent.count({ where: { accountId: deal.account.id, ...OPEN_ESCALATION } }),
  ]);

  // An event logged against the deal is activity on it, whichever screen it was logged from.
  const lastActivityAt =
    lastLinked && lastLinked.occurredAt > deal.lastActivityAt
      ? lastLinked.occurredAt
      : deal.lastActivityAt;
  const mix: Partial<Record<EngagementType, number>> = {};
  for (const e of events) mix[e.type] = (mix[e.type] ?? 0) + 1;

  const stages = opts.stages ?? (await getStageConfig(client));
  const profile = opts.profile ?? (await organisationScoringProfile(deal.organisationId));
  const explanation = computeScore({
    profile,
    stage: deal.stage,
    stageProbability: stageProbability(stages, deal.stage),
    stageLabel: stageName(stages, deal.stage),
    amount: deal.amount,
    committee: deal.committee,
    engagementScore: accountEngagementScore(events, now),
    engagementMix: mix,
    daysSinceActivity: daysBetween(lastActivityAt, now),
    sectorMedianAmount: sectorMedian,
    lifecycle: deal.account.lifecycle,
    // Live, not the stored roll-up: a deal scored between two runs of the job is still right.
    healthScore: accountHealth(deal.account.lifecycle, openEscalations),
    openEscalations,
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
 * E22-07: rescores every open deal of an organisation with the profile given, after its
 * industry settings changed which factors apply. Returns how many deals were rescored.
 */
export async function rescoreOpenDeals(
  organisationId: string,
  profile: ScoringProfile,
  now: Date = new Date(),
): Promise<number> {
  const db = tenantDb(organisationId);
  const [stages, deals] = await Promise.all([
    getStageConfig(db),
    db.opportunity.findMany({
      where: { stage: OPEN_STAGE_FILTER },
      select: { id: true },
      orderBy: { id: "asc" },
    }),
  ]);
  for (const d of deals) await recomputeOpportunity(db, d.id, { now, stages, profile });
  return deals.length;
}

/**
 * Recomputes every open deal on an account. Call it after anything that changes the account's
 * engagement events, lifecycle or health, inside the same transaction when there is one.
 */
export async function recomputeAccountOpportunities(
  client: Client,
  accountId: string,
  opts: RecomputeOptions = {},
): Promise<number> {
  const deals = await client.opportunity.findMany({
    where: { accountId, stage: OPEN_STAGE_FILTER },
    select: { id: true },
  });
  const stages = opts.stages ?? (await getStageConfig(client));
  for (const d of deals) await recomputeOpportunity(client, d.id, { ...opts, stages });
  return deals.length;
}

// ---------- Account health roll-up (E2-06) ----------

/**
 * The roll-up job: stores `Account.healthScore = lifecycle x (1 - open escalations x 0.1)` for
 * every account (or the ones given) and rescores the open deals of each account whose health
 * changed. Safe to run as often as you like; a second run changes nothing.
 */
export async function rollUpAccountHealth(
  db: Client,
  opts: { accountIds?: string[]; now?: Date } = {},
): Promise<{ accounts: number; changed: number }> {
  const where = opts.accountIds ? { id: { in: opts.accountIds } } : {};
  const [accounts, escalations] = await Promise.all([
    db.account.findMany({ where, select: { id: true, lifecycle: true, healthScore: true } }),
    db.engagementEvent.groupBy({
      by: ["accountId"],
      where: {
        ...OPEN_ESCALATION,
        ...(opts.accountIds ? { accountId: { in: opts.accountIds } } : {}),
      },
      _count: { _all: true },
    }),
  ]);
  const open = new Map(escalations.map((e) => [e.accountId, e._count._all]));
  let changed = 0;
  for (const a of accounts) {
    const health = accountHealth(a.lifecycle, open.get(a.id) ?? 0);
    if (health === a.healthScore) continue;
    await db.account.update({ where: { id: a.id }, data: { healthScore: health } });
    await recomputeAccountOpportunities(db, a.id, { now: opts.now });
    changed += 1;
  }
  return { accounts: accounts.length, changed };
}

// ---------- Nightly job (E4-05) ----------

export const NIGHTLY_JOB = "nightly-recompute";

export type NightlyResult = {
  /** Open opportunities recomputed. */
  opportunities: number;
  /** How many of them changed score or grade (each gets a ScoreHistory point). */
  changed: number;
  /** Accounts whose stored health changed in the roll-up (E2-06). */
  healthChanged: number;
  /** Insights in the feed after this run (E5-06). */
  insights?: number;
  /** Recommendations stored and Focus List one-liners cached by the demo warm-up (E10-02). */
  recommendations?: number;
  oneLiners?: number;
  /** Contracts moved on by date, signing reminders and renewal emails sent. */
  contracts?: { lifecycle: number; reminders: number; renewalEmails: number };
  ranAt: string;
};

/**
 * The nightly job, also run by hand (TC-23): rolls up account health, then recomputes every
 * open opportunity. A deal quiet for more than 30 days drops a grade through the same scoring
 * rules, so a second run finds nothing to change. ADMIN only when a person runs it; the
 * scheduler passes no actor. Every run leaves an audit row.
 */
export async function runNightlyJob(opts: {
  actor: SessionUser | null;
  /** The organisation to run for; the scheduler passes it, a person's run uses their own. */
  organisationId?: string;
  now?: Date;
  /** Tests pass a fake Brutus here; nothing else should. */
  deps?: Partial<NarrativeDeps>;
}): Promise<NightlyResult> {
  if (opts.actor) assertCan(opts.actor, "admin.manage");
  const organisationId = opts.actor?.organisationId ?? opts.organisationId;
  if (!organisationId) throw new Error("The nightly job needs an organisation.");
  const db = tenantDb(organisationId);
  const now = opts.now ?? new Date();
  return withAudit<NightlyResult>(
    {
      actor: opts.actor,
      organisationId,
      entity: "Job",
      entityId: NIGHTLY_JOB,
      action: "UPDATE",
      after: (r: NightlyResult) => r,
    },
    async () => {
      const health = await rollUpAccountHealth(db, { now });
      // One query per sector for the medians, instead of one per deal.
      const medians = new Map<SectorKey, number | null>();
      for (const { key } of await listSectorOptions(db)) {
        medians.set(key, await sectorMedianAmount(db, key));
      }
      const stages = await getStageConfig(db);
      const profile = await organisationScoringProfile(organisationId);
      const deals = await db.opportunity.findMany({
        where: { stage: OPEN_STAGE_FILTER },
        select: { id: true, score: true, grade: true },
        orderBy: { id: "asc" },
      });
      let changed = 0;
      for (const d of deals) {
        const out = await recomputeOpportunity(db, d.id, { now, medians, stages, profile });
        if (out && (out.score !== d.score || out.grade !== d.grade)) changed += 1;
      }
      // Contracts move on by their dates, waiting signers get reminders, owners hear about
      // renewals; before the feed, so renewal insights see today's statuses.
      const contracts = await runContractJobs(organisationId, now);
      // Owners hear about invoices past their due date, once a week each (E21-16).
      const invoiceReminders = await runInvoiceReminders(organisationId, now);
      // Recordings past the organisation's retention period are removed (E16-05). A store
      // that is down leaves them for tomorrow and never fails the job.
      // Loaded here: that module reaches back into this one through the buying committee.
      const { purgeExpiredRecordings } = await import("@/modules/conversations/mutations");
      await purgeExpiredRecordings(organisationId, now).catch(() => 0);
      // Website visits past their retention period go (E17-06).
      const { purgeOldVisits } = await import("@/modules/sitevisits/mutations");
      await purgeOldVisits(organisationId, now).catch(() => null);
      // The feed is rebuilt from the freshly scored deals (E5-06).
      const insights = await refreshInsights(db, now);
      // Risk flags from confirmed conversation summaries (E16-06). They never change a score.
      const { refreshRiskFlags } = await import("@/modules/dealrisk/mutations");
      await refreshRiskFlags(db, now).catch((err: unknown) => {
        process.stderr.write(`[nightly] risk flags: ${String(err)}\n`);
      });
      // Recommendations and Focus List one-liners, so every screen has its text (E10-02).
      const warmed = await warmDemoCache(db, { now, deps: opts.deps });
      return {
        opportunities: deals.length,
        changed,
        healthChanged: health.changed,
        insights: insights.total,
        recommendations: warmed.recommendations,
        oneLiners: warmed.oneLiners,
        contracts,
        invoiceReminders,
        ranAt: now.toISOString(),
      };
    },
  );
}

/** When the job last ran for this organisation (by the scheduler or by hand), from its audit rows. */
export async function lastNightlyRun(db: Client): Promise<Date | null> {
  const row = await db.auditLog.findFirst({
    where: { entity: "Job", entityId: NIGHTLY_JOB },
    orderBy: { at: "desc" },
    select: { at: true },
  });
  return row?.at ?? null;
}

/** Open deals the engine has never scored (for example straight after a seed). */
export function countUnscoredDeals(db: Client): Promise<number> {
  return db.opportunity.count({
    where: { stage: OPEN_STAGE_FILTER, explanation: { equals: Prisma.DbNull } },
  });
}

// ---------- Recommendations (E5-03) ----------

const DAY_MS = 86_400_000;
export const RECO_KIND = "RECO_NARRATIVE";

export type AccountRecommendations = {
  accountId: string;
  accountName: string;
  results: RecommendationResult[];
  /** The facts each narrative is built from and checked against, by product code. */
  facts: Map<string, RecommendationFacts>;
};

/**
 * Runs the rule engine for one account from what the database says now: its services, sector
 * and sites, tours and demos, champions, escalations, renewals, and what its sector peers own.
 * Reads only. Null when the account does not exist.
 */
export async function computeRecommendations(
  db: Client,
  accountId: string,
  now: Date = new Date(),
): Promise<AccountRecommendations | null> {
  const account = await db.account.findUnique({
    where: { id: accountId },
    select: {
      id: true,
      name: true,
      sector: true,
      sites: true,
      lifecycle: true,
      subscriptions: { where: { active: true }, select: { productCode: true } },
      events: {
        where: {
          OR: [
            {
              type: "DC_TOUR",
              occurredAt: { gte: new Date(now.getTime() - 180 * DAY_MS), lte: now },
            },
            { type: "DEMO", productCode: { not: null }, occurredAt: { lte: now } },
          ],
        },
        select: { type: true, productCode: true },
      },
      contracts: {
        where: {
          status: { in: ["ACTIVE", "SIGNED"] },
          endDate: { gte: now, lte: new Date(now.getTime() + 90 * DAY_MS) },
        },
        select: { id: true },
        take: 1,
      },
      opportunities: {
        where: { stage: OPEN_STAGE_FILTER, committee: { some: { role: "CHAMPION" } } },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (!account) return null;
  const [catalogue, openEscalations, peers, rules] = await Promise.all([
    db.product.findMany({ select: { code: true, name: true, category: true, listPrice: true } }),
    db.engagementEvent.count({ where: { accountId, ...OPEN_ESCALATION } }),
    db.account.findMany({
      where: { sector: account.sector, id: { not: accountId } },
      select: { subscriptions: { where: { active: true }, select: { productCode: true } } },
    }),
    // The organisation's own rules (E12-20): none means no recommendations.
    loadRules(db),
  ]);
  const results = topRecommendations(
    {
      sector: account.sector,
      sites: account.sites,
      lifecycle: account.lifecycle,
      owned: account.subscriptions.map((s) => s.productCode),
      dcTourWithin180d: account.events.some((e) => e.type === "DC_TOUR"),
      demoedProducts: account.events.flatMap((e) =>
        e.type === "DEMO" && e.productCode ? [e.productCode] : [],
      ),
      championExists: account.opportunities.length > 0,
      openEscalations,
      renewalWithin90d: account.contracts.length > 0,
    },
    catalogue,
    peerAdoption(peers.map((p) => p.subscriptions.map((s) => s.productCode))),
    rules,
  );
  const names = catalogue.map(({ code, name }) => ({ code, name }));
  const { currency } = await getOrganisationLocale(db.organisationId);
  return {
    accountId,
    accountName: account.name,
    results,
    facts: new Map(
      results.map((r) => [
        r.productCode,
        {
          accountName: account.name,
          productCode: r.productCode,
          productName: r.productName,
          probability: r.probability,
          estimatedValue: r.estimatedValue,
          currency,
          reasons: r.reasons,
          catalogue: names,
        },
      ]),
    ),
  };
}

/**
 * Recomputes an account's recommendations, asks Brutus for the words (cached; the template when
 * Brutus is not available) and stores the result in `Recommendation`. Dismissed products stay
 * dismissed. `regenerate` asks Brutus again even when the facts have not changed.
 */
export async function refreshRecommendations(
  db: Client,
  accountId: string,
  opts: {
    now?: Date;
    regenerate?: boolean;
    /** Demo warm-up: cache the template when Brutus cannot be used (E10-02). */
    storeFallback?: boolean;
    deps?: Partial<NarrativeDeps>;
  } = {},
): Promise<RecommendationCard[]> {
  const computed = await computeRecommendations(db, accountId, opts.now);
  if (!computed) return [];
  const cards: RecommendationCard[] = [];
  for (const r of computed.results) {
    const facts = computed.facts.get(r.productCode)!;
    const out = await generateNarrativeResult(
      db.organisationId,
      {
        kind: RECO_KIND,
        refId: `${accountId}:${r.productCode}`,
        prompt: buildRecommendationPrompt(facts),
        task: recommendationTask(facts),
        fallback: recommendationFallback(facts),
        accept: (reply) => acceptNarrative(reply, facts),
        regenerate: opts.regenerate,
        storeFallback: opts.storeFallback,
        retryTemplate: opts.storeFallback,
      },
      opts.deps,
    );
    cards.push({
      productCode: r.productCode,
      productName: r.productName,
      probability: r.probability,
      estimatedValue: r.estimatedValue,
      reasons: r.reasons,
      narrative: out.text,
      narrativeSource: out.template ? "template" : "ai",
    });
  }
  const dismissed = new Set(
    (
      await db.recommendation.findMany({
        where: { accountId, dismissed: true },
        select: { productCode: true },
      })
    ).map((d) => d.productCode),
  );
  // Replace, not append: both writes in order (the caller's transaction, when there is one).
  await db.recommendation.deleteMany({ where: { accountId } });
  await db.recommendation.createMany({
    data: cards.map((c) => ({
      accountId,
      productCode: c.productCode,
      probability: c.probability,
      estimatedValue: c.estimatedValue,
      reasons: c.reasons,
      narrative: c.narrative,
      dismissed: dismissed.has(c.productCode),
      generatedAt: opts.now ?? new Date(),
    })),
  });
  return cards;
}

/** An account id as the UI sends it (a cuid); anything else is not an account we can show. */
const accountIdSchema = z
  .string({ error: "That account isn't available." })
  .trim()
  .regex(/^[\w-]{1,40}$/, "That account isn't available.");

/**
 * "Regenerate" on Account 360: a manager or admin asks Brutus for fresh words. Audited.
 */
export async function regenerateRecommendations(
  user: SessionUser,
  accountId: string,
  deps?: Partial<NarrativeDeps>,
): Promise<RecommendationCard[]> {
  const db = tenantDb(user.organisationId);
  assertRole(user, ["ADMIN", "MANAGER"]);
  accountId = parseInput(accountIdSchema, accountId);
  const visible = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true },
  });
  if (!visible) throw new AppError("NOT_FOUND", "That account isn't available.");
  return withAudit<RecommendationCard[]>(
    {
      actor: user,
      entity: "Recommendation",
      entityId: accountId,
      action: "UPDATE",
      after: (cards: RecommendationCard[]) => ({
        products: cards.map((c) => c.productCode),
        sources: cards.map((c) => c.narrativeSource),
      }),
    },
    () => refreshRecommendations(db, accountId, { regenerate: true, deps }),
  );
}

// ---------- Focus List one-liners (E5-04) ----------

export const FOCUS_KIND = "FOCUS_ONELINER";
const GRADE_WORD = {
  PLATINUM: "Platinum",
  GOLD: "Gold",
  SILVER: "Silver",
  BRONZE: "Bronze",
} as const;

/**
 * Gives every Focus List row its one-line reason from `src/lib/llm.ts`: the cached text when
 * the row's facts were described before (a reload makes no call), a new Brutus reply when they
 * were not, and the row's template reason when there is no key, Brutus fails or the reply does
 * not pass `acceptOneLiner`. The rows are asked for together, so the page waits for the slowest
 * one (5 seconds at most), not the sum.
 */
export async function withFocusOneLiners(
  db: Client,
  list: FocusList,
  deps?: Partial<NarrativeDeps>,
  opts: { storeFallback?: boolean } = {},
): Promise<FocusList> {
  if (!list.items.length) return list;
  const catalogue = await db.product.findMany({ select: { code: true, name: true } });
  const stages = await getStageConfig(db);
  const { currency } = await getOrganisationLocale(db.organisationId);
  const items = await Promise.all(
    list.items.map(async (item) => {
      const facts = {
        currency,
        dealName: item.name,
        accountName: item.account,
        stage: stageName(stages, item.stage),
        grade: GRADE_WORD[item.grade],
        score: item.score,
        weightedValue: item.weightedValue,
        urgency: item.urgency.label,
        nextStep: item.nextBestActions[0] ?? null,
        productCodes: item.productCodes ?? [],
        catalogue,
      };
      const out = await generateNarrativeResult(
        db.organisationId,
        {
          kind: FOCUS_KIND,
          refId: item.id,
          prompt: buildFocusPrompt(facts),
          task: focusTask(facts),
          fallback: item.reason,
          accept: (reply) => acceptOneLiner(reply, facts),
          storeFallback: opts.storeFallback,
          retryTemplate: opts.storeFallback,
        },
        deps,
      );
      return {
        ...item,
        reason: out.text,
        reasonSource: out.template ? ("template" as const) : ("ai" as const),
      };
    }),
  );
  return { ...list, items };
}

// ---------- Insights feed (E5-06) ----------

/** Reads everything the insight rules need, in a handful of queries. */
export async function loadInsightSnapshot(
  db: Client,
  now: Date = new Date(),
): Promise<InsightSnapshot> {
  const [sectors, deals, accounts, catalogue, renewals, lateItems, openCases, rules] =
    await Promise.all([
      listSectorOptions(db),
      db.opportunity.findMany({
        select: {
          id: true,
          stage: true,
          grade: true,
          amount: true,
          weightedValue: true,
          budgetConfirmed: true,
          closeDate: true,
          lastActivityAt: true,
          accountId: true,
          account: { select: { sector: true } },
          committee: { where: { role: "ECONOMIC_BUYER" }, select: { id: true }, take: 1 },
        },
      }),
      db.account.findMany({
        select: {
          id: true,
          name: true,
          sector: true,
          sites: true,
          lifecycle: true,
          subscriptions: {
            where: { active: true },
            select: { productCode: true, annualValue: true },
          },
          events: {
            where: {
              OR: [
                { type: "DC_TOUR", occurredAt: { lte: now } },
                { type: "DEMO", productCode: { not: null }, occurredAt: { lte: now } },
                OPEN_ESCALATION,
              ],
            },
            select: { type: true, productCode: true, occurredAt: true, meta: true },
          },
          contracts: {
            where: {
              status: { in: ["ACTIVE", "SIGNED"] },
              endDate: { gte: now, lte: new Date(now.getTime() + 90 * DAY_MS) },
            },
            orderBy: { endDate: "asc" },
            select: { endDate: true },
            take: 1,
          },
          opportunities: {
            where: { stage: OPEN_STAGE_FILTER, committee: { some: { role: "CHAMPION" } } },
            select: { id: true },
            take: 1,
          },
        },
      }),
      db.product.findMany({ select: { code: true, name: true, category: true, listPrice: true } }),
      db.contract.findMany({
        where: {
          status: { in: ["ACTIVE", "SIGNED"] },
          endDate: { gte: now, lte: new Date(now.getTime() + 90 * DAY_MS) },
        },
        orderBy: { endDate: "asc" },
        select: {
          id: true,
          title: true,
          accountId: true,
          endDate: true,
          account: { select: { name: true } },
        },
      }),
      // E19-04: handover steps past their due date.
      db.handoverItem.findMany({
        where: { done: false, dueAt: { lt: now } },
        orderBy: [{ dueAt: "asc" }, { position: "asc" }],
        select: {
          label: true,
          handover: {
            select: {
              id: true,
              accountId: true,
              account: { select: { name: true } },
              opportunity: { select: { name: true } },
            },
          },
        },
      }),
      // E19-05: open High and Critical support cases.
      db.supportCase.findMany({
        where: { status: { not: "RESOLVED" }, severity: { in: ["HIGH", "CRITICAL"] } },
        orderBy: { openedAt: "asc" },
        select: {
          id: true,
          subject: true,
          severity: true,
          accountId: true,
          account: { select: { name: true } },
        },
      }),
      loadRules(db),
    ]);

  const tourSince = now.getTime() - 180 * DAY_MS;
  const facts = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    facts: {
      sector: a.sector,
      sites: a.sites,
      lifecycle: a.lifecycle,
      owned: a.subscriptions.map((s) => s.productCode),
      dcTourWithin180d: a.events.some(
        (e) => e.type === "DC_TOUR" && e.occurredAt.getTime() >= tourSince,
      ),
      demoedProducts: a.events.flatMap((e) =>
        e.type === "DEMO" && e.productCode ? [e.productCode] : [],
      ),
      championExists: a.opportunities.length > 0,
      openEscalations: a.events.filter((e) => isOpenEscalation(e.meta)).length,
      renewalWithin90d: a.contracts.length > 0,
    },
  }));
  // One matrix per sector gives each account its recommendations with its sector peers.
  const bySector = new Map<string, typeof facts>();
  for (const f of facts) {
    bySector.set(f.facts.sector, [...(bySector.get(f.facts.sector) ?? []), f]);
  }
  const reco = new Map<
    string,
    { whitespaceValue: number; top: { code: string; p: number } | null }
  >();
  for (const group of bySector.values()) {
    for (const row of buildWhitespaceMatrix(group, catalogue, rules).rows) {
      const best = row.cells
        .flatMap((c) => (c.state === "recommended" ? [{ code: c.code, p: c.probability }] : []))
        .sort((x, y) => y.p - x.p)[0];
      reco.set(row.id, { whitespaceValue: row.whitespaceValue, top: best ?? null });
    }
  }
  const productName = new Map(catalogue.map((p) => [p.code, p.name]));
  const finalStage = lastOpenStage(await getStageConfig(db));

  const late = new Map<
    string,
    { accountId: string; accountName: string; dealName: string; steps: string[] }
  >();
  for (const i of lateItems) {
    const h = late.get(i.handover.id) ?? {
      accountId: i.handover.accountId,
      accountName: i.handover.account.name,
      dealName: i.handover.opportunity.name,
      steps: [],
    };
    h.steps.push(i.label);
    late.set(i.handover.id, h);
  }
  return {
    now,
    sectorNames: sectorNames(sectors),
    overdueHandovers: [...late.values()],
    openCases: openCases.map((c) => ({
      caseId: c.id,
      subject: c.subject,
      severity: c.severity === "CRITICAL" ? ("CRITICAL" as const) : ("HIGH" as const),
      accountId: c.accountId,
      accountName: c.account.name,
    })),
    currency: (await getOrganisationLocale(db.organisationId)).currency,
    // E20-05: what the organisation calls a visit (the DC_TOUR engagement type).
    visitLabel: (await getIndustryView(db.organisationId)).vocabulary.labels.engagementType.DC_TOUR,
    finalStage: { key: finalStage.stage, name: finalStage.name },
    renewals: renewals.map((c) => ({
      contractId: c.id,
      title: c.title,
      accountId: c.accountId,
      accountName: c.account.name,
      endDate: c.endDate,
    })),
    deals: deals.map(({ account, committee, ...d }) => ({
      ...d,
      sector: account.sector,
      hasEconomicBuyer: committee.length > 0,
    })),
    accounts: accounts.map((a) => {
      const r = reco.get(a.id);
      const ends = a.contracts[0]?.endDate;
      return {
        id: a.id,
        name: a.name,
        sector: a.sector,
        lifecycle: a.lifecycle,
        arr: a.subscriptions.reduce((n, s) => n + s.annualValue, 0),
        toured: a.events.some((e) => e.type === "DC_TOUR"),
        renewsInDays: ends ? Math.ceil((ends.getTime() - now.getTime()) / DAY_MS) : null,
        topRecommendation: r?.top
          ? { productName: productName.get(r.top.code) ?? r.top.code, probability: r.top.p }
          : null,
        whitespaceValue: r?.whitespaceValue ?? 0,
      };
    }),
  };
}

/**
 * Rebuilds the insights feed from the current data (nightly, on seed, and when the feed is
 * empty). An insight that is still true keeps its row, so a dismissed one stays dismissed.
 */
export async function refreshInsights(
  db: Client,
  now: Date = new Date(),
): Promise<{ total: number; created: number; updated: number; removed: number }> {
  const drafts = generateInsights(await loadInsightSnapshot(db, now));
  // Deal risk flags (E16-06) carry a dedupe key and belong to their own job, not the feed.
  const stored = await db.insight.findMany({
    where: { dedupeKey: null },
    select: {
      id: true,
      type: true,
      accountId: true,
      linkHref: true,
      title: true,
      body: true,
      severity: true,
    },
  });
  const plan = planInsightSync(drafts, stored);
  await db.insight.deleteMany({ where: { id: { in: plan.remove } } });
  for (const u of plan.update) await db.insight.update({ where: { id: u.id }, data: u.data });
  await db.insight.createMany({ data: plan.create.map((c) => ({ ...c, createdAt: now })) });
  // A new warning or opportunity on an account tells its owner (the bell).
  const accountIds = [...new Set(plan.create.flatMap((c) => (c.accountId ? [c.accountId] : [])))];
  if (accountIds.length) {
    const owners = new Map(
      (
        await db.account.findMany({
          where: { id: { in: accountIds } },
          select: { id: true, ownerId: true },
        })
      ).map((a) => [a.id, a.ownerId]),
    );
    await createNotifications(
      db.organisationId,
      plan.create.map((c) =>
        insightNotice(
          { title: c.title, body: c.body, severity: c.severity, linkHref: c.linkHref ?? null },
          c.accountId ? owners.get(c.accountId) : null,
        ),
      ),
      null,
    );
  }
  return {
    total: drafts.length,
    created: plan.create.length,
    updated: plan.update.length,
    removed: plan.remove.length,
  };
}

/** Dismisses (or restores) an insight for everyone. Roles that can edit records may; audited. */
export async function setInsightDismissed(
  user: SessionUser,
  id: string,
  dismissed: boolean,
): Promise<{ id: string; dismissed: boolean }> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  if (typeof id !== "string" || !/^[\w-]{1,40}$/.test(id) || typeof dismissed !== "boolean") {
    throw new AppError("VALIDATION", "That insight isn't available.");
  }
  // A deal risk flag is dismissed with a reason, through its own module (E16-06).
  const before = await db.insight.findFirst({
    where: { id, dedupeKey: null },
    select: { id: true, dismissed: true, accountId: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That insight isn't available.");
  if (before.accountId) {
    const visible = await db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: before.accountId }] },
      select: { id: true },
    });
    if (!visible) throw new AppError("NOT_FOUND", "That insight isn't available.");
  }
  return withAudit(
    {
      actor: user,
      entity: "Insight",
      entityId: id,
      action: "UPDATE",
      before: { dismissed: before.dismissed },
      after: (r: { dismissed: boolean }) => ({ dismissed: r.dismissed }),
    },
    () =>
      db.insight.update({
        where: { id },
        data: { dismissed },
        select: { id: true, dismissed: true },
      }),
  );
}

// ---------- Playbook from grade gaps (E3-05) ----------

/**
 * "Generate from deal gaps" on the ABM account plan: adds a playbook task for each next best
 * action of the account's open deals (read from each deal's score explanation; a deal that was
 * never scored is scored first). Creates the plan when the account has none. Needs
 * "abm.manage" (admin, manager, marketing). Audited.
 */
export async function generatePlaybook(
  user: SessionUser,
  accountId: string,
  now: Date = new Date(),
): Promise<{ added: number; total: number }> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "abm.manage");
  if (typeof accountId !== "string" || !/^[\w-]{1,40}$/.test(accountId)) {
    throw new AppError("VALIDATION", "That account isn't available.");
  }
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: {
      id: true,
      accountPlan: { select: { id: true, playbook: true } },
      opportunities: {
        where: { stage: OPEN_STAGE_FILTER },
        orderBy: [{ amount: "desc" }, { id: "asc" }],
        select: { id: true, name: true, explanation: true },
      },
    },
  });
  if (!account) throw new AppError("NOT_FOUND", "That account isn't available.");

  const deals = [];
  for (const o of account.opportunities) {
    const explanation =
      (o.explanation as unknown as ScoreExplanation | null) ??
      (await recomputeOpportunity(db, o.id, { now }));
    deals.push({ name: o.name, nextBestActions: explanation?.nextBestActions ?? [] });
  }
  const before = parsePlaybook(account.accountPlan?.playbook);
  const { playbook, added } = playbookFromGaps(deals, before, now);

  await withAudit(
    {
      actor: user,
      entity: "AccountPlan",
      entityId: accountId,
      action: account.accountPlan ? "UPDATE" : "CREATE",
      before: account.accountPlan ? { playbook: before } : undefined,
      after: () => ({ playbook }),
    },
    () =>
      db.accountPlan.upsert({
        where: { accountId },
        update: { playbook },
        create: {
          accountId,
          ...EMPTY_PLAN_TEXT,
          playbook,
        },
        select: { id: true },
      }),
  );
  return { added, total: playbook.length };
}

// ---------- Demo warm-up (E10-02) ----------

/** How many accounts or lists are described at once; Brutus is given five seconds each. */
const WARM_BATCH = 6;

/**
 * The warm-up's Brutus calls per minute: under Brutus's default of 60 per product, with room left
 * for people pressing Regenerate while it runs. About 135 calls take some three and a half minutes.
 */
export const WARM_CALLS_PER_MINUTE = 40;

async function inBatches<T>(
  items: readonly T[],
  work: (item: T) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < items.length; i += WARM_BATCH) {
    await Promise.all(items.slice(i, i + WARM_BATCH).map(work));
  }
}

/**
 * Fills what the demo reads, so it runs with the network off (TC-43, TC-83): the top three
 * recommendations of every account with a service (stored in `Recommendation`, their words in
 * `AiArtifact`) and the one-liner of every row of every user's Focus List. Brutus writes the
 * words when it is reachable; otherwise the template is cached in its place. Runs after a seed
 * (the scheduler sees unscored deals) and every night; a second run only fills what is new.
 */
export async function warmDemoCache(
  db: Client,
  opts: {
    now?: Date;
    deps?: Partial<NarrativeDeps>;
    /** Awaited before each Brutus call; defaults to `WARM_CALLS_PER_MINUTE`, evenly spaced. */
    pace?: () => Promise<void>;
  } = {},
): Promise<{ recommendations: number; oneLiners: number }> {
  const now = opts.now ?? new Date();
  // Brutus allows 60 calls a minute per product and answers 429 past that. The warm-up makes one
  // call per uncached text (about 135 after a seed), so it is paced (seen on dev, 2026-12-02).
  const deps: Partial<NarrativeDeps> = {
    ...opts.deps,
    beforeCall: opts.pace ?? createRateLimiter({ perMinute: WARM_CALLS_PER_MINUTE }),
  };
  const accounts = await db.account.findMany({
    where: { subscriptions: { some: { active: true } } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  let recommendations = 0;
  await inBatches(accounts, async (a) => {
    const cards = await refreshRecommendations(db, a.id, { now, storeFallback: true, deps });
    recommendations += cards.length;
  });

  // Every active member's Focus List: a rep's own top five, anyone else's top ten of everything.
  const [members, deals] = await Promise.all([
    db.membership.findMany({
      where: { organisationId: db.organisationId, active: true },
      select: { userId: true, role: true },
    }),
    db.opportunity.findMany({
      where: { stage: OPEN_STAGE_FILTER },
      select: {
        id: true,
        name: true,
        stage: true,
        grade: true,
        score: true,
        amount: true,
        weightedValue: true,
        closeDate: true,
        lastActivityAt: true,
        productCodes: true,
        explanation: true,
        ownerId: true,
        account: { select: { name: true } },
        owner: { select: { name: true } },
      },
    }),
  ]);
  const locale = await getOrganisationLocale(db.organisationId);
  const rows = new Map<string, FocusItem>();
  const seenLimits = new Set<number>();
  for (const u of members.map((m) => ({ id: m.userId, role: m.role }))) {
    const limit = focusLimit(u.role);
    // Everyone who is not a rep sees the same list, so it is ranked once.
    if (u.role !== "REP" && seenLimits.has(limit)) continue;
    if (u.role !== "REP") seenLimits.add(limit);
    const mine = deals
      .filter((d) => u.role !== "REP" || d.ownerId === u.id)
      .map(({ account, owner, explanation, ...d }) => ({
        ...d,
        account: account.name,
        owner: owner.name,
        nextBestActions: (explanation as unknown as ScoreExplanation | null)?.nextBestActions ?? [],
      }));
    for (const item of rankFocus(mine, now, limit, locale)) rows.set(item.id, item);
  }
  const items = [...rows.values()];
  for (let i = 0; i < items.length; i += WARM_BATCH) {
    await withFocusOneLiners(
      db,
      { items: items.slice(i, i + WARM_BATCH), limit: WARM_BATCH },
      deps,
      { storeFallback: true },
    );
  }
  return { recommendations, oneLiners: items.length };
}
