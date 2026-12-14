// dealrisk module - reads (E16-06). Every read goes through tenantDb (ADR-005) and the reader's
// own view of the deals.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, can, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { RISK_KEY_PREFIX } from "./mutations";
import { RISK_LABEL, flagsByRep, riskKeyOf } from "./service";
import type { DealRiskView, RiskByRepView, RiskFlagRow } from "./types";

/** A deal's risk flags: the open ones first, then the dismissed ones with their reasons. */
export async function dealRiskFlags(
  user: SessionUser,
  opportunityId: string,
): Promise<DealRiskView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const deal = await db.opportunity.findFirst({
    where: { AND: [opportunityReadFilter(user), { id: String(opportunityId) }] },
    select: { id: true, ownerId: true },
  });
  if (!deal) throw new AppError("NOT_FOUND", "That deal isn't available.");
  const rows = await db.insight.findMany({
    where: { opportunityId: deal.id, dedupeKey: { startsWith: RISK_KEY_PREFIX } },
    orderBy: [{ dismissed: "asc" }, { createdAt: "desc" }, { id: "asc" }],
    take: 50,
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      sourceQuote: true,
      createdAt: true,
      dismissed: true,
      dismissedReason: true,
      dismissedAt: true,
      dismissedById: true,
    },
  });
  const ids = [...new Set(rows.flatMap((r) => (r.dismissedById ? [r.dismissedById] : [])))];
  const people = ids.length
    ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const flags: RiskFlagRow[] = rows.flatMap((r) => {
    const rule = riskKeyOf(r.type);
    if (!rule) return [];
    return [
      {
        id: r.id,
        rule,
        label: RISK_LABEL[rule],
        title: r.title,
        body: r.body,
        quote: r.sourceQuote,
        createdAt: r.createdAt.toISOString(),
        dismissed: r.dismissed,
        dismissedReason: r.dismissedReason,
        dismissedAt: r.dismissedAt?.toISOString() ?? null,
        dismissedBy: r.dismissedById ? (nameOf.get(r.dismissedById) ?? null) : null,
      },
    ];
  });
  return { canDismiss: can(user, "records.edit") && canEditRecord(user, deal), flags };
}

/** Intelligence: the open risk flags on the deals a manager can see, grouped by the deal's rep. */
export async function riskFlagsByRep(user: SessionUser): Promise<RiskByRepView> {
  assertCan(user, "dashboards.executive");
  const db = tenantDb(user.organisationId);
  const rows = await db.insight.findMany({
    where: {
      dismissed: false,
      dedupeKey: { startsWith: RISK_KEY_PREFIX },
      opportunity: opportunityReadFilter(user),
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 300,
    select: {
      id: true,
      type: true,
      title: true,
      sourceQuote: true,
      opportunity: {
        select: { id: true, name: true, owner: { select: { id: true, name: true } } },
      },
    },
  });
  const flat = rows.flatMap((r) => {
    const rule = riskKeyOf(r.type);
    if (!rule || !r.opportunity) return [];
    return [
      {
        id: r.id,
        rule,
        title: r.title,
        quote: r.sourceQuote,
        dealId: r.opportunity.id,
        dealName: r.opportunity.name,
        ownerId: r.opportunity.owner.id,
        ownerName: r.opportunity.owner.name,
      },
    ];
  });
  return { reps: flagsByRep(flat), total: flat.length };
}
