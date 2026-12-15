// intelligence module - Scoring, grading, recommender, insights, LLM narration.
// Owner: Dev B | Epic: E4, E5 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Row-level filters apply here: reps see own + team records.

import "server-only";

import { getOrganisationLocale, organisationCanWrite } from "@/lib/organisation";
import type { SectorKey } from "@/modules/sectors/types";
import { tenantDb } from "@/lib/tenant-db";
import { TEMPLATE_MODEL } from "@/lib/narrative-client";
import { InsightSeverity } from "@prisma/client";

import { accountReadFilter, type RbacUser, opportunityReadFilter } from "@/lib/rbac";

import { accountCaseHold } from "@/modules/cases/queries";
import { getStageConfig } from "@/modules/pipeline/queries";
import { stageName } from "@/modules/pipeline/service";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import type { BoardAccount } from "./insights/board";
import { INSIGHT_TYPES, type InsightRow, type InsightType } from "./insights/types";
import {
  computeRecommendations,
  RECO_KIND,
  recomputeOpportunity,
  refreshInsights,
} from "./mutations";
import { buildRecommendationPrompt, recommendationFallback } from "./narrative/service";
import { buildWhitespaceMatrix } from "./recommender/service";
import type { WhitespaceMatrix } from "./recommender/types";
import { loadRules } from "./rules/queries";
import { ESCALATION_META_KEY, ESCALATION_OPEN } from "./service";
import { focusLimit, rankFocus, toScoreView } from "./service";
import type {
  AccountDeal,
  FocusList,
  OpportunityPrefill,
  RecommendationCard,
  ScoreExplanation,
  ScoreView,
} from "./types";

/** How many history points the sparkline gets: the most recent ones. */
const HISTORY_POINTS = 30;

/**
 * The Score tab for one deal (E4-03): the stored explanation as a view model plus the score
 * history. Null when the deal does not exist or the user cannot see it. A deal that has never
 * been through the engine (for example one seeded with a number) is scored on first view.
 */
export async function getScoreView(
  user: RbacUser,
  opportunityId: string,
  now: Date = new Date(),
): Promise<ScoreView | null> {
  const db = tenantDb(user.organisationId);
  const where = { id: opportunityId, ...opportunityReadFilter(user) };
  const select = {
    explanation: true,
    scoreHistory: {
      orderBy: [{ at: "desc" as const }, { id: "desc" as const }],
      take: HISTORY_POINTS,
      select: { at: true, score: true, grade: true },
    },
  };
  let deal = await db.opportunity.findFirst({ where, select });
  if (!deal) return null;
  if (!deal.explanation) {
    // Scoring writes; a read-only organisation (E12-11) sees the deal as not scored yet.
    if (!(await organisationCanWrite(user.organisationId))) return null;
    await recomputeOpportunity(db, opportunityId, { now });
    deal = await db.opportunity.findFirst({ where, select });
    if (!deal?.explanation) return null;
  }
  return toScoreView(deal.explanation as unknown as ScoreExplanation, deal.scoreHistory, now);
}

/**
 * The account's open deals for Account 360 (E4-04), biggest first, each with the grade and
 * score for its badge. Empty when the account is not visible to the user.
 */
export async function listAccountDeals(user: RbacUser, accountId: string): Promise<AccountDeal[]> {
  const db = tenantDb(user.organisationId);
  return db.opportunity.findMany({
    where: {
      accountId,
      stage: OPEN_STAGE_FILTER,
      ...opportunityReadFilter(user),
    },
    orderBy: [{ amount: "desc" }, { id: "asc" }],
    take: 20,
    select: { id: true, name: true, stage: true, grade: true, score: true, amount: true },
  });
}

/**
 * The Focus List (E4-06): the open deals to work today, ranked by weighted value x urgency. A
 * rep gets their own top 5; a manager (and any other role that can see deals) the top 10 of
 * everything they can see.
 */
export async function listFocus(user: RbacUser, now: Date = new Date()): Promise<FocusList> {
  const db = tenantDb(user.organisationId);
  const limit = focusLimit(user.role);
  const rows = await db.opportunity.findMany({
    where: {
      stage: OPEN_STAGE_FILTER,
      ...opportunityReadFilter(user),
      ...(user.role === "REP" ? { ownerId: user.id } : {}),
    },
    // The ranking needs every open deal, not a page: urgency can lift a smaller deal.
    take: 2000,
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
      account: { select: { name: true } },
      owner: { select: { name: true } },
    },
  });
  const stages = await getStageConfig(db);
  const deals = rows.map(({ account, owner, explanation, ...r }) => ({
    ...r,
    stageName: stageName(stages, r.stage),
    account: account.name,
    owner: owner.name,
    nextBestActions: (explanation as unknown as ScoreExplanation | null)?.nextBestActions ?? [],
  }));
  const locale = await getOrganisationLocale(user.organisationId);
  return { items: rankFocus(deals, now, limit, locale), limit };
}

