// competitors module - reads (E15-07). Every read goes through tenantDb for one organisation.

import "server-only";

import type { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { LOST_STAGE, OPEN_STAGE_FILTER, WON_STAGE } from "@/modules/pipeline/types";

import { competitorWinRates, headToHead, topCompetitorId, winRateRange } from "./service";
import type { Battlecard, DealCompetitors, HeadToHeadView, WinRatesView } from "./types";

const CARD_SELECT = {
  id: true,
  name: true,
  strengths: true,
  weaknesses: true,
  positioning: true,
  questions: true,
  active: true,
  updatedAt: true,
  _count: { select: { deals: { where: { opportunity: { stage: OPEN_STAGE_FILTER } } } } },
} satisfies Prisma.CompetitorSelect;

function card(c: Prisma.CompetitorGetPayload<{ select: typeof CARD_SELECT }>): Battlecard {
  return {
    id: c.id,
    name: c.name,
    strengths: c.strengths ?? "",
    weaknesses: c.weaknesses ?? "",
    positioning: c.positioning ?? "",
    questions: c.questions ?? "",
    active: c.active,
    openDeals: c._count.deals,
    updatedAt: c.updatedAt.toISOString(),
  };
}

/** Every competitor with its battlecard, active ones first. Everyone reads them. */
export async function listCompetitors(user: SessionUser): Promise<Battlecard[]> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const rows = await db.competitor.findMany({
    select: CARD_SELECT,
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });
  return rows.map(card);
}

/** One competitor's battlecard (the Kit library's full battlecard). Everyone reads it. */
export async function getCompetitor(user: SessionUser, id: string): Promise<Battlecard> {
  assertCan(user, "records.view");
  const row = await tenantDb(user.organisationId).competitor.findUnique({
    where: { id: String(id) },
    select: CARD_SELECT,
  });
  if (!row) throw new AppError("NOT_FOUND", "That competitor isn't available.");
  return card(row);
}

/** Active competitors, for naming one on a deal or as the one a lost deal went to. */
export async function competitorOptions(user: SessionUser) {
  assertCan(user, "records.view");
  return tenantDb(user.organisationId).competitor.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function visibleDeal(db: TenantClient, user: SessionUser, id: string) {
  const deal = await db.opportunity.findFirst({
    where: { AND: [{ id: String(id) }, opportunityReadFilter(user)] },
    select: { id: true, ownerId: true, competitorPresent: true },
  });
  if (!deal) throw new AppError("NOT_FOUND", "That deal isn't available.");
  return deal;
}

/** The deal drawer's Competitors section: who is named, with their battlecards. */
export async function getDealCompetitors(
  user: SessionUser,
  opportunityId: string,
): Promise<DealCompetitors> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const deal = await visibleDeal(db, user, opportunityId);
  const [named, active] = await Promise.all([
    db.competitor.findMany({
      where: { deals: { some: { opportunityId: deal.id } } },
      select: CARD_SELECT,
      orderBy: { name: "asc" },
    }),
    db.competitor.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const ids = new Set(named.map((n) => n.id));
  return {
    named: named.map(card),
    options: active.filter((c) => !ids.has(c.id)),
    canEdit: canEditRecord(user, deal),
  };
}

/**
 * Win rate with and without each competitor (E15-07): closed deals the user can see whose
 * expected close date falls in the range. A SQL spot-check counts the same rows.
 */
export async function getCompetitorWinRates(
  user: SessionUser,
  raw: { from?: string; to?: string },
  now = new Date(),
): Promise<WinRatesView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const range = winRateRange(raw, now);
  const [competitors, deals] = await Promise.all([
    db.competitor.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.opportunity.findMany({
      where: {
        AND: [
          opportunityReadFilter(user),
          { stage: { in: [WON_STAGE, LOST_STAGE] } },
          { closeDate: { gte: range.from, lte: range.to } },
        ],
      },
      select: { stage: true, competitors: { select: { competitorId: true } } },
    }),
  ]);
  const closed = deals.map((d) => ({
    won: d.stage === WON_STAGE,
    competitorIds: d.competitors.map((c) => c.competitorId),
  }));
  return {
    fromIso: range.fromIso,
    toIso: range.toIso,
    rows: competitorWinRates(competitors, closed),
    closed: closed.length,
  };
}

/**
 * Head to head (Insights tab): our record against the competitor named on the most closed deals
 * the user can see in the range (the win-rate range): deals met, won, by sector, and the most
 * common recorded loss reason. Null when no closed deal named a competitor.
 */
export async function getHeadToHead(
  user: SessionUser,
  raw: { from?: string; to?: string },
  now = new Date(),
): Promise<HeadToHeadView | null> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const range = winRateRange(raw, now);
  const rows = await db.opportunity.findMany({
    where: {
      AND: [
        opportunityReadFilter(user),
        { stage: { in: [WON_STAGE, LOST_STAGE] } },
        { closeDate: { gte: range.from, lte: range.to } },
        { competitors: { some: {} } },
      ],
    },
    select: {
      stage: true,
      lostReason: true,
      account: { select: { sector: true } },
      competitors: { select: { competitorId: true } },
    },
  });
  const deals = rows.map((d) => ({
    won: d.stage === WON_STAGE,
    competitorIds: d.competitors.map((c) => c.competitorId),
    sector: d.account.sector,
    lostReason: d.lostReason,
  }));
  const id = topCompetitorId(deals);
  if (!id) return null;
  const competitor = await db.competitor.findUnique({ where: { id }, select: { name: true } });
  if (!competitor) return null;
  return {
    id,
    name: competitor.name,
    fromIso: range.fromIso,
    toIso: range.toIso,
    ...headToHead(id, deals),
  };
}
