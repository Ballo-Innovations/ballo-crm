import "server-only";

import { EngagementType, Role, type Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";
import { assertRole } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { toJson } from "@/modules/integrations/log";
import { getAdapter } from "@/modules/integrations/registry";
import { normalizePhone } from "@/modules/accounts/phone";
import { isStopMessage } from "@/modules/privacy/service";

import { botConfigSchema, decideBotReply, localClock, readBotConfig, type BotConfig } from "./bot";

export type BotSettingsView = {
  config: BotConfig;
  /** The bot answers only on the organisation's own number. */
  hasOwnNumber: boolean;
  timeZone: string;
};

export async function getBotSettings(user: SessionUser): Promise<BotSettingsView> {
  assertRole(user, [Role.ADMIN]);
  const db = tenantDb(user.organisationId);
  const [org, number] = await Promise.all([
    db.organisation.findFirstOrThrow({
      where: { id: user.organisationId },
      select: { whatsappBot: true, timeZone: true },
    }),
    db.channelConnection.findFirst({
      where: { provider: "WHATSAPP", phoneNumberId: { not: null } },
      select: { id: true },
    }),
  ]);
  return {
    config: readBotConfig(org.whatsappBot),
    hasOwnNumber: !!number,
    timeZone: org.timeZone,
  };
}

/** Saves the bot's settings (ADMIN only), audited. */
export async function saveBotSettings(user: SessionUser, raw: unknown): Promise<BotConfig> {
  assertRole(user, [Role.ADMIN]);
  const config = parseInput(botConfigSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await db.organisation.findFirstOrThrow({
    where: { id: user.organisationId },
    select: { whatsappBot: true },
  });
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: { whatsappBot: before.whatsappBot },
      after: { whatsappBot: config },
    },
    () =>
      db.organisation.update({
        where: { id: user.organisationId },
        data: { whatsappBot: toJson(config) },
      }),
  );
  return config;
}

const DAY_MS = 24 * 3600 * 1000;

export type BotRun =
  | { replied: false; reason: "OFF" | "NO_NUMBER" | "OPTED_OUT" | "QUIET" }
  | { replied: true; reason: string; messageId: string | null; failed: boolean };

/**
 * The bot's turn after a WhatsApp message to the organisation's own number: decides from the
 * settings and the chat so far, sends from the same number (the person has just written, so the
 * 24-hour window is open) and keeps the reply in the contact's thread. Never throws.
 */
export async function runWhatsAppBot(
  organisationId: string,
  inbound: { from: string; body: string; at: Date },
  deps: {
    send?: (to: string, body: string) => Promise<{ id: string | null; failed: boolean }>;
  } = {},
): Promise<BotRun> {
  try {
    const db = tenantDb(organisationId);
    const org = await db.organisation.findFirst({
      where: { id: organisationId },
      select: { whatsappBot: true, timeZone: true, name: true },
    });
    const config = readBotConfig(org?.whatsappBot);
    if (!config.enabled) return { replied: false, reason: "OFF" };
    const number = await db.channelConnection.findFirst({
      where: { provider: "WHATSAPP", phoneNumberId: { not: null } },
      select: { id: true },
    });
    if (!number) return { replied: false, reason: "NO_NUMBER" };
    if (isStopMessage(inbound.body)) return { replied: false, reason: "OPTED_OUT" };

    const e164 = normalizePhone(inbound.from);
    const contact = await db.contact.findFirst({
      where: { phone: { in: [...new Set([inbound.from, ...(e164 ? [e164] : [])])] } },
      orderBy: { id: "asc" },
      select: { id: true, accountId: true },
    });
    const since = new Date(inbound.at.getTime() - DAY_MS);
    const recent = contact
      ? await db.engagementEvent.findMany({
          where: {
            contactId: contact.id,
            type: EngagementType.WHATSAPP,
            occurredAt: { gte: since },
            meta: { path: ["bot"], equals: true },
          },
          select: { meta: true },
        })
      : [];
    const handedOver = recent.some(
      (e) => (e.meta as Record<string, unknown> | null)?.handover === true,
    );
    const clock = localClock(inbound.at, org?.timeZone ?? "Africa/Lusaka");
    const decision = decideBotReply(config, {
      message: inbound.body,
      firstToday: recent.length === 0,
      handedOver,
      localHour: clock.hour,
      localDay: clock.day,
    });
    if (!decision) return { replied: false, reason: "QUIET" };

    const send =
      deps.send ??
      (async (to: string, body: string) => {
        // The title is required: the business name heads the reply.
        const res = await getAdapter("whatsapp", { organisationId }).send({
          to,
          title: org?.name ?? "Reply",
          body,
        });
        return res.ok
          ? { id: res.data.id, failed: res.data.status === "FAILED" }
          : { id: null, failed: true };
      });
    const sent = await send(inbound.from, decision.reply);
    if (contact) {
      const meta: Prisma.InputJsonObject = {
        direction: "OUT",
        channel: "whatsapp",
        to: inbound.from,
        bot: true,
        botReason: decision.reason,
        ...(decision.handover ? { handover: true } : {}),
        status: sent.failed ? "FAILED" : "SENT",
        ...(sent.id ? { messageId: sent.id } : {}),
      };
      await db.engagementEvent.create({
        data: {
          accountId: contact.accountId,
          contactId: contact.id,
          type: EngagementType.WHATSAPP,
          title: "WhatsApp bot reply",
          body: decision.reply,
          // Just after the message it answers, so the thread reads in order.
          occurredAt: new Date(Math.max(Date.now(), inbound.at.getTime() + 1000)),
          meta,
        },
      });
    }
    return { replied: true, reason: decision.reason, messageId: sent.id, failed: sent.failed };
  } catch {
    return { replied: false, reason: "QUIET" };
  }
}
