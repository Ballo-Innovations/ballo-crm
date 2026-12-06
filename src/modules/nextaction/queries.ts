// nextaction module - reads (E21-06). Gathers one record's facts for the rules, as far as the
// user may see it, and returns its next best action with what they dismissed taken out.

import "server-only";

import { EngagementType } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { organisationIndustryRow } from "@/lib/organisation";
import { accountReadFilter, can, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { getIndustryView } from "@/modules/industry/queries";
import { directionOf } from "@/modules/messages/service";
import { getStageLabels, leadReadFilter } from "@/modules/pipeline/queries";
import { isOpenStage } from "@/modules/pipeline/service";

import {
  dismissalKey,
  nextBestAction,
  RULE_KEYS,
  type NextAction,
  type NextActionFacts,
  type RuleKey,
  type SubjectType,
} from "./service";

const VISITS: EngagementType[] = [
  EngagementType.MEETING,
  EngagementType.DC_TOUR,
  EngagementType.DEMO,
  EngagementType.EVENT,
];
const MESSAGES: EngagementType[] = [
  EngagementType.EMAIL_IN,
  EngagementType.EMAIL_OUT,
  EngagementType.SMS,
  EngagementType.WHATSAPP,
];
/** Contracts that are live or about to be: the ones that renew. */
const LIVE_CONTRACTS = ["SIGNED", "ACTIVE"] as const;

export type NextActionView = NextAction & {
  type: SubjectType;
  id: string;
  /** Where a message goes, when accepting opens one. */
  to: { phone: string | null; email: string | null };
};

type EventRow = { type: EngagementType; occurredAt: Date; meta: unknown };

/** Last message out and in, last visit, and whether a message or task followed that visit. */
function activityFacts(events: EventRow[], tasksCreated: Date[]) {
  let lastOutAt: Date | null = null;
  let lastInAt: Date | null = null;
  let lastVisitAt: Date | null = null;
  for (const e of events) {
    if (VISITS.includes(e.type)) {
      if (!lastVisitAt || e.occurredAt > lastVisitAt) lastVisitAt = e.occurredAt;
    } else if (MESSAGES.includes(e.type)) {
      if (directionOf(e.type, e.meta) === "in") {
        if (!lastInAt || e.occurredAt > lastInAt) lastInAt = e.occurredAt;
      } else if (!lastOutAt || e.occurredAt > lastOutAt) lastOutAt = e.occurredAt;
    }
  }
  const visit = lastVisitAt;
  const followedUpSinceVisit =
    !!visit &&
    ((!!lastOutAt && lastOutAt > visit) ||
      tasksCreated.some((t) => t > visit) ||
      events.some((e) => !VISITS.includes(e.type) && e.occurredAt > visit));
  return { lastOutAt, lastInAt, lastVisitAt, followedUpSinceVisit };
}

const firstWord = (s: string) => s.trim().split(/\s+/)[0] || s;

async function leadFacts(user: SessionUser, id: string) {
  const db = tenantDb(user.organisationId);
  const lead = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id }] },
    select: {
      company: true,
      contactName: true,
      status: true,
      createdAt: true,
      phone: true,
      email: true,
      messages: { select: { direction: true, sentAt: true } },
      tasks: { select: { createdAt: true, doneAt: true } },
    },
  });
  if (!lead) return null;
  const outs = lead.messages.filter((m) => m.direction === "OUT").map((m) => m.sentAt);
  const ins = lead.messages.filter((m) => m.direction === "IN").map((m) => m.sentAt);
  const latest = (d: Date[]) =>
    d.length ? new Date(Math.max(...d.map((x) => x.getTime()))) : null;
  const facts: NextActionFacts = {
    subject: "lead",
    firstName: firstWord(lead.contactName),
    name: lead.contactName,
    lastOutAt: latest(outs),
    lastInAt: latest(ins),
    lastVisitAt: null,
    followedUpSinceVisit: false,
    renewalAt: null,
    newLead: lead.status === "NEW" ? { createdAt: lead.createdAt } : undefined,
    hasOpenTask: lead.tasks.some((t) => !t.doneAt),
  };
  return { facts, to: { phone: lead.phone, email: lead.email } };
}

async function renewalFor(user: SessionUser, accountId: string, now: Date) {
  const contract = await tenantDb(user.organisationId).contract.findFirst({
    where: { accountId, status: { in: [...LIVE_CONTRACTS] }, endDate: { gt: now }, renewal: null },
    orderBy: { endDate: "asc" },
    select: { endDate: true },
  });
  return contract?.endDate ?? null;
}

