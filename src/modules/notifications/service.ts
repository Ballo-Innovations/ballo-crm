// notifications module - pure rules: who is told, and the words they see.

import type { LeadChannel, Stage } from "@prisma/client";

import { STAGE_LABEL } from "@/modules/pipeline/types";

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
  from: Stage,
  to: Stage,
  actor: Actor,
): NotificationDraft {
  const verb = to === "CLOSED_WON" ? "marked won" : to === "CLOSED_LOST" ? "marked lost" : "moved";
  return {
    userId: deal.ownerId,
    kind: "DEAL_STAGE_CHANGED",
    title: `${deal.name} ${verb}`,
    body: `${actor.name} moved it from ${STAGE_LABEL[from]} to ${STAGE_LABEL[to]}.`,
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
