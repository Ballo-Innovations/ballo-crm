// competitors module - reads (E15-07). Every read goes through tenantDb for one organisation.

import "server-only";

import type { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { competitorWinRates, winRateRange } from "./service";
import type { Battlecard, DealCompetitors, WinRatesView } from "./types";

const OPEN_STAGES = ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"] as const;

const CARD_SELECT = {
  id: true,
  name: true,
  strengths: true,
  weaknesses: true,
  positioning: true,
  questions: true,
  active: true,
  updatedAt: true,
  _count: { select: { deals: { where: { opportunity: { stage: { in: [...OPEN_STAGES] } } } } } },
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
          { stage: { in: ["CLOSED_WON", "CLOSED_LOST"] } },
          { closeDate: { gte: range.from, lte: range.to } },
        ],
      },
      select: { stage: true, competitors: { select: { competitorId: true } } },
    }),
  ]);
  const closed = deals.map((d) => ({
    won: d.stage === "CLOSED_WON",
    competitorIds: d.competitors.map((c) => c.competitorId),
  }));
  return {
    fromIso: range.fromIso,
    toIso: range.toIso,
    rows: competitorWinRates(competitors, closed),
    closed: closed.length,
  };
}
