// leadgen conversations (E13-47) - reads. Everything goes through tenantDb for the signed-in
// user's organisation (ADR-005), and only leads the user may see (leadReadFilter).

import "server-only";

import type { Prisma } from "@prisma/client";

import { accountReadFilter, assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { findSuppression } from "@/modules/privacy/store";

import { mayReply, replyAddress, replyChannel, replyWindow } from "./service";
import {
  THREAD_CHANNEL_LABEL,
  THREAD_MESSAGE_LIMIT,
  type ConversationView,
  type ThreadMessage,
} from "./types";

const LEAD_SELECT = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  ownerId: true,
  channel: true,
  identities: { select: { kind: true, value: true } },
} satisfies Prisma.LeadSelect;

/** The organisation's own name, for the approved template's wording. */
export async function organisationName(organisationId: string): Promise<string> {
  const org = await tenantDb(organisationId).organisation.findFirst({
    where: { id: organisationId },
    select: { name: true },
  });
  return org?.name ?? "";
}

/** One lead the user may see, with what a reply needs; null when it is not theirs to see. */
export async function findVisibleLead(user: RbacUser, leadId: string) {
  return tenantDb(user.organisationId).lead.findFirst({
    where: { AND: [{ id: leadId }, await leadReadFilter(user)] },
    select: LEAD_SELECT,
  });
}

/**
 * A lead's whole thread from every channel in time order, and whether and how the user can reply:
 * the channel the person last used, its reply window, do-not-contact and who may reply.
 */
export async function getLeadConversation(
  user: RbacUser,
  leadId: string,
  now: Date = new Date(),
): Promise<ConversationView | null> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const lead = await findVisibleLead(user, leadId);
  if (!lead) return null;

  const rows = await db.leadMessage.findMany({
    where: { leadId: lead.id },
    orderBy: [{ sentAt: "desc" }, { id: "desc" }],
    take: THREAD_MESSAGE_LIMIT,
    select: {
      id: true,
      channel: true,
      direction: true,
      body: true,
      status: true,
      sentAt: true,
      sentById: true,
    },
  });
  rows.reverse();
  const senderIds = [...new Set(rows.map((r) => r.sentById).filter((id): id is string => !!id))];
  const names = new Map(
    senderIds.length
      ? (
          await db.user.findMany({
            where: { id: { in: senderIds } },
            select: { id: true, name: true },
          })
        ).map((u) => [u.id, u.name])
      : [],
  );
  const messages: ThreadMessage[] = rows.map((r) => ({
    id: r.id,
    channel: r.channel,
    direction: r.direction,
    body: r.body,
    status: r.direction === "OUT" ? r.status : null,
    sentAt: r.sentAt,
    sentBy: r.sentById ? (names.get(r.sentById) ?? "A teammate") : null,
    automatic: r.direction === "OUT" && !r.sentById,
  }));

  const channel = replyChannel(messages, lead.channel);
  const allowed = mayReply(user, lead);
  let blocked: string | null = null;
  if (!channel)
    blocked =
      "This lead did not come in on a message channel, so there is no one to reply to here.";
  else if (!replyAddress(channel, lead))
    blocked = `There is no ${THREAD_CHANNEL_LABEL[channel]} address for ${lead.contactName || "this person"}.`;
  else if (
    await findSuppression(db, { email: lead.email, phone: lead.phone, identities: lead.identities })
  )
    blocked = `${lead.contactName || "This person"} is on the do-not-contact list, so they cannot be messaged.`;
  else if (!allowed) blocked = "Only the lead's owner, a manager or an admin can reply.";

  const window =
    channel && !blocked
      ? replyWindow(channel, messages, now, {
          name: lead.contactName,
          organisation: await organisationName(user.organisationId),
        })
      : null;

  return {
    leadId: lead.id,
    company: lead.company,
    contactName: lead.contactName,
    messages,
    channel,
    blocked,
    window,
    canReply: !blocked && allowed,
  };
}

/** The leads converted into (or about) an account that have a thread, for its timeline. */
export async function listAccountConversationLeads(
  user: RbacUser,
  accountId: string,
): Promise<{ id: string; company: string; contactName: string }[]> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const account = await db.account.findFirst({
    where: { AND: [{ id: accountId }, accountReadFilter(user)] },
    select: { id: true },
  });
  if (!account) return [];
  return db.lead.findMany({
    where: {
      OR: [{ convertedAccountId: account.id }, { accountId: account.id }],
      messages: { some: {} },
    },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, company: true, contactName: true },
  });
}
