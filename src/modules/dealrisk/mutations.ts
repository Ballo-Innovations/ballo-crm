// dealrisk module - writes (E16-06). The job that raises risk flags on open deals from their
// confirmed conversation summaries and timeline, and dismissing a flag with a reason. Flags are
// Insight rows with a `risk:` dedupe key. They never touch a deal's score. Everything goes
// through tenantDb for one organisation (ADR-005).

import "server-only";

import { CommitteeRole, InsightSeverity } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { readLines, readPeople, readSegments, readSteps } from "@/modules/conversations/service";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import {
  planRiskSync,
  riskFlagsFor,
  riskType,
  type RiskConversation,
  type RiskDeal,
  type RiskFlag,
} from "./service";
import { dismissSchema } from "./types";

/** How flags are told from the rest of the insights. */
export const RISK_KEY_PREFIX = "risk:";

export type RiskRefresh = { deals: number; raised: number; cleared: number };

/**
 * Raises and clears risk flags. For every open deal with a confirmed conversation summary (or
 * for one deal), the rules in `RISK_RULES` run over its summaries, tasks and timeline; a flag
 * that is new is stored once, an open flag that is no longer true is removed, and a dismissed
 * flag is left as it is. Run by the nightly job and when a summary is confirmed.
 */
export async function refreshRiskFlags(
  db: TenantClient,
  now: Date = new Date(),
  opts: { opportunityId?: string } = {},
): Promise<RiskRefresh> {
  const only = opts.opportunityId;
  const events = await db.engagementEvent.findMany({
    where: {
      opportunityId: only ?? { not: null },
      opportunity: { stage: OPEN_STAGE_FILTER },
      conversationSummary: { confirmedAt: { not: null } },
      transcript: { isNot: null },
    },
    orderBy: { occurredAt: "desc" },
    take: 3000,
    select: {
      id: true,
      occurredAt: true,
      opportunityId: true,
      contact: { select: { firstName: true, lastName: true } },
      transcript: { select: { segments: true } },
      conversationSummary: { select: { nextSteps: true, objections: true, peopleNamed: true } },
    },
  });
  const byDeal = new Map<string, RiskConversation[]>();
  for (const e of events) {
    if (!e.opportunityId || !e.conversationSummary) continue;
    const list = byDeal.get(e.opportunityId) ?? [];
    list.push({
      eventId: e.id,
      occurredAt: e.occurredAt,
      contactName: e.contact ? `${e.contact.firstName} ${e.contact.lastName}`.trim() : null,
      segments: readSegments(e.transcript?.segments),
      nextSteps: readSteps(e.conversationSummary.nextSteps),
      objections: readLines(e.conversationSummary.objections),
      people: readPeople(e.conversationSummary.peopleNamed),
    });
    byDeal.set(e.opportunityId, list);
  }
  const dealIds = [...byDeal.keys()];
  const [deals, tasks, activity, competitors, stored] = await Promise.all([
    db.opportunity.findMany({
      where: { id: { in: dealIds } },
      select: {
        id: true,
        name: true,
        closeDate: true,
        accountId: true,
        committee: {
          where: { role: CommitteeRole.ECONOMIC_BUYER },
          select: { contact: { select: { firstName: true, lastName: true } } },
        },
      },
    }),
    db.task.findMany({
      where: { opportunityId: { in: dealIds } },
      select: { opportunityId: true, createdAt: true },
    }),
    db.engagementEvent.findMany({
      where: { opportunityId: { in: dealIds } },
      select: { opportunityId: true, occurredAt: true },
    }),
    db.competitor.findMany({ select: { name: true } }),
    db.insight.findMany({
      where: {
        dedupeKey: { startsWith: RISK_KEY_PREFIX },
        ...(only ? { opportunityId: only } : {}),
      },
      select: { id: true, dedupeKey: true, dismissed: true },
    }),
  ]);
  const timesOf = <T extends { opportunityId: string | null }>(
    rows: readonly T[],
    pick: (row: T) => Date,
  ) => {
    const out = new Map<string, Date[]>();
    for (const r of rows) {
      if (!r.opportunityId) continue;
      out.set(r.opportunityId, [...(out.get(r.opportunityId) ?? []), pick(r)]);
    }
    return out;
  };
  const taskTimes = timesOf(tasks, (t) => t.createdAt);
  const activityTimes = timesOf(activity, (a) => a.occurredAt);
  const names = competitors.map((c) => c.name);
  const accountOf = new Map(deals.map((d) => [d.id, d.accountId]));

  const wanted: RiskFlag[] = [];
  for (const d of deals) {
    const deal: RiskDeal = {
      id: d.id,
      name: d.name,
      closeDate: d.closeDate,
      conversations: byDeal.get(d.id) ?? [],
      taskTimes: taskTimes.get(d.id) ?? [],
      activityTimes: activityTimes.get(d.id) ?? [],
      decisionMakers: d.committee.map((m) => `${m.contact.firstName} ${m.contact.lastName}`.trim()),
      competitors: names,
    };
    wanted.push(...riskFlagsFor(deal, now));
  }

  const plan = planRiskSync(wanted, stored);
  if (plan.remove.length) await db.insight.deleteMany({ where: { id: { in: plan.remove } } });
  if (plan.create.length) {
    await db.insight.createMany({
      data: plan.create.map((f) => ({
        type: riskType(f.rule),
        severity: InsightSeverity.WARNING,
        title: f.title.slice(0, 200),
        body: f.body,
        linkHref: `/pipeline?open=${f.dealId}`,
        accountId: accountOf.get(f.dealId) ?? null,
        opportunityId: f.dealId,
        sourceQuote: f.quote,
        dedupeKey: f.dedupeKey,
        createdAt: now,
      })),
      skipDuplicates: true,
    });
  }
  return { deals: deals.length, raised: plan.create.length, cleared: plan.remove.length };
}

/**
 * Dismisses a risk flag with the reason it does not apply. The deal's owner, a manager or an
 * admin. The flag stays on the deal with its reason, and the same cause does not raise it again.
 */
export async function dismissRiskFlag(user: SessionUser, raw: unknown, now: Date = new Date()) {
  assertCan(user, "records.edit");
  const input = parseInput(dismissSchema, raw);
  const db = tenantDb(user.organisationId);
  const flag = await db.insight.findFirst({
    where: {
      id: input.id,
      dedupeKey: { startsWith: RISK_KEY_PREFIX },
      opportunity: opportunityReadFilter(user),
    },
    select: {
      id: true,
      dismissed: true,
      opportunityId: true,
      opportunity: { select: { ownerId: true } },
    },
  });
  if (!flag || !flag.opportunity) throw new AppError("NOT_FOUND", "That flag isn't available.");
  if (!canEditRecord(user, flag.opportunity)) {
    throw new AppError("FORBIDDEN", "Only the deal owner or a manager can dismiss its flags.");
  }
  if (flag.dismissed) throw new AppError("VALIDATION", "This flag has already been dismissed.");
  return withAudit(
    {
      actor: user,
      entity: "Insight",
      entityId: flag.id,
      action: "UPDATE",
      before: { dismissed: false },
      after: { dismissed: true, reason: input.reason, opportunityId: flag.opportunityId },
    },
    () =>
      db.insight.update({
        where: { id: flag.id },
        data: {
          dismissed: true,
          dismissedReason: input.reason,
          dismissedById: user.id,
          dismissedAt: now,
        },
        select: { id: true, dismissed: true, dismissedReason: true },
      }),
  );
}
