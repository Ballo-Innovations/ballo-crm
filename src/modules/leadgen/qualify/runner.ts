// leadgen qualify bot (E13-16) - runs the rules in service.ts on one lead's thread and does what
// they say: sends through the ConversationAdapter (which checks do-not-contact again and writes
// the outbound LeadMessage), fills the lead from the answers and stamps Lead.firstTouchAt. Runs
// with no actor (it answers a webhook), so every write names the organisation to withAudit and
// goes through tenantDb (ADR-005). It never throws: a failure is logged and the lead is kept.

import "server-only";

import type { IdentityKind, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import { tenantDb } from "@/lib/tenant-db";
import { getConversationAdapter, type ConversationDeps } from "@/modules/integrations/conversation";
import { organisationName } from "@/modules/leadgen/conversations/queries";
import { replyAddress, replyChannel } from "@/modules/leadgen/conversations/service";
import { UNKNOWN_COMPANY } from "@/modules/pipeline/intake/service";
import { findSuppression } from "@/modules/privacy/store";

import { answerPatch, decideBotAction, isBotChannel, readBotConfig } from "./service";
import { NO_REPEAT_HOURS, type BotAction } from "./types";

export const BOT_LOG_ADAPTER = "QUALIFY_BOT";

const CLOSED_STATUSES = new Set(["REJECTED", "DISQUALIFIED", "CONVERTED"]);

export type BotRun = BotAction & { sent?: boolean; error?: string };

/**
 * The bot's turn on a lead: the automatic first reply, the next question, the closing line or a
 * handover; or nothing, with the reason. Called after an inbound message is saved on the lead.
 */
export async function runQualifyBot(
  organisationId: string,
  leadId: string,
  opts: { deps?: ConversationDeps; now?: Date } = {},
): Promise<BotRun> {
  const db = tenantDb(organisationId);
  const now = opts.now ?? new Date();
  try {
    const lead = await db.lead.findFirst({
      where: { id: leadId },
      select: {
        id: true,
        company: true,
        contactName: true,
        email: true,
        phone: true,
        status: true,
        channel: true,
        sourceKey: true,
        enrichment: true,
        firstTouchAt: true,
        identities: { select: { kind: true, value: true } },
      },
    });
    if (!lead) return { kind: "none", reason: "NOT_OPEN" };
    const messages = await db.leadMessage.findMany({
      where: { leadId: lead.id },
      orderBy: [{ sentAt: "asc" }, { id: "asc" }],
      select: { channel: true, direction: true, body: true, sentAt: true, sentById: true },
    });
    const channel = replyChannel(messages, lead.channel);
    if (!channel || !isBotChannel(channel)) return { kind: "none", reason: "NOT_MESSAGE_CHANNEL" };

    const source = lead.sourceKey
      ? await db.leadSource.findFirst({ where: { key: lead.sourceKey }, select: { config: true } })
      : null;
    const listed = !!(await findSuppression(db, {
      email: lead.email,
      phone: lead.phone,
      identities: lead.identities,
    }));
    const recentlyReplied = (await sentToPersonRecently(db, lead, now)) > 0;

    const action = decideBotAction({
      channel,
      config: readBotConfig(source?.config),
      organisation: await organisationName(organisationId),
      contactName: lead.contactName,
      listed,
      open: !CLOSED_STATUSES.has(lead.status),
      messages,
      recentlyReplied,
      now,
    });
    if (action.kind === "none") return action;

    const answer = action.kind === "ask" || action.kind === "done" ? action.answer : null;
    if (answer) {
      const patch = answerPatch(answer, lead, UNKNOWN_COMPANY, now);
      await withAudit(
        {
          actor: null,
          organisationId,
          entity: "Lead",
          entityId: lead.id,
          action: "UPDATE",
          before: { company: lead.company, enrichment: lead.enrichment },
          after: patch,
        },
        () =>
          db.lead.update({
            where: { id: lead.id },
            data: { ...patch, enrichment: patch.enrichment as Prisma.InputJsonObject },
            select: { id: true },
          }),
      );
    }

    const to = replyAddress(channel, lead);
    if (!to) return { ...action, sent: false, error: "No address to reply to." };
    const out = await withAudit(
      {
        actor: null,
        organisationId,
        entity: "LeadMessage",
        entityId: (r: { messageId?: string }) => r.messageId ?? lead.id,
        action: "CREATE",
        after: (r: { ok: boolean }) => ({
          leadId: lead.id,
          channel,
          automatic: action.kind,
          ok: r.ok,
        }),
      },
      () =>
        // The run's own clock, so the reply sorts after the message it answers.
        getConversationAdapter(organisationId, {
          ...opts.deps,
          now: opts.deps?.now ?? (() => now),
        }).sendReply({
          leadId: lead.id,
          channel,
          to,
          body: action.text,
          sentById: null,
        }),
    );
    if (!out.ok) {
      await logFailure(organisationId, lead.id, out.message);
      return { ...action, sent: false, error: out.message };
    }
    if (!lead.firstTouchAt) {
      await withAudit(
        {
          actor: null,
          organisationId,
          entity: "Lead",
          entityId: lead.id,
          action: "UPDATE",
          before: { firstTouchAt: null },
          after: { firstTouchAt: now },
        },
        () =>
          db.lead.update({
            where: { id: lead.id },
            data: { firstTouchAt: now },
            select: { id: true },
          }),
      );
    }
    return { ...action, sent: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "The qualify bot failed.";
    await logFailure(organisationId, leadId, message);
    return { kind: "none", reason: "NOTHING_NEW", sent: false, error: message };
  }
}

/** Automatic messages to the same person on any other lead in the last 24 hours. */
async function sentToPersonRecently(
  db: ReturnType<typeof tenantDb>,
  lead: {
    id: string;
    email: string | null;
    phone: string | null;
    identities: { kind: IdentityKind; value: string }[];
  },
  now: Date,
): Promise<number> {
  const same: Prisma.LeadWhereInput[] = [
    ...(lead.email ? [{ email: lead.email }] : []),
    ...(lead.phone ? [{ phone: lead.phone }] : []),
    ...(lead.identities.length
      ? [
          {
            identities: {
              some: { OR: lead.identities.map((i) => ({ kind: i.kind, value: i.value })) },
            },
          },
        ]
      : []),
  ];
  if (!same.length) return 0;
  return db.leadMessage.count({
    where: {
      direction: "OUT",
      sentById: null,
      sentAt: { gte: new Date(now.getTime() - NO_REPEAT_HOURS * 3_600_000) },
      leadId: { not: lead.id },
      lead: { OR: same },
    },
  });
}

/** A failed bot turn is logged on the organisation's integration log; it never stops the lead. */
async function logFailure(organisationId: string, leadId: string, error: string): Promise<void> {
  await tenantDb(organisationId)
    .integrationLog.create({
      data: {
        adapter: BOT_LOG_ADAPTER,
        direction: "OUT",
        status: "FAILED",
        payload: { leadId, error: error.slice(0, 500) },
      },
    })
    .catch(() => undefined);
}
