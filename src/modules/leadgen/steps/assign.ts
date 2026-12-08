// leadgen step 4 of 4: assign (spec section 1, step 8). The owner ingestLead found (the account's
// owner, else the sending rep) stands. A lead still without one is given to a team by territory
// (E18-02): the territory its region and sector fall in, and in that territory's team the active
// rep or manager with the fewest open leads. No territory fits: it stays in the pool, as before.
// The rest of E13-18 (more rules, the first-response timer) fills in later.

import { matchTerritory, pickLeastLoaded } from "@/modules/teams/service";

import type { StepLead, StepContext, LeadStep } from "./types";

/** Keys an enricher may have filled with where the company is. */
const REGION_KEYS = ["region", "province", "city", "location"] as const;

export function leadRegion(lead: Pick<StepLead, "enrichment">): string | null {
  for (const key of REGION_KEYS) {
    const v = lead.enrichment[key]?.value;
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

export const assignStep: LeadStep<"assign"> = {
  name: "assign",
  timeoutMs: 5_000,
  async run(lead: StepLead, ctx: StepContext) {
    if (lead.ownerId || lead.status === "REJECTED") return {};
    const region = leadRegion(lead);
    if (!region && !lead.sector) return {};
    const territories = await ctx.db.territory.findMany({
      select: { id: true, name: true, regions: true, sectors: true, teamId: true },
    });
    const territory = matchTerritory(territories, { region, sector: lead.sector });
    if (!territory?.teamId) return {};
    const members = await ctx.db.membership.findMany({
      where: { teamId: territory.teamId, active: true, role: { in: ["REP", "MANAGER"] } },
      select: { userId: true },
    });
    let candidates = members.map((m) => m.userId);
    if (!candidates.length) {
      const team = await ctx.db.team.findFirst({
        where: { id: territory.teamId },
        select: { managerId: true },
      });
      candidates = team?.managerId ? [team.managerId] : [];
    }
    if (!candidates.length) return {};
    const load = await ctx.db.lead.groupBy({
      by: ["ownerId"],
      where: { ownerId: { in: candidates }, status: { in: ["NEW", "CONTACTED", "QUALIFIED"] } },
      _count: { _all: true },
    });
    const owner = pickLeastLoaded(
      candidates,
      new Map(load.map((l) => [l.ownerId as string, l._count._all])),
    );
    return owner ? { ownerId: owner } : {};
  },
};
