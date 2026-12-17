import "server-only";

import { EngagementType, LeadChannel, type Prisma } from "@prisma/client";

import { db as platformDb } from "@/lib/db";
import { organisationAccessFor } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { recordOptOut } from "@/modules/privacy/store";
import { creditNewLead, creditReply } from "@/modules/campaigns/attribution";
import { stopSequencesOnReply } from "@/modules/campaigns/sequences";

import { toJson } from "./log";
import { LOG_DIRECTION } from "./types";
import type { WebhookStore } from "./webhook";

/** The event type a reply becomes on the account timeline. */
const REPLY_TYPE = {
  sms: EngagementType.SMS,
  email: EngagementType.EMAIL_IN,
  whatsapp: EngagementType.WHATSAPP,
} as const;

function asObject(value: Prisma.JsonValue | null): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}

/**
 * Whose message this is: the organisation of the engagement event or outbound log row that
 * carries the provider's `messageId`. A delivery receipt names only the message, so this is how
 * it finds its organisation (ADR-005). A platform lookup on purpose: there is no tenant until it
 * answers. Null when nobody sent such a message.
 */
export async function organisationIdForMessage(messageId: string): Promise<string | null> {
  const match = { path: ["messageId"], equals: messageId };
  const event = await platformDb.engagementEvent.findFirst({
    where: { meta: match },
    select: { organisationId: true },
  });
  if (event) return event.organisationId;
  const log = await platformDb.integrationLog.findFirst({
    where: { direction: LOG_DIRECTION.out, payload: match },
    select: { organisationId: true },
  });
  return log?.organisationId ?? null;
}

/**
 * Prisma storage for the BalloAds webhook, for the organisation its URL names. Message status has no column of its own: it is kept
 * in `EngagementEvent.meta.status` (the SMS or email event a caller logged with
 * `meta.messageId`, E9-06) and in the outbound IntegrationLog row's `payload.deliveryStatus`.
 */
export const prismaWebhookStore = (
  organisationId: string,
  /** Tests fake the adapter that sends the opt-out confirmation. */
  sendDeps: Parameters<typeof recordOptOut>[3] = {},
): WebhookStore => {
  const db = tenantDb(organisationId);
  return {
    access: () => organisationAccessFor(organisationId),

    async recordDelivery(update) {
      const delivery = {
        status: update.status,
        providerStatus: update.providerStatus,
        statusAt: update.at.toISOString(),
        ...(update.error ? { statusError: update.error } : {}),
      };
      return db.$transaction(async (tx) => {
        const events = await tx.engagementEvent.findMany({
          where: { meta: { path: ["messageId"], equals: update.messageId } },
          select: { id: true, meta: true },
        });
        for (const e of events) {
          await tx.engagementEvent.update({
            where: { id: e.id },
            data: { meta: toJson({ ...asObject(e.meta), ...delivery }) },
          });
        }
        const logs = await tx.integrationLog.findMany({
          where: {
            direction: LOG_DIRECTION.out,
            payload: { path: ["messageId"], equals: update.messageId },
          },
          select: { id: true, payload: true },
        });
        for (const l of logs) {
          await tx.integrationLog.update({
            where: { id: l.id },
            data: { payload: toJson({ ...asObject(l.payload), deliveryStatus: delivery }) },
          });
        }
        // A campaign send with this message id follows the receipt (Campaigns tab results).
        const sends = await tx.campaignSend.updateMany({
          where: { messageId: update.messageId },
          data:
            update.status !== "FAILED" && /deliver/i.test(update.providerStatus)
              ? { status: "DELIVERED", deliveredAt: update.at }
              : update.status === "FAILED"
                ? { status: "FAILED", reason: update.error ?? "Not delivered" }
                : {},
        });
        return events.length + logs.length + sends.count;
      });
    },

    async findReplySender(match) {
      const contact = await db.contact.findFirst({
        where:
          "email" in match
            ? { email: { equals: match.email, mode: "insensitive" } }
            : { phone: { in: match.phones } },
        orderBy: { id: "asc" },
        select: { id: true, accountId: true },
      });
      return contact ? { contactId: contact.id, accountId: contact.accountId } : null;
    },

    async replyAlreadyRecorded(providerEventId) {
      const found = await db.engagementEvent.findFirst({
        where: { meta: { path: ["providerEventId"], equals: providerEventId } },
        select: { id: true },
      });
      return found !== null;
    },

    async createReplyEvent(input) {
      const event = await db.engagementEvent.create({
        data: {
          accountId: input.accountId,
          contactId: input.contactId,
          type: REPLY_TYPE[input.channel],
          title: input.title,
          body: input.body,
          occurredAt: input.occurredAt,
          meta: toJson(input.meta),
        },
        select: { id: true },
      });
      // E4-02: a reply is an engagement event, so the account's score and its open deals follow.
      await recomputeAccountEngagementScore(db, input.accountId);
      await afterReply(organisationId, { contactId: input.contactId }, input.occurredAt);
      return event;
    },
    async optOut(input) {
      // E13-46: the sender goes on the list; the confirmation goes back on the same channel.
      const channel =
        input.channel === "email"
          ? LeadChannel.EMAIL
          : input.channel === "whatsapp"
            ? LeadChannel.WHATSAPP
            : LeadChannel.SMS;
      return recordOptOut(
        db,
        organisationId,
        {
          channel,
          address: input.from,
          ...(input.channel === "email" ? { email: input.from } : { phone: input.from }),
        },
        sendDeps,
      );
    },
    async intakeLead(input) {
      // E9-09: someone not yet a contact replied; the lead intake dedupes by the provider event id.
      const out = await ingestLead(
        {
          // LeadChannel has no WhatsApp yet (E13 adds it): a WhatsApp sender is a phone, like SMS.
          channel: input.channel === "email" ? LeadChannel.EMAIL : LeadChannel.SMS,
          channelRef: input.providerEventId ?? null,
          ...(input.channel === "email" ? { from: input.from } : { phone: input.from }),
          message: [input.subject, input.body].filter((s) => s?.trim()).join("\n\n"),
          raw: { provider: "balloads", ...input, at: input.at.toISOString() },
        },
        { actor: null, organisationId, now: input.at },
      );
      // A reply that made a new lead counts on the campaign that reached that address last.
      if (out.kind === "CREATED" && out.status !== "REJECTED")
        await creditNewLead(
          organisationId,
          input.channel === "email" ? { email: input.from } : { phone: input.from },
          out.leadId,
          input.at,
        );
      if ("leadId" in out && out.leadId)
        await afterReply(organisationId, { leadId: out.leadId }, input.at);
      return { outcome: out.kind, ...("leadId" in out ? { leadId: out.leadId } : {}) };
    },
  };
};

/**
 * What a reply changes beyond the timeline: the person's follow-up sequences stop, and the
 * campaign that last messaged them (within 14 days) counts the reply, unless that one already
 * has it or they opted out on it. Best effort.
 */
async function afterReply(
  organisationId: string,
  who: { contactId?: string; leadId?: string },
  at: Date,
): Promise<void> {
  try {
    await stopSequencesOnReply(organisationId, who, at);
  } catch {
    // The reply itself is stored; these never fail the webhook.
  }
  await creditReply(organisationId, who, at);
}
