import "server-only";

import { LeadChannel, type Prisma } from "@prisma/client";

import { assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { winRateRange } from "@/modules/competitors/service";
import { getStageConfig } from "@/modules/pipeline/queries";
import { openStages as openStagesOf, stageLabels } from "@/modules/pipeline/service";

import { buildFunnel, drillDown } from "./service";
import type { FunnelDeal, FunnelFilter, FunnelLead, FunnelView } from "./types";
import { DEFAULT_SECTOR_KEYS } from "@/modules/sectors/types";

/**
 * Whose records the funnel counts (E17-02): a rep their own, a manager with a team the team's,
 * anyone else everyone's. `ownerIds` null means no limit.
 */
async function funnelScope(
  db: TenantClient,
  user: RbacUser,
): Promise<{ scope: FunnelView["scope"]; ownerIds: string[] | null }> {
  if (user.role === "REP") return { scope: "own", ownerIds: [user.id] };
  if (user.role === "MANAGER" && user.teamId) {
    const team = await db.membership.findMany({
      where: { teamId: user.teamId, active: true },
      select: { userId: true },
    });
    return { scope: "team", ownerIds: [...new Set([user.id, ...team.map((m) => m.userId)])] };
  }
  return { scope: "all", ownerIds: null };
}

const pick = <T extends string>(values: readonly T[], raw: string | undefined): T | null =>
  raw && (values as readonly string[]).includes(raw) ? (raw as T) : null;

/**
 * The funnel for deals opened and leads that came in between two dates, with the figures and,
 * when asked, the records behind one of them. Filters by owner (within the user's scope),
 * account sector and lead source; a deal's source is the channel of the lead it came from.
 */
export async function getFunnel(
  user: RbacUser,
  filter: FunnelFilter = {},
  now: Date = new Date(),
): Promise<FunnelView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const range = winRateRange({ from: filter.from, to: filter.to }, now);
  const { scope, ownerIds } = await funnelScope(db, user);

  const owners =
    scope === "own"
      ? []
      : (
          await db.membership.findMany({
            where: { active: true, ...(ownerIds ? { userId: { in: ownerIds } } : {}) },
            select: { user: { select: { id: true, name: true } } },
          })
        )
          .map((m) => ({ id: m.user.id, name: m.user.name }))
          .sort((a, b) => a.name.localeCompare(b.name));
  const ownerId =
    filter.ownerId && owners.some((o) => o.id === filter.ownerId) ? filter.ownerId : null;
  const sector = pick([...DEFAULT_SECTOR_KEYS], filter.sector);
  const source = pick(Object.values(LeadChannel), filter.source);

  const owned = ownerId ? { ownerId } : ownerIds ? { ownerId: { in: ownerIds } } : {};
  const created = { createdAt: { gte: range.from, lte: range.to } };
  const fromSource = source
    ? (
        await db.lead.findMany({
          where: { channel: source, convertedOpportunityId: { not: null } },
          select: { convertedOpportunityId: true },
        })
      ).map((l) => l.convertedOpportunityId!)
    : null;

  const dealWhere: Prisma.OpportunityWhereInput = {
    ...created,
    ...owned,
    ...(sector ? { account: { sector } } : {}),
    ...(fromSource ? { id: { in: fromSource } } : {}),
  };
  const leadWhere: Prisma.LeadWhereInput = {
    ...created,
    ...owned,
    ...(sector ? { sector } : {}),
    ...(source ? { channel: source } : {}),
  };
  const [dealRows, leadRows, config] = await Promise.all([
    db.opportunity.findMany({
      where: dealWhere,
      select: {
        id: true,
        name: true,
        amount: true,
        stage: true,
        createdAt: true,
        lostReason: true,
        account: { select: { name: true } },
        owner: { select: { name: true } },
        stageChanges: {
          select: { fromStage: true, toStage: true, at: true },
          orderBy: { at: "asc" },
        },
      },
    }),
    db.lead.findMany({
      where: leadWhere,
      select: {
        id: true,
        company: true,
        status: true,
        createdAt: true,
        firstTouchAt: true,
        convertedOpportunityId: true,
      },
    }),
    getStageConfig(db),
  ]);

  const deals: FunnelDeal[] = dealRows.map(({ account, owner, stageChanges, ...d }) => ({
    ...d,
    account: account.name,
    owner: owner.name,
    history: stageChanges,
  }));
  const leads: FunnelLead[] = leadRows;
  const openStages = openStagesOf(config).map((s) => s.stage);
  const labels = stageLabels(config);
  return {
    ...buildFunnel(deals, leads, openStages, now),
    fromIso: range.fromIso,
    toIso: range.toIso,
    ownerId,
    sector,
    source,
    owners,
    scope,
    drill: filter.drill
      ? drillDown(filter.drill, deals, leads, openStages, now, (s) => labels[s])
      : null,
  };
}
