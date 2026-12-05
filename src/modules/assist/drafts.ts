// assist module - engagement drafts for the Log engagement form (design system, "AI input modes
// on forms"). Inbound emails, SMS and WhatsApp messages from the last 14 days that mention a
// meeting, demo, event or data-centre tour, and have no engagement of that kind logged on the
// account since, each read into the form's values. Logging one opens the filled form to check;
// nothing is saved here. There is no calendar integration yet, so messages are the only source.

import "server-only";

import { EngagementType } from "@prisma/client";

import { accountReadFilter, assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { rulesFillMore } from "./service";

const INBOUND = [EngagementType.EMAIL_IN, EngagementType.SMS, EngagementType.WHATSAPP];
const WINDOW_DAYS = 14;
const MAX_DRAFTS = 8;

export type EngagementDraft = {
  /** The message it came from. */
  id: string;
  accountName: string;
  from: string | null;
  at: string;
  channel: EngagementType;
  snippet: string;
  /** The Log engagement form's values. */
  values: Record<string, string>;
};

export async function engagementDrafts(user: RbacUser, now: Date = new Date()): Promise<EngagementDraft[]> {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const messages = await db.engagementEvent.findMany({
    where: { type: { in: INBOUND }, occurredAt: { gte: since }, account: accountReadFilter(user) },
    orderBy: { occurredAt: "desc" },
    take: 60,
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      occurredAt: true,
      accountId: true,
      opportunityId: true,
      contactId: true,
      account: {
        select: {
          id: true,
          name: true,
          contacts: { select: { id: true, firstName: true, lastName: true }, take: 200 },
          opportunities: { select: { id: true, name: true }, take: 200 },
        },
      },
      contact: { select: { firstName: true, lastName: true } },
    },
  });
  if (messages.length === 0) return [];

  const logged = await db.engagementEvent.findMany({
    where: {
      accountId: { in: [...new Set(messages.map((m) => m.accountId))] },
      type: { in: [EngagementType.MEETING, EngagementType.DEMO, EngagementType.EVENT, EngagementType.DC_TOUR] },
      occurredAt: { gte: since },
    },
    select: { accountId: true, type: true, occurredAt: true },
  });

  const drafts: EngagementDraft[] = [];
  for (const m of messages) {
    const text = `${m.title}\n${m.body ?? ""}`.trim();
    const account = {
      id: m.account.id,
      name: m.account.name,
      contacts: m.account.contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim() })),
      opportunities: m.account.opportunities,
    };
    const v = rulesFillMore("engagement", text, {
      now: m.occurredAt,
      accounts: [account],
      catalogue: [],
      teams: [],
    });
    if (!v.type) continue;
    const already = logged.some(
      (l) =>
        l.accountId === m.accountId &&
        l.type === v.type &&
        // Logged on or after the message's day: the form saves a date, not a time.
        l.occurredAt.getTime() >= Date.UTC(m.occurredAt.getUTCFullYear(), m.occurredAt.getUTCMonth(), m.occurredAt.getUTCDate()),
    );
    if (already) continue;
    drafts.push({
      id: m.id,
      accountName: m.account.name,
      from: m.contact ? `${m.contact.firstName} ${m.contact.lastName}`.trim() : null,
      at: m.occurredAt.toISOString(),
      channel: m.type,
      snippet: text.replace(/\s+/g, " ").slice(0, 160),
      values: {
        ...v,
        accountId: m.accountId,
        ...(m.contactId ? { contactId: m.contactId } : {}),
        ...(m.opportunityId ? { opportunityId: m.opportunityId } : {}),
        date: v.date ?? m.occurredAt.toISOString().slice(0, 10),
      },
    });
    if (drafts.length >= MAX_DRAFTS) break;
  }
  return drafts;
}
