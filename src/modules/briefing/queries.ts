// briefing module - reads (E21-05). Today's list, regulars who stopped coming and what changed
// since yesterday, for one user in one organisation, with what they snoozed taken out.

import "server-only";

import { cache } from "react";

import type { SessionUser } from "@/lib/auth";
import { accountReadFilter, can, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { todayContacts } from "@/modules/campaigns/queries";
import { TODAY_TAG } from "@/modules/campaigns/service";
import { lapsedPeople } from "@/modules/events/queries";
import { getIndustryView } from "@/modules/industry/queries";
import { leadReadFilter } from "@/modules/pipeline/queries";

import {
  activeItems,
  onePerPerson,
  sinceYesterday,
  type BriefingItem,
  type ChangeCounts,
} from "./service";

const DAY = 24 * 60 * 60 * 1000;
/** At most this many people on the briefing. */
const MAX_ITEMS = 10;

export type Briefing = { items: BriefingItem[]; changes: string[] };

/** Contacts' phones and accounts, and leads' phones, for the one-tap call and task. */
async function enrich(user: SessionUser, items: Omit<BriefingItem, "phone" | "taskSubject">[]) {
  const db = tenantDb(user.organisationId);
  const contactIds = items.filter((i) => i.kind === "contact").map((i) => i.id);
  const leadIds = items.filter((i) => i.kind === "lead").map((i) => i.id);
  const [contacts, leads] = await Promise.all([
    contactIds.length
      ? db.contact.findMany({
          where: { id: { in: contactIds } },
          select: { id: true, phone: true, accountId: true },
        })
      : [],
    leadIds.length
      ? db.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, phone: true } })
      : [],
  ]);
  const contact = new Map(contacts.map((c) => [c.id, c]));
  const lead = new Map(leads.map((l) => [l.id, l]));
  return items.flatMap((i): BriefingItem[] => {
    if (i.kind === "lead") {
      return [
        { ...i, phone: lead.get(i.id)?.phone ?? null, taskSubject: { type: "lead", id: i.id } },
      ];
    }
    const c = contact.get(i.id);
    return c ? [{ ...i, phone: c.phone, taskSubject: { type: "account", id: c.accountId } }] : [];
  });
}

/** Counts for "since yesterday", each as far as the user may see. */
async function changeCounts(user: SessionUser, now: Date): Promise<ChangeCounts> {
  const db = tenantDb(user.organisationId);
  const since = new Date(now.getTime() - DAY);
  const leadScope = await leadReadFilter(user);
  const [newLeads, won, checkIns, messagesIn] = await Promise.all([
    db.lead.count({ where: { AND: [leadScope, { createdAt: { gte: since } }] } }),
    db.opportunity.count({
      where: { AND: [opportunityReadFilter(user), { wonAt: { gte: since } }] },
    }),
    db.eventAttendance.count({ where: { status: "ATTENDED", checkedInAt: { gte: since } } }),
    db.leadMessage.count({
      where: { direction: "IN", sentAt: { gte: since }, lead: leadScope },
    }),
  ]);
  return { newLeads, won, checkIns, messagesIn };
}

/**
 * The user's briefing: today's list (renewals, closing deals, at-risk, new leads), then regulars
 * who stopped coming to events, without anything they snoozed; and what changed since yesterday.
 */
export const getBriefing = cache(
  async (user: SessionUser, now: Date = new Date()): Promise<Briefing> => {
    if (!can(user, "engagement.log")) return { items: [], changes: [] };
    const db = tenantDb(user.organisationId);
    const [today, lapsed, counts, view, dismissed] = await Promise.all([
      todayContacts(user, now),
      lapsedPeople(user.organisationId, now),
      changeCounts(user, now),
      getIndustryView(user.organisationId),
      db.dismissal.findMany({
        where: { userId: user.id, kind: "BRIEFING" },
        select: { itemKey: true, until: true },
      }),
    ]);
    // Regulars who stopped coming, on accounts this user may see.
    const visible = new Set(
      (
        await db.account.findMany({
          where: { AND: [accountReadFilter(user), { id: { in: lapsed.map((l) => l.accountId) } }] },
          select: { id: true },
        })
      ).map((a) => a.id),
    );
    const eventWord = view.vocabulary.nouns.event.many.toLowerCase();
    const base = [
      ...today.map((p) => ({
        key: `${p.kind}:${p.id}`,
        id: p.id,
        kind: p.kind,
        name: p.name,
        detail: p.detail,
        reason: p.reason,
        tag: TODAY_TAG[p.playKey],
        href: p.href,
      })),
      ...lapsed
        .filter((l) => visible.has(l.accountId))
        .map((l) => ({
          key: `contact:${l.contactId}`,
          id: l.contactId,
          kind: "contact" as const,
          name: l.name,
          detail: `Came to ${l.attendedBefore} earlier ${eventWord}`,
          reason: `Stopped coming to ${eventWord}`,
          tag: { label: "Missed", tone: "danger" as const },
          href: `/accounts?open=${l.accountId}`,
        })),
    ];
    const seen = new Set<string>();
    const unique = base.filter((i) => !seen.has(i.key) && seen.add(i.key));
    const items = activeItems(onePerPerson(await enrich(user, unique)), dismissed, now).slice(
      0,
      MAX_ITEMS,
    );
    const changes = sinceYesterday(counts, {
      lead: view.vocabulary.nouns.lead,
      deal: view.vocabulary.nouns.deal,
    });
    return { items, changes };
  },
);
