// campaigns module - what happens after a campaign message reaches someone: their reply, their
// opt-out (STOP) and a lead their reply creates are credited to the campaign send that reached
// them last, so the campaign's results can show them. Called from where those events are
// recorded today (the BalloAds webhook, the inbound email webhook, the do-not-contact list).
// Best effort and idempotent: nothing here ever fails the reply, the opt-out or the lead.

import "server-only";

import { CampaignSendStatus, type Prisma } from "@prisma/client";

import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { normalizePhone } from "@/modules/accounts/phone";

/** How long after a campaign message a reply, an opt-out or a new lead still counts for it. */
export const ATTRIBUTION_DAYS = 14;

const WENT = [CampaignSendStatus.SENT, CampaignSendStatus.DELIVERED];

/** The forms an address may be stored in on a send: an email in any case, a phone with or without +. */
export function sendAddressMatch(who: {
  email?: string | null;
  phone?: string | null;
}): Prisma.CampaignSendWhereInput | null {
  const or: Prisma.CampaignSendWhereInput[] = [];
  const email = who.email?.trim();
  if (email) or.push({ address: { equals: email, mode: "insensitive" } });
  const raw = who.phone?.trim();
  if (raw) {
    const e164 = normalizePhone(raw);
    const forms = new Set([raw, ...(e164 ? [e164, e164.slice(1)] : [])]);
    or.push({ address: { in: [...forms] } });
  }
  return or.length ? { OR: or } : null;
}

/** The send that last reached this person, within the window before `at`. */
async function lastReached(db: TenantClient, who: Prisma.CampaignSendWhereInput, at: Date) {
  return db.campaignSend.findFirst({
    where: {
      AND: [
        who,
        {
          status: { in: WENT },
          sentAt: { gte: new Date(+at - ATTRIBUTION_DAYS * 86_400_000), lte: at },
        },
      ],
    },
    orderBy: { sentAt: "desc" },
    select: { id: true, repliedAt: true, optedOutAt: true, createdLeadId: true },
  });
}

/**
 * Someone opted out (a STOP reply): the campaign message that reached them last counts the
 * opt-out. Only the latest one, once. Returns the send credited, or null.
 */
export async function creditOptOut(
  db: TenantClient,
  who: { email?: string | null; phone?: string | null },
  at: Date = new Date(),
): Promise<string | null> {
  try {
    const match = sendAddressMatch(who);
    if (!match) return null;
    const last = await lastReached(db, match, at);
    if (!last || last.optedOutAt) return null;
    await db.campaignSend.update({ where: { id: last.id }, data: { optedOutAt: at } });
    return last.id;
  } catch {
    // The opt-out itself is recorded; the campaign's count never fails it.
    return null;
  }
}

/**
 * A contact or lead replied: the campaign message that reached them last counts the reply,
 * unless it already has one or they opted out on it (a STOP is not a reply). An older campaign
 * is never credited for a reply to a newer one.
 */
export async function creditReply(
  organisationId: string,
  who: { contactId?: string; leadId?: string },
  at: Date,
): Promise<string | null> {
  try {
    if (!who.contactId && !who.leadId) return null;
    const db = tenantDb(organisationId);
    const last = await lastReached(
      db,
      who.contactId ? { contactId: who.contactId } : { leadId: who.leadId },
      at,
    );
    if (!last || last.repliedAt || last.optedOutAt) return null;
    await db.campaignSend.update({ where: { id: last.id }, data: { repliedAt: at } });
    return last.id;
  } catch {
    return null;
  }
}

/**
 * A reply from someone who is not a contact created a lead: the campaign message that reached
 * that address last (a lead that has since closed, or a number on file elsewhere) counts it as a
 * new lead from the campaign, and the reply as its reply.
 */
export async function creditNewLead(
  organisationId: string,
  who: { email?: string | null; phone?: string | null },
  leadId: string,
  at: Date,
): Promise<string | null> {
  try {
    const match = sendAddressMatch(who);
    if (!match) return null;
    const db = tenantDb(organisationId);
    const last = await lastReached(db, match, at);
    if (!last || last.createdLeadId) return null;
    await db.campaignSend.update({
      where: { id: last.id },
      data: {
        createdLeadId: leadId,
        ...(last.repliedAt || last.optedOutAt ? {} : { repliedAt: at }),
      },
    });
    return last.id;
  } catch {
    return null;
  }
}
