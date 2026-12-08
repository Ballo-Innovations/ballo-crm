// leadgen module - lead routing (E13-18), the database side: the inputs the rules read, and the
// once-only insight for a lead past its first-response time. Everything goes through one
// organisation's tenant client (ADR-005), so only its own members, territories and leads count.

import "server-only";

import { Role } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { TenantClient } from "@/lib/tenant-db";

import {
  DEFAULT_RESPONSE_HOURS,
  isFirstResponseOverdue,
  OVERDUE_INSIGHT_TYPE,
  overdueInsight,
  type RegionSectorRule,
  type RoutingContext,
} from "./routing";

/** How many recent assignments the round robin looks back over. */
const RECENT_WINDOW = 200;

/**
 * The organisation's routing settings. Rules edited in Settings and the response time need a
 * place to live (an organisation settings field, not in the schema yet); until then every
 * organisation uses the defaults, and its territories (region and sector, worked by a team)
 * are its region and sector rules.
 */
export type RoutingSettings = {
  roundRobin: boolean;
  responseHours: number;
  rules: RegionSectorRule[];
};

export const DEFAULT_ROUTING_SETTINGS: RoutingSettings = {
  roundRobin: false,
  responseHours: DEFAULT_RESPONSE_HOURS,
  rules: [],
};

/** Region and sector rules from the organisation's territories: each goes to its team. */
async function territoryRules(db: TenantClient): Promise<RegionSectorRule[]> {
  const territories = await db.territory.findMany({
    where: { teamId: { not: null } },
    select: { name: true, regions: true, sectors: true, teamId: true },
    orderBy: { name: "asc" },
  });
  if (!territories.length) return [];
  const members = await db.teamMember.findMany({
    where: { teamId: { in: territories.map((t) => t.teamId!) } },
    select: { teamId: true, userId: true },
    orderBy: { addedAt: "asc" },
  });
  return territories.map((t) => ({
    label: `territory:${t.name}`,
    regions: t.regions,
    sectors: t.sectors,
    userIds: members.filter((m) => m.teamId === t.teamId).map((m) => m.userId),
  }));
}

/** Everything the rules table needs about one organisation. */
export async function loadRoutingContext(
  db: TenantClient,
  settings: RoutingSettings = DEFAULT_ROUTING_SETTINGS,
): Promise<RoutingContext> {
  const members = await db.membership.findMany({
    where: { active: true },
    select: { userId: true, role: true },
    orderBy: { createdAt: "asc" },
  });
  const recent = await db.lead.findMany({
    where: { ownerId: { not: null }, assignedAt: { not: null } },
    select: { ownerId: true },
    orderBy: { assignedAt: "desc" },
    take: RECENT_WINDOW,
  });
  return {
    activeMemberIds: new Set(members.map((m) => m.userId)),
    repIds: members.filter((m) => m.role === Role.REP).map((m) => m.userId),
    rules: [...settings.rules, ...(await territoryRules(db))],
    roundRobin: settings.roundRobin,
    recentOwnerIds: recent.flatMap((r) => (r.ownerId ? [r.ownerId] : [])),
  };
}

/** The account's owner, for a lead on an account. */
export async function accountOwnerOf(
  db: TenantClient,
  accountId: string | null,
): Promise<string | null> {
  if (!accountId) return null;
  const account = await db.account.findFirst({
    where: { id: accountId },
    select: { ownerId: true },
  });
  return account?.ownerId ?? null;
}

/** The sender, when they are a rep of this organisation (an API key's owner). */
export async function sendingRep(db: TenantClient, actorId: string | null): Promise<string | null> {
  if (!actorId) return null;
  const m = await db.membership.findFirst({
    where: { userId: actorId, role: Role.REP },
    select: { userId: true },
  });
  return m?.userId ?? null;
}

/** The audit entity that records "this lead's overdue insight was raised", so it is raised once. */
const OVERDUE_AUDIT_ENTITY = "LeadFirstResponseOverdue";

/**
 * Raises one insight for each new lead past its first-response time that has not had one yet.
 * The lead is not reassigned. Returns how many were raised. The audit row is the "once" marker:
 * it outlives the insight feed, which the nightly refresh rebuilds.
 */
export async function raiseOverdueInsights(
  organisationId: string,
  db: TenantClient,
  now: Date,
): Promise<number> {
  const due = await db.lead.findMany({
    where: { status: "NEW", firstTouchAt: null, slaDueAt: { lt: now } },
    select: { id: true, company: true, status: true, slaDueAt: true, ownerId: true },
    orderBy: { slaDueAt: "asc" },
    take: 200,
  });
  const overdue = due.filter((l) => isFirstResponseOverdue(l, now));
  if (!overdue.length) return 0;
  const raised = new Set(
    (
      await db.auditLog.findMany({
        where: { entity: OVERDUE_AUDIT_ENTITY, entityId: { in: overdue.map((l) => l.id) } },
        select: { entityId: true },
      })
    ).map((a) => a.entityId),
  );
  const fresh = overdue.filter((l) => !raised.has(l.id));
  if (!fresh.length) return 0;
  const owners = new Map(
    (
      await db.membership.findMany({
        where: { userId: { in: fresh.flatMap((l) => (l.ownerId ? [l.ownerId] : [])) } },
        select: { userId: true, user: { select: { name: true } } },
      })
    ).map((m) => [m.userId, m.user.name]),
  );
  for (const lead of fresh) {
    const draft = overdueInsight({
      id: lead.id,
      company: lead.company,
      owner: lead.ownerId ? (owners.get(lead.ownerId) ?? null) : null,
    });
    await withAudit(
      {
        actor: null,
        organisationId,
        entity: OVERDUE_AUDIT_ENTITY,
        entityId: lead.id,
        action: "CREATE",
        after: (i: unknown) => i,
      },
      () => db.insight.create({ data: { ...draft, createdAt: now } }),
    );
  }
  return fresh.length;
}

export { OVERDUE_INSIGHT_TYPE };
