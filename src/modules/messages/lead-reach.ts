// messages module - reaching one lead from the Leads drawer: its channels and message history,
// and a drafted message. Sending goes through `sendBulkMessage` with the one lead, which checks the
// role, the do-not-contact list and the organisation's access, audits, and marks a New lead
// Contacted.

import "server-only";

import { MessageDirection } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { draftCampaignMessage } from "@/modules/campaigns/queries";
import { firstNameOf, personalise } from "@/modules/campaigns/service";
import { leadReadFilter, REVIEWED_ONLY } from "@/modules/pipeline/queries";

import { channelsFor, leadDraftGoal } from "./service";
import type { ChannelAvailability, MessageChannel } from "./types";

export type LeadThreadMessage = {
  id: string;
  channel: string;
  direction: "IN" | "OUT";
  body: string;
  status: string | null;
  sentAt: string;
};

export type LeadThread = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  channels: ChannelAvailability;
  messages: LeadThreadMessage[];
};

const THREAD_SIZE = 30;

async function readLead(user: SessionUser, leadId: string) {
  const lead = await tenantDb(user.organisationId).lead.findFirst({
    where: { AND: [{ id: leadId }, await leadReadFilter(user), REVIEWED_ONLY] },
    select: {
      id: true,
      contactName: true,
      company: true,
      phone: true,
      email: true,
      status: true,
      source: true,
    },
  });
  if (!lead) throw new AppError("NOT_FOUND", "That lead is not available.");
  return lead;
}

/** The lead's channels and its latest messages, oldest first. */
export async function leadThread(user: SessionUser, leadId: string): Promise<LeadThread> {
  assertCan(user, "engagement.log");
  const lead = await readLead(user, leadId);
  const rows = await tenantDb(user.organisationId).leadMessage.findMany({
    where: { leadId: lead.id },
    orderBy: { sentAt: "desc" },
    take: THREAD_SIZE,
    select: { id: true, channel: true, direction: true, body: true, status: true, sentAt: true },
  });
  return {
    id: lead.id,
    name: lead.contactName,
    phone: lead.phone,
    email: lead.email,
    channels: channelsFor(lead),
    messages: rows.reverse().map((m) => ({
      id: m.id,
      channel: m.channel,
      direction: m.direction === MessageDirection.IN ? "IN" : "OUT",
      body: m.body,
      status: m.status,
      sentAt: m.sentAt.toISOString(),
    })),
  };
}

/**
 * A message drafted for this lead, ready to send as it is: Brutus writes to a goal from the
 * lead's status (template when Brutus can't), using only the first name and the sender's name,
 * which are then filled in, so the rep sees plain text and no placeholder can reach the lead.
 */
export async function draftLeadMessage(
  user: SessionUser,
  leadId: string,
  channel: MessageChannel,
  regenerate = false,
): Promise<{ subject: string; body: string; ai: boolean }> {
  assertCan(user, "engagement.log");
  const lead = await readLead(user, leadId);
  const draft = await draftCampaignMessage(user, {
    playKey: null,
    channel,
    tone: "friendly",
    language: "en",
    contactId: null,
    goal: leadDraftGoal(lead),
    regenerate,
    fields: ["contact_first_name", "sender_name"],
  });
  const values = {
    contact_first_name: firstNameOf(lead.contactName),
    sender_name: user.name ?? "",
  };
  return {
    subject: personalise(draft.subject, values),
    body: personalise(draft.body, values),
    ai: draft.ai,
  };
}
