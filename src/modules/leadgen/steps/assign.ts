// leadgen step 4 of 4: assign (spec section 1, step 8; E13-18). An owner from the rules table
// (first match wins: account owner, sending rep, region and sector rules, round robin) among the
// organisation's own active members, and the first-response deadline in business hours of the
// organisation's time zone. No match leaves the lead unassigned, as E9-09 did.

import { addBusinessHours, assignOwner } from "../routing";
import type { LeadStep, StepLead } from "./types";

/** The region or town an enricher found for the lead, if any. */
export function leadRegion(lead: Pick<StepLead, "enrichment">): string | null {
  for (const key of ["region", "town"]) {
    const value = lead.enrichment[key]?.value;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export const assignStep: LeadStep<"assign"> = {
  name: "assign",
  timeoutMs: 5_000,
  async run(lead, ctx) {
    // Server-side reads, loaded on first run so the step's contract is testable without them.
    const { getOrganisationLocale } = await import("@/lib/organisation");
    const { accountOwnerOf, DEFAULT_ROUTING_SETTINGS, loadRoutingContext, sendingRep } =
      await import("../routing-store");
    const settings = DEFAULT_ROUTING_SETTINGS;
    const [routing, accountOwnerId, senderId] = await Promise.all([
      loadRoutingContext(ctx.db, settings),
      accountOwnerOf(ctx.db, lead.accountId),
      sendingRep(ctx.db, ctx.actorId),
    ]);
    const { ownerId: ruled } = assignOwner(
      { accountOwnerId, senderId, sector: lead.sector, region: leadRegion(lead) },
      routing,
    );
    // No rule matched: keep the owner intake already gave the lead (the rep who took the call,
    // E13-23) when they are an active member, rather than clearing it.
    const kept = lead.ownerId && routing.activeMemberIds.has(lead.ownerId) ? lead.ownerId : null;
    const ownerId = ruled ?? kept;
    // Only a lead waiting for its first response gets the clock (not Suggested or Rejected).
    if (lead.status !== "NEW") return { ownerId, slaDueAt: null };
    const { timeZone } = await getOrganisationLocale(ctx.organisationId);
    return { ownerId, slaDueAt: addBusinessHours(ctx.now, settings.responseHours, timeZone) };
  },
};
