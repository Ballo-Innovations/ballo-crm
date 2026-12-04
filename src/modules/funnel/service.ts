import { LOST_STAGE, type StageKey as Stage, WON_STAGE } from "@/modules/pipeline/types";

import type {
  ConversionStep,
  FunnelDeal,
  FunnelDrill,
  FunnelFigures,
  FunnelLead,
  FunnelMove,
  LostReasonRow,
  StageTime,
} from "./types";

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Leads not yet accepted, or turned down, are not part of the funnel (E13-03). */
const UNCOUNTED_LEADS = new Set(["SUGGESTED", "REJECTED"]);

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * A deal's moves, oldest first. A deal made before history was kept has none: it is taken to
 * have been created at its current stage.
 */
export function movesOf(deal: Pick<FunnelDeal, "history" | "stage" | "createdAt">): FunnelMove[] {
  if (!deal.history.length) return [{ fromStage: null, toStage: deal.stage, at: deal.createdAt }];
  return [...deal.history].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/**
 * How far a deal got, as an index into `steps` (the open stages, then Won): the furthest open
 * stage it ever entered, so a deal that moved backwards still counts where it had been, and a
 * won deal has passed every stage. -1 when it never entered one of them.
 */
export function furthestStep(moves: readonly FunnelMove[], openStages: readonly Stage[]): number {
  if (moves.some((m) => m.toStage === WON_STAGE)) return openStages.length;
  let furthest = -1;
  for (const m of moves) furthest = Math.max(furthest, openStages.indexOf(m.toStage));
  return furthest;
}

/** Stage to stage conversion: deals that reached each open stage and Won, and the share kept. */
export function stageConversion(
  deals: readonly FunnelDeal[],
  openStages: readonly Stage[],
): ConversionStep[] {
  const steps: Stage[] = [...openStages, WON_STAGE];
  const furthest = deals.map((d) => furthestStep(movesOf(d), openStages));
  return steps.map((stage, i) => {
    const reached = furthest.filter((f) => f >= i).length;
    const before = i === 0 ? null : furthest.filter((f) => f >= i - 1).length;
    return { stage, reached, rate: before === null ? null : before ? reached / before : null };
  });
}

/**
 * Days a deal spent in each open stage: every stay counts, so a deal that went back adds its
 * second stay to the first. A stay still going runs to `now`; a stay in a closed stage is not
 * time in the funnel.
 */
export function stageDays(
  deal: Pick<FunnelDeal, "history" | "stage" | "createdAt">,
  openStages: readonly Stage[],
  now: Date,
): Map<Stage, number> {
  const moves = movesOf(deal);
  const days = new Map<Stage, number>();
  moves.forEach((m, i) => {
    if (!openStages.includes(m.toStage)) return;
    const end = moves[i + 1]?.at ?? now;
    const spent = Math.max(0, end.getTime() - m.at.getTime()) / DAY;
    days.set(m.toStage, (days.get(m.toStage) ?? 0) + spent);
  });
  return days;
}

/** The median days deals spent in each open stage, over the deals that were in it. */
export function timeInStage(
  deals: readonly FunnelDeal[],
  openStages: readonly Stage[],
  now: Date,
): StageTime[] {
  const per = deals.map((d) => stageDays(d, openStages, now));
  return openStages.map((stage) => {
    const values = per.flatMap((m) => (m.has(stage) ? [m.get(stage)!] : []));
    const mid = median(values);
    return { stage, medianDays: mid === null ? null : round1(mid), deals: values.length };
  });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

const counted = (leads: readonly FunnelLead[]) =>
  leads.filter((l) => !UNCOUNTED_LEADS.has(l.status));

/** Leads that became a deal, of the leads that came in. */
export function leadToDeal(leads: readonly FunnelLead[]): FunnelFigures["leadToDeal"] {
  const all = counted(leads);
  const converted = all.filter((l) => l.convertedOpportunityId).length;
  return { leads: all.length, converted, rate: all.length ? converted / all.length : null };
}

/** Of the deals opened, how many were won (and lost); the rest are still open. */
export function dealToWon(deals: readonly FunnelDeal[]): FunnelFigures["dealToWon"] {
  const won = deals.filter((d) => d.stage === WON_STAGE).length;
  const lost = deals.filter((d) => d.stage === LOST_STAGE).length;
  return { deals: deals.length, won, lost, rate: deals.length ? won / deals.length : null };
}

/** Hours from a lead coming in to its first touch. */
export function hoursToTouch(lead: Pick<FunnelLead, "createdAt" | "firstTouchAt">): number | null {
  if (!lead.firstTouchAt) return null;
  return Math.max(0, lead.firstTouchAt.getTime() - lead.createdAt.getTime()) / HOUR;
}

/** Median time from lead created to first touch, over the leads touched so far. */
export function firstTouch(leads: readonly FunnelLead[]): FunnelFigures["firstTouch"] {
  const all = counted(leads);
  const hours = all.flatMap((l) => {
    const h = hoursToTouch(l);
    return h === null ? [] : [h];
  });
  const mid = median(hours);
  return {
    touched: hours.length,
    untouched: all.length - hours.length,
    medianHours: mid === null ? null : round1(mid),
  };
}

/** "Price: they found it cheaper" is counted as Price; no reason is "No reason given". */
export function reasonOf(lostReason: string | null): string {
  const r = (lostReason ?? "").split(":")[0]!.trim();
  return r || "No reason given";
}

/** Lost deals by reason, most often first, then by value lost. */
export function lostReasons(deals: readonly FunnelDeal[]): LostReasonRow[] {
  const rows = new Map<string, LostReasonRow>();
  for (const d of deals) {
    if (d.stage !== LOST_STAGE) continue;
    const reason = reasonOf(d.lostReason);
    const row = rows.get(reason) ?? { reason, count: 0, value: 0 };
    row.count += 1;
    row.value += d.amount;
    rows.set(reason, row);
  }
  return [...rows.values()].sort(
    (a, b) => b.count - a.count || b.value - a.value || a.reason.localeCompare(b.reason),
  );
}

export function buildFunnel(
  deals: readonly FunnelDeal[],
  leads: readonly FunnelLead[],
  openStages: readonly Stage[],
  now: Date,
): FunnelFigures {
  return {
    conversion: stageConversion(deals, openStages),
    timeInStage: timeInStage(deals, openStages, now),
    leadToDeal: leadToDeal(leads),
    dealToWon: dealToWon(deals),
    firstTouch: firstTouch(leads),
    lostReasons: lostReasons(deals),
  };
}

/**
 * The records behind one figure. Keys: `reach:<stage>`, `days:<stage>`, `deals`, `won`, `lost`,
 * `leads`, `converted`, `touched`, `untouched`, `reason:<reason>`. An unknown key is null.
 */
export function drillDown(
  key: string,
  deals: readonly FunnelDeal[],
  leads: readonly FunnelLead[],
  openStages: readonly Stage[],
  now: Date,
  label: (stage: Stage) => string,
): FunnelDrill | null {
  const [kind, arg = ""] = splitKey(key);
  const dealRow = (d: FunnelDeal) => ({
    id: d.id,
    name: d.name,
    account: d.account,
    owner: d.owner,
    amount: d.amount,
    stage: d.stage,
  });
  const byValue = <T extends { amount: number; name: string }>(rows: T[]) =>
    rows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  const steps: Stage[] = [...openStages, WON_STAGE];
  switch (kind) {
    case "reach": {
      const i = steps.indexOf(arg as Stage);
      if (i < 0) return null;
      const rows = deals.filter((d) => furthestStep(movesOf(d), openStages) >= i).map(dealRow);
      return {
        kind: "deal",
        key,
        title: `Deals that reached ${label(steps[i]!)}`,
        rows: byValue(rows),
      };
    }
    case "days": {
      const stage = arg as Stage;
      if (!openStages.includes(stage)) return null;
      const rows = deals.flatMap((d) => {
        const days = stageDays(d, openStages, now).get(stage);
        return days === undefined ? [] : [{ ...dealRow(d), days: round1(days) }];
      });
      rows.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
      return { kind: "deal", key, title: `Deals that spent time in ${label(stage)}`, rows };
    }
    case "deals":
      return { kind: "deal", key, title: "Deals opened", rows: byValue(deals.map(dealRow)) };
    case "won":
    case "lost": {
      const stage = kind === "won" ? WON_STAGE : LOST_STAGE;
      const rows = deals.filter((d) => d.stage === stage).map(dealRow);
      return {
        kind: "deal",
        key,
        title: kind === "won" ? "Deals won" : "Deals lost",
        rows: byValue(rows),
      };
    }
    case "reason": {
      const rows = deals
        .filter((d) => d.stage === LOST_STAGE && reasonOf(d.lostReason) === arg)
        .map(dealRow);
      return { kind: "deal", key, title: `Deals lost: ${arg}`, rows: byValue(rows) };
    }
    case "leads":
    case "converted":
    case "touched":
    case "untouched": {
      const all = counted(leads);
      const pick = {
        leads: () => all,
        converted: () => all.filter((l) => l.convertedOpportunityId),
        touched: () => all.filter((l) => l.firstTouchAt),
        untouched: () => all.filter((l) => !l.firstTouchAt),
      }[kind];
      const title = {
        leads: "Leads that came in",
        converted: "Leads that became a deal",
        touched: "Leads touched, slowest first",
        untouched: "Leads not touched yet",
      }[kind];
      const rows = pick().map((l) => {
        const h = hoursToTouch(l);
        return {
          id: l.id,
          company: l.company,
          status: l.status,
          ...(h === null ? {} : { hours: round1(h) }),
        };
      });
      rows.sort((a, b) => (b.hours ?? 0) - (a.hours ?? 0) || a.company.localeCompare(b.company));
      return { kind: "lead", key, title, rows };
    }
    default:
      return null;
  }
}

function splitKey(key: string): [string, string | undefined] {
  const i = key.indexOf(":");
  return i < 0 ? [key, undefined] : [key.slice(0, i), key.slice(i + 1)];
}

/** "3.5 days", "1 day", or a dash. */
export function formatDays(days: number | null): string {
  if (days === null) return "-";
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** "45 min", "6 h", "2.5 days", or a dash. */
export function formatHours(hours: number | null): string {
  if (hours === null) return "-";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${round1(hours)} h`;
  return formatDays(round1(hours / 24));
}
