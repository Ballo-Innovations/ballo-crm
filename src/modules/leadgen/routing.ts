// leadgen module - lead routing (E13-18), pure rules. Who a new lead goes to (a rules table,
// first match wins) and when its first response is due (business hours in the organisation's
// time zone). The assign step (steps/assign.ts) loads the inputs and applies the result.

import { DEFAULT_TIME_ZONE, toISODate, zonedTime } from "@/lib/dates";

/** A region and sector rule: leads that match go to these people in turn. */
export type RegionSectorRule = {
  /** Where it came from, for the record ("territory:North", "settings"). */
  label: string;
  /** Region or town names; empty means any region. Compared without case. */
  regions: readonly string[];
  /** Sector keys; empty means any sector. */
  sectors: readonly string[];
  userIds: readonly string[];
};

/** What the rules know about the lead. */
export type RoutingLead = {
  /** The owner of the account the lead is on, when it is on one. */
  accountOwnerId: string | null;
  /** The rep who sent the item (an API key's owner), when a rep sent it. */
  senderId: string | null;
  sector: string | null;
  region: string | null;
};

/** What the rules know about the organisation. */
export type RoutingContext = {
  /** The organisation's own active members: nobody else is ever chosen. */
  activeMemberIds: ReadonlySet<string>;
  /** Active reps, the round robin pool. */
  repIds: readonly string[];
  rules: readonly RegionSectorRule[];
  /** Whether unmatched leads go round the reps; off keeps E9-09's unassigned pool. */
  roundRobin: boolean;
  /** Owners of the most recently assigned leads, newest first: who had a turn last. */
  recentOwnerIds: readonly string[];
};

export type AssignmentRuleKey = "account-owner" | "sending-rep" | "region-sector" | "round-robin";

export type AssignmentRule = {
  key: AssignmentRuleKey;
  pick(lead: RoutingLead, ctx: RoutingContext): string | null;
};

const eligible = (id: string | null, ctx: RoutingContext): string | null =>
  id && ctx.activeMemberIds.has(id) ? id : null;

/**
 * Round robin without stored state: the person in the pool whose last lead is oldest, and
 * someone who has had none yet goes first. Ties keep the pool's order.
 */
export function nextInTurn(
  pool: readonly string[],
  recentOwnerIds: readonly string[],
): string | null {
  if (!pool.length) return null;
  let best: string | null = null;
  let bestRank = -1;
  for (const id of pool) {
    const seen = recentOwnerIds.indexOf(id);
    const rank = seen === -1 ? Number.MAX_SAFE_INTEGER : seen;
    if (rank > bestRank) {
      best = id;
      bestRank = rank;
    }
  }
  return best;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a region and sector rule covers the lead. A rule with neither covers nothing. */
export function ruleMatches(rule: RegionSectorRule, lead: RoutingLead): boolean {
  if (!rule.regions.length && !rule.sectors.length) return false;
  const regionOk =
    !rule.regions.length || (!!lead.region && rule.regions.some((r) => same(r, lead.region!)));
  const sectorOk = !rule.sectors.length || (!!lead.sector && rule.sectors.includes(lead.sector));
  return regionOk && sectorOk;
}

/** The rules table, in order. The first that names an active member wins. */
export const ASSIGNMENT_RULES: readonly AssignmentRule[] = [
  { key: "account-owner", pick: (lead, ctx) => eligible(lead.accountOwnerId, ctx) },
  { key: "sending-rep", pick: (lead, ctx) => eligible(lead.senderId, ctx) },
  {
    key: "region-sector",
    pick: (lead, ctx) => {
      for (const rule of ctx.rules) {
        if (!ruleMatches(rule, lead)) continue;
        const pool = rule.userIds.filter((id) => ctx.activeMemberIds.has(id));
        const who = nextInTurn(pool, ctx.recentOwnerIds);
        if (who) return who;
      }
      return null;
    },
  },
  {
    key: "round-robin",
    pick: (_lead, ctx) =>
      ctx.roundRobin
        ? nextInTurn(
            ctx.repIds.filter((id) => ctx.activeMemberIds.has(id)),
            ctx.recentOwnerIds,
          )
        : null,
  },
];

/** The owner for a new lead, and the rule that chose them; no match leaves it unassigned. */
export function assignOwner(
  lead: RoutingLead,
  ctx: RoutingContext,
  rules: readonly AssignmentRule[] = ASSIGNMENT_RULES,
): { ownerId: string | null; rule: AssignmentRuleKey | null } {
  for (const rule of rules) {
    const ownerId = rule.pick(lead, ctx);
    if (ownerId) return { ownerId, rule: rule.key };
  }
  return { ownerId: null, rule: null };
}

// ---------- the first-response timer ----------

/** Working days (0 Sunday to 6 Saturday) and hours, on the organisation's wall clock. */
export type BusinessHours = { days: readonly number[]; openHour: number; closeHour: number };

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  days: [1, 2, 3, 4, 5],
  openHour: 8,
  closeHour: 17,
};

/** How long a new lead may wait for its first response, in business hours. */
export const DEFAULT_RESPONSE_HOURS = 4;

const MINUTE = 60_000;

function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function weekday(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * The instant `hours` business hours after `start`, counted only inside the working hours of
 * the organisation's time zone: a lead in at 16:00 on a Friday with 4 hours is due at 11:00 on
 * Monday. Gives up after a year of days with no working hours and returns null.
 */
export function addBusinessHours(
  start: Date,
  hours: number,
  timeZone: string = DEFAULT_TIME_ZONE,
  business: BusinessHours = DEFAULT_BUSINESS_HOURS,
): Date | null {
  let remaining = Math.max(0, Math.round(hours * 60)) * MINUTE;
  let cursor = start.getTime();
  let day = toISODate(start, { timeZone });
  for (let i = 0; i < 366; i++) {
    if (business.days.includes(weekday(day)) && business.closeHour > business.openHour) {
      const open = zonedTime(day, business.openHour, timeZone).getTime();
      const close = zonedTime(day, business.closeHour, timeZone).getTime();
      const from = Math.max(cursor, open);
      if (from < close) {
        if (remaining <= close - from) return new Date(from + remaining);
        remaining -= close - from;
      }
    }
    day = nextDay(day);
    cursor = zonedTime(day, 0, timeZone).getTime();
  }
  return null;
}

/** The statuses that still wait for a first response. */
const WAITING = new Set(["NEW"]);

/** A lead past its first-response time that nobody has contacted yet. */
export function isFirstResponseOverdue(
  lead: { status: string; slaDueAt?: Date | string | null; firstTouchAt?: Date | string | null },
  now: Date,
): boolean {
  if (!lead.slaDueAt || lead.firstTouchAt || !WAITING.has(lead.status)) return false;
  return new Date(lead.slaDueAt).getTime() < now.getTime();
}

/** The insight a manager gets once for a lead past its first-response time. */
export function overdueInsight(lead: { id: string; company: string; owner: string | null }): {
  type: string;
  severity: "WARNING";
  title: string;
  body: string;
  linkHref: string;
} {
  return {
    type: OVERDUE_INSIGHT_TYPE,
    severity: "WARNING",
    title: `First response overdue: ${lead.company}`,
    body: lead.owner
      ? `${lead.owner} has not contacted this new lead within the response time.`
      : "Nobody has contacted this new lead within the response time, and it has no owner.",
    linkHref: `/leads?open=${lead.id}`,
  };
}

export const OVERDUE_INSIGHT_TYPE = "LEAD_FIRST_RESPONSE_OVERDUE";