/**
 * The account's top three recommendations for Account 360 (E5-03). The rules run on every read,
 * so a demo logged a second ago already counts (TC-41). The words come from the cache when
 * Brutus has written them for these exact facts, else from the template (TC-43): reading never
 * calls Brutus. Null when the user cannot see the account.
 */
export async function listRecommendations(
  user: RbacUser,
  accountId: string,
  now: Date = new Date(),
): Promise<RecommendationCard[] | null> {
  const db = tenantDb(user.organisationId);
  const visible = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true },
  });
  if (!visible) return null;
  const [computed, hold] = await Promise.all([
    computeRecommendations(db, accountId, now),
    accountCaseHold(db, accountId),
  ]);
  if (!computed) return null;
  const prompts = computed.results.map((r) =>
    buildRecommendationPrompt(computed.facts.get(r.productCode)!),
  );
  const cached = await db.aiArtifact.findMany({
    where: { kind: RECO_KIND, prompt: { in: prompts } },
    orderBy: { createdAt: "desc" },
    select: { prompt: true, output: true, model: true },
  });
  return computed.results.map((r, i) => {
    const hit = cached.find((c) => c.prompt === prompts[i]);
    return {
      productCode: r.productCode,
      productName: r.productName,
      probability: r.probability,
      estimatedValue: r.estimatedValue,
      reasons: r.reasons,
      narrative: hit?.output ?? recommendationFallback(computed.facts.get(r.productCode)!),
      // A cache row written by the demo warm-up can hold the template itself (E10-02).
      narrativeSource: hit && hit.model !== TEMPLATE_MODEL ? "ai" : "template",
      hold,
    };
  });
}

/**
 * What the new-deal form starts with when it is opened from a recommendation (TC-42): the
 * account, "<account> - <product>", the product's list price and the product. Null when the
 * account is not visible or the product is not in the catalogue.
 */
export async function getOpportunityPrefill(
  user: RbacUser,
  accountId: string,
  productCode: string,
): Promise<OpportunityPrefill | null> {
  const db = tenantDb(user.organisationId);
  const [account, product] = await Promise.all([
    db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: accountId }] },
      select: { id: true, name: true },
    }),
    db.product.findFirst({
      where: { code: productCode },
      select: { code: true, name: true, listPrice: true },
    }),
  ]);
  if (!account || !product) return null;
  return {
    accountId: account.id,
    name: `${account.name} - ${product.name}`.slice(0, 120),
    amount: product.listPrice,
    productCodes: [product.code],
  };
}

const DAY_MS = 86_400_000;

/**
 * The whitespace matrix for one sector (E5-05): every account the user can see in it against
 * the catalogue, each cell owned, recommended (with the rule engine's probability) or neither.
 * One query for the accounts and their facts, whatever the number of accounts.
 */
export async function getSectorWhitespace(
  user: RbacUser,
  sector: SectorKey,
  now: Date = new Date(),
): Promise<WhitespaceMatrix> {
  const db = tenantDb(user.organisationId);
  const [catalogue, rules, accounts] = await Promise.all([
    db.product.findMany({
      select: { code: true, name: true, category: true, listPrice: true },
      orderBy: [{ category: "asc" }, { code: "asc" }],
    }),
    // The organisation's own rules (E12-20).
    loadRules(db),
    db.account.findMany({
      where: { AND: [accountReadFilter(user), { sector }] },
      take: 500,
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
              { meta: { path: [ESCALATION_META_KEY], equals: ESCALATION_OPEN } },
            ],
          },
          select: { type: true, productCode: true, meta: true },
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
    }),
  ]);
  return buildWhitespaceMatrix(
    accounts.map((a) => ({
      id: a.id,
      name: a.name,
      facts: {
        sector: a.sector,
        sites: a.sites,
        lifecycle: a.lifecycle,
        owned: a.subscriptions.map((s) => s.productCode),
        dcTourWithin180d: a.events.some((e) => e.type === "DC_TOUR"),
        demoedProducts: a.events.flatMap((e) =>
          e.type === "DEMO" && e.productCode ? [e.productCode] : [],
        ),
        championExists: a.opportunities.length > 0,
        openEscalations: a.events.filter(
          (e) =>
            !!e.meta &&
            typeof e.meta === "object" &&
            !Array.isArray(e.meta) &&
            (e.meta as Record<string, unknown>)[ESCALATION_META_KEY] === ESCALATION_OPEN,
        ).length,
        renewalWithin90d: a.contracts.length > 0,
      },
    })),
    catalogue,
    rules,
  );
}

// ---------- Insights feed (E5-06) ----------

export type InsightFilter = { severity: InsightSeverity | null };

export function parseInsightFilter(
  raw: Record<string, string | string[] | undefined>,
): InsightFilter {
  const v = Array.isArray(raw.severity) ? raw.severity[0] : raw.severity;
  const severity = Object.values(InsightSeverity).find((s) => s === String(v ?? "").toUpperCase());
  return { severity: severity ?? null };
}

