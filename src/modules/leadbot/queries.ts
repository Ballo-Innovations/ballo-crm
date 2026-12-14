// leadbot module - reads (E13-16, E16-04). Every read goes through tenantDb (ADR-005).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { BOT_SOURCES, WORDS, readBotSettings, sourceStats, type SourceStats } from "./service";
import type { BotAdminView } from "./types";

const STATS_DAYS = 30;

/** The source a message's channel belongs to, for the counts. */
const KEY_OF_CHANNEL: Record<string, string> = {
  WHATSAPP: "whatsapp",
  SMS: "sms",
  FACEBOOK: "facebook-messenger",
  INSTAGRAM: "instagram-dm",
  EMAIL: "email",
};

/**
 * Conversations handled, handed over and booked per source in the last 30 days. Managers and
 * admins see the whole organisation's.
 */
export async function agentStats(
  user: SessionUser,
  now: Date = new Date(),
): Promise<SourceStats[]> {
  assertCan(user, "dashboards.executive");
  const db = tenantDb(user.organisationId);
  const since = new Date(now.getTime() - STATS_DAYS * 86_400_000);
  const [messages, handovers] = await Promise.all([
    db.leadMessage.findMany({
      where: { automated: true, direction: "OUT", sentAt: { gte: since } },
      distinct: ["leadId", "channel"],
      select: { leadId: true, channel: true },
      take: 5000,
    }),
    db.agentHandover.findMany({
      where: { at: { gte: since } },
      select: { leadId: true, sourceKey: true, reason: true },
      take: 5000,
    }),
  ]);
  return sourceStats(
    messages.map((m) => ({ leadId: m.leadId, sourceKey: KEY_OF_CHANNEL[m.channel] ?? null })),
    handovers,
  );
}

/** Settings > Lead sources: each message source's bot, the kill switch and the counts. ADMIN. */
export async function getBotAdminView(
  user: SessionUser,
  now: Date = new Date(),
): Promise<BotAdminView> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [org, sources, stats] = await Promise.all([
    db.organisation.findUnique({
      where: { id: user.organisationId },
      select: { name: true, aiAgentOff: true },
    }),
    db.leadSource.findMany({
      where: { key: { in: BOT_SOURCES.map((s) => s.key) } },
      select: { key: true, enabled: true, config: true },
    }),
    agentStats(user, now),
  ]);
  const rows = new Map(sources.map((s) => [s.key, s]));
  return {
    agentOff: org?.aiAgentOff ?? false,
    organisation: org?.name ?? "",
    defaultGreeting: WORDS.greeting,
    sources: BOT_SOURCES.map((s) => {
      const row = rows.get(s.key);
      const settings = readBotSettings(row?.config);
      return {
        sourceKey: s.key,
        label: s.label,
        mode: settings.mode,
        greeting: settings.greeting,
        sourceOn: row?.enabled ?? false,
      };
    }),
    stats,
    statsSince: new Date(now.getTime() - STATS_DAYS * 86_400_000).toISOString(),
  };
}