async function accountFacts(user: SessionUser, id: string, now: Date) {
  const db = tenantDb(user.organisationId);
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id }] },
    select: {
      name: true,
      contacts: {
        orderBy: { id: "asc" },
        take: 1,
        select: { firstName: true, phone: true, email: true },
      },
      events: {
        where: { type: { in: [...VISITS, ...MESSAGES] } },
        orderBy: { occurredAt: "desc" },
        take: 50,
        select: { type: true, occurredAt: true, meta: true },
      },
      tasks: { select: { createdAt: true, doneAt: true } },
    },
  });
  if (!account) return null;
  const contact = account.contacts[0];
  const facts: NextActionFacts = {
    subject: "account",
    firstName: contact?.firstName || firstWord(account.name),
    name: account.name,
    ...activityFacts(
      account.events,
      account.tasks.map((t) => t.createdAt),
    ),
    renewalAt: await renewalFor(user, id, now),
    hasOpenTask: account.tasks.some((t) => !t.doneAt),
  };
  return { facts, to: { phone: contact?.phone ?? null, email: contact?.email ?? null } };
}

async function opportunityFacts(user: SessionUser, id: string) {
  const db = tenantDb(user.organisationId);
  const deal = await db.opportunity.findFirst({
    where: { AND: [opportunityReadFilter(user), { id }] },
    select: {
      name: true,
      stage: true,
      createdAt: true,
      account: {
        select: {
          name: true,
          contacts: {
            orderBy: { id: "asc" },
            take: 1,
            select: { firstName: true, phone: true, email: true },
          },
        },
      },
      events: {
        where: { type: { in: [...VISITS, ...MESSAGES] } },
        orderBy: { occurredAt: "desc" },
        take: 50,
        select: { type: true, occurredAt: true, meta: true },
      },
      stageChanges: { orderBy: { at: "desc" }, take: 1, select: { toStage: true, at: true } },
      tasks: { select: { createdAt: true, doneAt: true } },
    },
  });
  if (!deal) return null;
  const labels = await getStageLabels(user);
  const change = deal.stageChanges[0];
  const enteredAt = change && change.toStage === deal.stage ? change.at : deal.createdAt;
  const contact = deal.account.contacts[0];
  const facts: NextActionFacts = {
    subject: "opportunity",
    firstName: contact?.firstName || firstWord(deal.account.name),
    name: deal.account.name,
    ...activityFacts(
      deal.events,
      deal.tasks.map((t) => t.createdAt),
    ),
    stage: { label: labels[deal.stage] ?? deal.stage, enteredAt, open: isOpenStage(deal.stage) },
    renewalAt: null,
    hasOpenTask: deal.tasks.some((t) => !t.doneAt),
  };
  return { facts, to: { phone: contact?.phone ?? null, email: contact?.email ?? null } };
}

/**
 * The record's next best action for this user, or null when nothing applies, the record is not
 * theirs to see, or their role cannot act on records.
 */
export async function getNextAction(
  user: SessionUser,
  type: SubjectType,
  id: string,
  now: Date = new Date(),
): Promise<NextActionView | null> {
  if (!can(user, "engagement.log")) return null;
  const found =
    type === "lead"
      ? await leadFacts(user, id)
      : type === "account"
        ? await accountFacts(user, id, now)
        : await opportunityFacts(user, id);
  if (!found) return null;
  const db = tenantDb(user.organisationId);
  const rows = await db.dismissal.findMany({
    where: {
      userId: user.id,
      kind: "NEXT_ACTION",
      itemKey: { in: RULE_KEYS.map((r) => dismissalKey(type, id, r)) },
      OR: [{ until: null }, { until: { gt: now } }],
    },
    select: { itemKey: true },
  });
  const dismissed = new Set(rows.map((r) => r.itemKey.split(":")[2] as RuleKey));
  const [view, org] = await Promise.all([
    getIndustryView(user.organisationId),
    organisationIndustryRow(user.organisationId),
  ]);
  const words = {
    deal: view.vocabulary.nouns.deal.one.toLowerCase(),
    business: org.name || "us",
  };
  const action = nextBestAction(found.facts, now, words, dismissed);
  return action ? { ...action, type, id, to: found.to } : null;
}