export type InsightFeed = {
  items: InsightRow[];
  /** Open (not dismissed) insights per severity, before the filter, for the filter pills. */
  counts: Record<InsightSeverity, number>;
  /** Distinct insight types in the open feed. */
  types: InsightType[];
};

const SEVERITY_ORDER: Record<InsightSeverity, number> = { WARNING: 0, OPPORTUNITY: 1, INFO: 2 };

/**
 * The insights feed: what is not dismissed, warnings first. Insights about one account show
 * only to users who can see that account. When the feed has never been generated (a fresh
 * database before the first nightly run) it is generated on this first read.
 */
/**
 * How many insights the user has not dismissed, for the notification dot in the top bar. Same
 * visibility as the feed; it never generates the feed (the first visit to Intelligence does).
 */
export async function countOpenInsights(user: RbacUser): Promise<number> {
  const db = tenantDb(user.organisationId);
  return db.insight.count({
    where: {
      dismissed: false,
      dedupeKey: null,
      OR: [{ accountId: null }, { account: { is: accountReadFilter(user) } }],
    },
  });
}

export async function listInsights(
  user: RbacUser,
  filter: InsightFilter = { severity: null },
  now: Date = new Date(),
): Promise<InsightFeed> {
  const db = tenantDb(user.organisationId);
  // Building the feed writes; a read-only organisation (E12-11) keeps the feed it has.
  if (
    (await db.insight.count({ where: { dedupeKey: null } })) === 0 &&
    (await organisationCanWrite(user.organisationId))
  ) {
    await refreshInsights(db, now);
  }
  const rows = await db.insight.findMany({
    where: {
      dismissed: false,
      // Deal risk flags (E16-06) show on the deal and by rep, not in this feed.
      dedupeKey: null,
      OR: [{ accountId: null }, { account: { is: accountReadFilter(user) } }],
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      type: true,
      severity: true,
      title: true,
      body: true,
      linkHref: true,
      accountId: true,
      createdAt: true,
    },
  });
  const known = rows.filter((r): r is typeof r & { type: InsightType } =>
    (INSIGHT_TYPES as readonly string[]).includes(r.type),
  );
  const counts: Record<InsightSeverity, number> = { WARNING: 0, OPPORTUNITY: 0, INFO: 0 };
  for (const r of known) counts[r.severity] += 1;
  const items = known
    .filter((r) => !filter.severity || r.severity === filter.severity)
    .map((r) => ({ ...r, linkHref: r.linkHref ?? "/intelligence" }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
        INSIGHT_TYPES.indexOf(a.type) - INSIGHT_TYPES.indexOf(b.type) ||
        a.title.localeCompare(b.title),
    );
  return { items, counts, types: [...new Set(known.map((r) => r.type))] };
}

export type InsightBoard = {
  /** The accounts the given insights concern that the user can see, with their open pipeline. */
  accounts: BoardAccount[];
  /** Accounts the user can see, for "N of M accounts flagged". */
  accountsTotal: number;
  /** Insights the user can see that were dismissed in the last seven days and still are. */
  dismissedThisWeek: number;
};

/**
 * What the Insights tab needs beside the feed: the name, sector and open pipeline of each account
 * the insights concern, and the insights dismissed this week (from the audit log, as the insight
 * itself keeps no dismissal date).
 */
export async function getInsightBoard(
  user: RbacUser,
  accountIds: readonly string[],
  now: Date = new Date(),
): Promise<InsightBoard> {
  const db = tenantDb(user.organisationId);
  const ids = [...new Set(accountIds)];
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const [accounts, deals, accountsTotal, audits] = await Promise.all([
    db.account.findMany({
      where: { AND: [accountReadFilter(user), { id: { in: ids } }] },
      select: { id: true, name: true, sector: true },
    }),
    db.opportunity.findMany({
      where: {
        AND: [
          opportunityReadFilter(user),
          { accountId: { in: ids } },
          { stage: OPEN_STAGE_FILTER },
        ],
      },
      select: { accountId: true, amount: true },
    }),
    db.account.count({ where: accountReadFilter(user) }),
    db.auditLog.findMany({
      where: {
        entity: "Insight",
        action: "UPDATE",
        at: { gte: since, lte: now },
        after: { path: ["dismissed"], equals: true },
      },
      select: { entityId: true },
    }),
  ]);
  const atStake = new Map<string, number>();
  for (const d of deals) atStake.set(d.accountId, (atStake.get(d.accountId) ?? 0) + d.amount);
  const dismissedThisWeek = await db.insight.count({
    where: {
      id: { in: [...new Set(audits.map((a) => a.entityId))] },
      dismissed: true,
      dedupeKey: null,
      OR: [{ accountId: null }, { account: { is: accountReadFilter(user) } }],
    },
  });
  return {
    accounts: accounts.map((a) => ({ ...a, atStake: atStake.get(a.id) ?? 0 })),
    accountsTotal,
    dismissedThisWeek,
  };
}
