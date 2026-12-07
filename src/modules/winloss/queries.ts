// winloss module - reads (E21-10): the organisation's closed deals, as far as the user may see
// them, read into the rules' inputs; then the findings, and Brutus's wording of them.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { getIndustryView } from "@/modules/industry/queries";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { getStageLabels } from "@/modules/pipeline/queries";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { getSectors } from "@/modules/sectors/queries";

import { acceptWinLoss, winLoss, winLossPrompt, type ClosedDeal, type WinLoss } from "./service";

const DAY = 24 * 60 * 60 * 1000;
/** Deals closed in the last two years count. */
const WINDOW_DAYS = 730;

type Change = { fromStage: string | null; toStage: string; at: Date };

/** Days in each stage, from the deal's creation to the move into won or lost. Pure. */
export function stageDaysOf(
  createdAt: Date,
  changes: readonly Change[],
  labels: Record<string, string>,
): { days: Record<string, number>; closedAt: Date | null } {
  const sorted = [...changes].sort((a, b) => a.at.getTime() - b.at.getTime());
  const days: Record<string, number> = {};
  let stage = sorted[0]?.fromStage ?? null;
  let since = createdAt;
  for (const c of sorted) {
    if (stage && stage !== WON_STAGE && stage !== LOST_STAGE) {
      const name = labels[stage] ?? stage;
      days[name] =
        (days[name] ?? 0) + Math.max(0, Math.round((c.at.getTime() - since.getTime()) / DAY));
    }
    stage = c.toStage;
    since = c.at;
    if (stage === WON_STAGE || stage === LOST_STAGE) return { days, closedAt: c.at };
  }
  return { days, closedAt: null };
}

/** The organisation's closed deals in the last two years, read for the rules. */
export async function closedDeals(
  user: SessionUser,
  now: Date = new Date(),
): Promise<ClosedDeal[]> {
  const db = tenantDb(user.organisationId);
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY);
  const [deals, labels, sectors] = await Promise.all([
    db.opportunity.findMany({
      where: {
        AND: [
          opportunityReadFilter(user),
          { stage: { in: [WON_STAGE, LOST_STAGE] } },
          { updatedAt: { gte: since } },
        ],
      },
      select: {
        id: true,
        stage: true,
        createdAt: true,
        wonAt: true,
        updatedAt: true,
        lostReason: true,
        account: { select: { sector: true } },
        stageChanges: { select: { fromStage: true, toStage: true, at: true } },
        _count: { select: { events: true } },
      },
    }),
    getStageLabels(user),
    getSectors(user),
  ]);
  const leads = deals.length
    ? await db.lead.findMany({
        where: { convertedOpportunityId: { in: deals.map((d) => d.id) } },
        select: { convertedOpportunityId: true, channel: true },
      })
    : [];
  const sourceOf = new Map(leads.map((l) => [l.convertedOpportunityId, CHANNEL_LABEL[l.channel]]));
  const sectorName = new Map(sectors.map((s) => [s.key, s.name]));
  return deals.map((d) => {
    const { days: stageDays, closedAt } = stageDaysOf(d.createdAt, d.stageChanges, labels);
    const closed = d.wonAt ?? closedAt ?? d.updatedAt;
    return {
      won: d.stage === WON_STAGE,
      group: sectorName.get(d.account.sector) ?? d.account.sector,
      source: sourceOf.get(d.id) ?? "Added by hand",
      days: Math.max(0, Math.round((closed.getTime() - d.createdAt.getTime()) / DAY)),
      engagements: d._count.events,
      lostReason: d.stage === LOST_STAGE ? d.lostReason : null,
      stageDays,
    };
  });
}

export type WinLossView = WinLoss & { summary: string | null; source: "ai" | "template" | null };

/**
 * The Insights tab's win and loss card: the findings by rules and, when there are enough deals,
 * Brutus's few sentences on them, kept only when they stick to the findings (else the first
 * findings themselves). Never throws for a Brutus failure.
 */
export async function getWinLoss(
  user: SessionUser,
  now: Date = new Date(),
  deps: Partial<NarrativeDeps> = {},
): Promise<WinLossView> {
  const view = await getIndustryView(user.organisationId);
  const words = {
    deals: view.vocabulary.nouns.deal.many.toLowerCase(),
    group: view.vocabulary.nouns.sector.one.toLowerCase(),
  };
  const result = winLoss(await closedDeals(user, now), words);
  if (!result.enough) return { ...result, summary: null, source: null };
  const prompt = winLossPrompt(result.findings, view.vocabulary.kind || "business");
  const fallback = result.findings.slice(0, 3).join(" ");
  const out = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "WIN_LOSS",
      refId: `${user.id}:winloss`,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback,
      accept: (reply) => acceptWinLoss(reply, result.findings),
    },
    deps,
  );
  return { ...result, summary: out.text, source: out.template ? "template" : "ai" };
}
