import "server-only";

import { LeadChannel, type Prisma } from "@prisma/client";

import { assertCan, reportingLine, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { winRateRange } from "@/modules/competitors/service";
import { getPipelines, getStageConfig } from "@/modules/pipeline/queries";
import {
  openStages as openStagesOf,
  pickPipeline,
  stageLabels,
  stagesOfPipeline,
} from "@/modules/pipeline/service";
import { listSectorOptions } from "@/modules/sectors/queries";

import { buildFunnel, drillDown } from "./service";
import type { FunnelDeal, FunnelFilter, FunnelLead, FunnelView } from "./types";

/**
 * Whose records the funnel counts (E17-02): a rep their own, a manager who manages teams their
 * reporting line (E18-02), anyone else everyone's. `ownerIds` null means no limit.
 */
function funnelScope(user: RbacUser): { scope: FunnelView["scope"]; ownerIds: string[] | null } {
  const base = ((): { scope: FunnelView["scope"]; ownerIds: string[] | null } => {
    if (user.role === "REP") return { scope: "own", ownerIds: [user.id] };
    // A manager who manages teams counts their reporting line (E18-02).
    const line = reportingLine(user);
    if (line) return { scope: "team", ownerIds: [...line] };
    return { scope: "all", ownerIds: null };
  })();
  // A team filter on the page narrows it further (E18-02).
  const team = user.teamFilter;
  if (!team) return base;
  return {
    scope: base.scope === "own" ? "own" : "team",
    ownerIds: base.ownerIds ? base.ownerIds.filter((id) => team.includes(id)) : [...team],
  };
}

const pick = <T extends string>(values: readonly T[], raw: string | undefined): T | null =>
  raw && (values as readonly string[]).includes(raw) ? (raw as T) : null;

/**
 * The funnel for deals opened and leads that came in between two dates, with the figures and,
 * when asked, the records behind one of them. Filters by owner (within the user's scope),
 * account sector and lead source; a deal's source is the channel of the lead it came from.
 * The sector is one of the organisation's own (archived ones too, as records may keep them),
 * and the view carries that list for the filter (page review). It follows one pipeline's deals
 * under that pipeline's stages, the main one unless another is picked (E22-05, page review).
 */
export async function getFunnel(
  user: RbacUser,
  filter: FunnelFilter = {},
  now: Date = new Date(),
): Promise<FunnelView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const range = winRateRange({ from: filter.from, to: filter.to }, now);
  const { scope, ownerIds } = funnelScope(user);
  const [pipelines, sectors] = await Promise.all([getPipelines(db), listSectorOptions(db)]);
  const pipeline = pickPipeline(pipelines, filter.pipeline);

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
  const sector = pick(
    sectors.map((s) => s.key),
    filter.sector,
  );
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
    pipelineKey: pipeline.key,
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
    getStageConfig(db, pipelines).then((all) => stagesOfPipeline(all, pipeline.key, pipeline)),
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
    sectors,
    source,
    owners,
    scope,
    drill: filter.drill
      ? drillDown(filter.drill, deals, leads, openStages, now, (s) => labels[s])
      : null,
    pipeline: pipeline.key,
    pipelines: pipelines.map((p) => ({ key: p.key, name: p.name })),
    stageNames: labels,
  };
}
