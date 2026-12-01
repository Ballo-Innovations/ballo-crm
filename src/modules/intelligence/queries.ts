// intelligence module - Scoring, grading, recommender, insights, LLM narration.
// Owner: Dev B | Epic: E4, E5 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Row-level filters apply here: reps see own + team records.

import "server-only";

import { db } from "@/lib/db";
import { accountReadFilter, type RbacUser } from "@/lib/rbac";

import { OPEN_STAGES } from "@/modules/pipeline/types";

import { computeRecommendations, RECO_KIND, recomputeOpportunity } from "./mutations";
import { buildRecommendationPrompt, recommendationFallback } from "./narrative/service";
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
  const where = { id: opportunityId, account: accountReadFilter(user) };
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
    await recomputeOpportunity(opportunityId, { now });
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
  return db.opportunity.findMany({
    where: {
      accountId,
      stage: { in: [...OPEN_STAGES] },
      account: accountReadFilter(user),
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
  const limit = focusLimit(user.role);
  const rows = await db.opportunity.findMany({
    where: {
      stage: { in: [...OPEN_STAGES] },
      account: accountReadFilter(user),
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
  const deals = rows.map(({ account, owner, explanation, ...r }) => ({
    ...r,
    account: account.name,
    owner: owner.name,
    nextBestActions: (explanation as unknown as ScoreExplanation | null)?.nextBestActions ?? [],
  }));
  return { items: rankFocus(deals, now, limit), limit };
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
  const visible = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true },
  });
  if (!visible) return null;
  const computed = await computeRecommendations(accountId, now);
  if (!computed) return null;
  const prompts = computed.results.map((r) =>
    buildRecommendationPrompt(computed.facts.get(r.productCode)!),
  );
  const cached = await db.aiArtifact.findMany({
    where: { kind: RECO_KIND, prompt: { in: prompts } },
    orderBy: { createdAt: "desc" },
    select: { prompt: true, output: true },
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
      narrativeSource: hit ? "ai" : "template",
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
  const [account, product] = await Promise.all([
    db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: accountId }] },
      select: { id: true, name: true },
    }),
    db.product.findUnique({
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
