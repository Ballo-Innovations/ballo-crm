// leadgen source `meta-lead-ads` (E13-12): Facebook and Instagram instant forms. The Meta app's
// one callback routes `page` / `leadgen` changes here (E13-05); each names a leadgen id, whose
// answers are fetched through the Graph API (graph.ts) and mapped (mapping.ts). A fetch that
// fails for the moment is logged and its id kept on the source's config (`pending`); the
// scheduled follow-up run (`followUpMinutes`) tries it again. A lead already made from an id is
// never fetched again, and ingestLead treats the same leadgen id as a duplicate.

import "server-only";

import { LeadChannel, type Prisma } from "@prisma/client";

import { toJson } from "@/modules/integrations/log";
import type { IntakeItem } from "@/modules/pipeline/intake/types";

import type { SourceContext, SourceModule } from "../types";
import { graphFor, type LeadAdsGraph } from "./graph";
import {
  leadgenRefs,
  mapLeadAd,
  pendingAfterFailure,
  pendingOf,
  withPending,
  type LeadgenRef,
  type PendingLead,
} from "./mapping";

export const SOURCE_KEY = "meta-lead-ads";
/** The IntegrationLog adapter of this source's Graph fetches. */
export const META_LEAD_ADS_LOG_ADAPTER = "META_LEAD_ADS";

type Ctx = Pick<SourceContext, "db" | "mode" | "fixtures" | "now">;

/** Fetches each id once: the items made, the ids settled, and the fetches to try again. */
async function fetchRefs(
  ctx: Ctx,
  graph: LeadAdsGraph,
  refs: readonly (LeadgenRef | PendingLead)[],
): Promise<{ items: IntakeItem[]; settled: Set<string>; retry: PendingLead[] }> {
  const items: IntakeItem[] = [];
  const settled = new Set<string>();
  const retry: PendingLead[] = [];
  for (const ref of refs) {
    const made = await ctx.db.lead.findFirst({
      where: { channel: LeadChannel.ADS, channelRef: ref.leadgenId },
      select: { id: true },
    });
    if (made) {
      settled.add(ref.leadgenId);
      continue;
    }
    const got = await graph.fetchLead(ref.leadgenId);
    if (got.ok) {
      items.push(mapLeadAd(got.lead, ref));
      settled.add(ref.leadgenId);
      continue;
    }
    const again = got.retry ? pendingAfterFailure(ref, got.error, ctx.now) : null;
    if (again) retry.push(again);
    else settled.add(ref.leadgenId);
    await ctx.db.integrationLog.create({
      data: {
        adapter: META_LEAD_ADS_LOG_ADAPTER,
        direction: "OUT",
        status: "FAILED",
        payload: toJson({
          op: "graph.lead",
          leadgenId: ref.leadgenId,
          error: got.error,
          outcome: again ? "pending" : "dropped",
          attempts: again?.attempts ?? null,
        }),
      },
      select: { id: true },
    });
  }
  return { items, settled, retry };
}

/** Writes the pending list back, read fresh so a call that ran meanwhile is kept. */
async function savePending(
  ctx: Ctx,
  settled: ReadonlySet<string>,
  retry: readonly PendingLead[],
): Promise<void> {
  const row = await ctx.db.leadSource.findFirst({
    where: { key: SOURCE_KEY },
    select: { id: true, config: true },
  });
  if (!row) return;
  const before = pendingOf(row.config);
  const retried = new Set(retry.map((p) => p.leadgenId));
  const next = [
    ...before.filter((p) => !settled.has(p.leadgenId) && !retried.has(p.leadgenId)),
    ...retry,
  ];
  const same =
    next.length === before.length &&
    next.every((p, i) => JSON.stringify(p) === JSON.stringify(before[i]));
  if (same) return;
  await ctx.db.leadSource.update({
    where: { id: row.id },
    data: { config: withPending(row.config, next) as Prisma.InputJsonValue },
  });
}

const leadAds: Required<Pick<SourceModule, "parse" | "run">> = {
  /**
   * One callback: fetch every leadgen id it names, and the pending ids with them (each call
   * moves the source's last run, so with steady traffic this is where they get their retry).
   */
  async parse(payload, ctx) {
    const refs = leadgenRefs(payload);
    if (!refs.length) return [];
    const named = new Set(refs.map((r) => r.leadgenId));
    const waiting = pendingOf(ctx.config).filter((p) => !named.has(p.leadgenId));
    const out = await fetchRefs(ctx, graphFor(ctx.mode, ctx.fixtures), [...refs, ...waiting]);
    await savePending(ctx, out.settled, out.retry);
    return out.items;
  },
  /** The scheduled follow-up: try the pending ids again. */
  async run(ctx) {
    const pending = pendingOf(ctx.config);
    if (!pending.length) return [];
    const out = await fetchRefs(ctx, graphFor(ctx.mode, ctx.fixtures), pending);
    await savePending(ctx, out.settled, out.retry);
    return out.items;
  },
};

export const { parse, run } = leadAds;
