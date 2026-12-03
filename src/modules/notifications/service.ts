// notifications module - pure rules: who is told, and the words they see.

import type { LeadChannel } from "@prisma/client";

import { DEFAULT_TIME_ZONE, formatDateTime } from "@/lib/dates";
import { DEFAULT_STAGE_CONFIG, stageName } from "@/modules/pipeline/service";
import {
  LOST_STAGE,
  type StageConfig,
  type StageKey,
  WON_STAGE,
} from "@/modules/pipeline/types";

/** "3 Dec 2026, 09:15" in the organisation's time zone (E12-16). */
const dueText = (at: Date, timeZone: string) =>
  formatDateTime(at, { timeZone, homeZone: timeZone });

import type { NotificationDraft } from "./types";

/** Nobody is told about their own action, and an unowned record tells nobody. */
export function shouldNotify(
  recipientId: string | null | undefined,
  actorId: string | null | undefined,
): recipientId is string {
  return !!recipientId && recipientId !== actorId;
}

/** The count on the bell: nothing at zero, "9+" past nine. */
export function unreadBadge(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

type Deal = { id: string; name: string; ownerId: string };
type Actor = { name: string };

export function dealStageChanged(
  deal: Deal,
  from: StageKey,
  to: StageKey,
  actor: Actor,
  stages: StageConfig = DEFAULT_STAGE_CONFIG,
): NotificationDraft {
  const verb = to === WON_STAGE ? "marked won" : to === LOST_STAGE ? "marked lost" : "moved";
  return {
    userId: deal.ownerId,
    kind: "DEAL_STAGE_CHANGED",
    title: `${deal.name} ${verb}`,
    body: `${actor.name} moved it from ${stageName(stages, from)} to ${stageName(stages, to)}.`,
    href: `/pipeline?open=${deal.id}`,
  };
}

export function dealUpdated(deal: Deal, actor: Actor): NotificationDraft {
  return {
    userId: deal.ownerId,
    kind: "DEAL_UPDATED",
    title: `${deal.name} was edited`,
    body: `${actor.name} changed the deal's details.`,
    href: `/pipeline?open=${deal.id}`,
  };
}

/** A manager or admin made you the deal's owner. */
export function dealAssigned(deal: Deal, actor: Actor): NotificationDraft {
  return {
    userId: deal.ownerId,
    kind: "DEAL_ASSIGNED",
    title: `${deal.name} was assigned to you`,
    body: `${actor.name} made you the deal's owner.`,
    href: `/pipeline?open=${deal.id}`,
  };
}

/**
 * Every signer has signed: the account's owner and whoever sent it for signature hear it, once
 * each (one notice when they are the same person, none for a sender nobody recorded).
 */
export function contractSigned(
  contract: { id: string; title: string; accountName: string },
  people: { accountOwnerId: string | null; sentById: string | null },
): NotificationDraft[] {
  const ids = [people.accountOwnerId, people.sentById].filter((id): id is string => !!id);
  return [...new Set(ids)].map((userId) => ({
    userId,
    kind: "CONTRACT_SIGNED",
    title: `${contract.title} was signed`,
    body: `Every signer has signed the contract for ${contract.accountName}. The signed PDF is ready.`,
    href: `/contracts?open=${contract.id}`,
  }));
}

/** Someone opened a deal on an account you own. */
export function accountDealCreated(
  deal: { id: string; name: string },
  account: { name: string; ownerId: string },
  actor: Actor,
): NotificationDraft {
  return {
    userId: account.ownerId,
    kind: "ACCOUNT_DEAL_CREATED",
    title: `New deal on ${account.name}`,
    body: `${actor.name} opened ${deal.name}.`,
    href: `/pipeline?open=${deal.id}`,
  };
}

const CHANNEL_WORDS: Record<LeadChannel, string> = {
  MANUAL: "manual entry",
  WEB_FORM: "the website form",
  EMAIL: "email",
  SMS: "SMS",
  API: "the API",
  WHATSAPP: "WhatsApp",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X",
  TIKTOK: "TikTok",
  ADS: "an ad form",
  CHAT: "the website chat",
  PHONE: "a phone call",
  EVENT: "an event",
  REFERRAL: "a referral",
  IMPORT: "an import",
  CALENDAR: "a calendar meeting",
  TENDER: "a tender notice",
  WEB: "the web",
  NEWS: "the news",
  REGISTRY: "a registry notice",
  SIGNAL: "a signal",
};

export function leadAssigned(
  lead: { id: string; company: string; ownerId: string | null },
  channel: LeadChannel,
): NotificationDraft {
  const via = CHANNEL_WORDS[channel];
  return {
    userId: lead.ownerId,
    kind: "LEAD_ASSIGNED",
    title: `New lead: ${lead.company}`,
    body: `It came in through ${via} and was routed to you.`,
    href: `/leads?open=${lead.id}`,
  };
}

export function leadConverted(
  lead: { company: string; ownerId: string | null },
  opportunityId: string,
  actor: Actor,
): NotificationDraft {
  return {
    userId: lead.ownerId,
    kind: "LEAD_CONVERTED",
    title: `${lead.company} became a deal`,
    body: `${actor.name} converted your lead into an opportunity.`,
    href: `/pipeline?open=${opportunityId}`,
  };
}

/** A nurtured lead is back on its owner's list: its date came, or the person wrote in (E14-08). */
export function leadBackFromNurture(
  lead: { id: string; company: string; ownerId: string | null; nurtureReason?: string | null },
  why: "date" | "reply",
): NotificationDraft {
  const reason = lead.nurtureReason ? ` You parked it because: ${lead.nurtureReason}` : "";
  return why === "reply"
    ? {
        userId: lead.ownerId,
        kind: "MESSAGE_RECEIVED",
        title: `${lead.company} wrote back`,
        body: `The lead was being nurtured and is back on your list.${reason}`,
        href: `/leads?open=${lead.id}`,
      }
    : {
        userId: lead.ownerId,
        kind: "TASK_ASSIGNED",
        title: `Time to revisit ${lead.company}`,
        body: `Its nurture date has come, so it is back on your list with a task.${reason}`,
        href: `/leads?open=${lead.id}`,
      };
}

/** Insights worth a ping: warnings and opportunities on an account; plain info stays in the feed. */
export function insightNotice(
  insight: { title: string; body: string; severity: string; linkHref: string | null },
  ownerId: string | null | undefined,
): NotificationDraft | null {
  if (insight.severity === "INFO" || !ownerId) return null;
  return {
    userId: ownerId,
    kind: "INSIGHT",
    title: insight.title,
    body: insight.body,
    href: insight.linkHref ?? "/intelligence",
  };
}

type TaskNotice = {
  title: string;
  ownerId: string;
  dueAt: Date;
  lead: { id: string; company: string } | null;
  opportunity: { id: string; name: string } | null;
  account: { id: string; name: string } | null;
};

/** Where a task's notification leads: the record it sits on. */
function taskPlace(task: TaskNotice): { label: string; href: string } {
  if (task.lead) return { label: task.lead.company, href: `/leads?open=${task.lead.id}` };
  if (task.opportunity) {
    return { label: task.opportunity.name, href: `/pipeline?open=${task.opportunity.id}` };
  }
  if (task.account) return { label: task.account.name, href: `/accounts?open=${task.account.id}` };
  return { label: "a record", href: "/tasks" };
}

/** Someone else gave you a task (E14-02). */
export function taskAssigned(
  task: TaskNotice,
  actor: Actor,
  timeZone: string = DEFAULT_TIME_ZONE,
): NotificationDraft {
  const place = taskPlace(task);
  return {
    userId: task.ownerId,
    kind: "TASK_ASSIGNED",
    title: `New task: ${task.title}`,
    body: `${actor.name} gave you a task on ${place.label}, due ${dueText(task.dueAt, timeZone)}.`,
    href: place.href,
  };
}

/** A task of yours has reached its time (E14-02). */
export function taskDue(task: TaskNotice, timeZone: string = DEFAULT_TIME_ZONE): NotificationDraft {
  const place = taskPlace(task);
  return {
    userId: task.ownerId,
    kind: "TASK_DUE",
    title: `Due now: ${task.title}`,
    body: `Your task on ${place.label} was due ${dueText(task.dueAt, timeZone)}.`,
    href: place.href,
  };
}
