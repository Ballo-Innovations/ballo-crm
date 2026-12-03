// snapshots module - pure rules (E17-04): the weekly slot, the diff between two snapshots as a
// waterfall, and forecast accuracy for a closed period.

import { Stage } from "@prisma/client";

import { OPEN_STAGES } from "@/modules/pipeline/types";

import {
  CHANGE_ORDER,
  type ChangeKind,
  type ChangedDeal,
  type SnapDeal,
  type SnapshotDiff,
} from "./types";

const OPEN: readonly Stage[] = OPEN_STAGES;
const inPeriod = (d: Date, p: { start: Date; end: Date }) => d >= p.start && d < p.end;

/** Monday 00:00 UTC of the week a moment falls in: the weekly job takes one snapshot a week. */
export function weekStart(now: Date): Date {
  const day = (now.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day));
}

/**
 * The weekly job runs when no snapshot was taken since this week's Monday, so running it again
 * that week does nothing; one a manager took by hand that week counts.
 */
export function weeklyDue(now: Date, last: Date | null): boolean {
  return last === null || last < weekStart(now);
}

/** A period's commit forecast counts as taken at its start when taken in its first 14 days. */
export const START_WINDOW_DAYS = 14;

/** A deal's value to the period's open pipeline: its amount when open and closing in the period. */
export function openValue(d: SnapDeal | undefined, period: { start: Date; end: Date }): number {
  return d && OPEN.includes(d.stage) && inPeriod(d.closeDate, period) ? d.amount : 0;
}

/**
 * What changed between two snapshots for one period. Every deal lands in at most one bar, so the
 * old total plus the bars is exactly the new total:
 * - not in the old one: ADDED (when it counts now);
 * - not in the new one: REMOVED;
 * - won or lost since: WON or LOST, by what it was worth before;
 * - left the period by its close date: PUSHED_OUT; came into it: PULLED_IN;
 * - otherwise any difference is AMOUNT_UP or AMOUNT_DOWN.
 * A stage move that keeps the deal open is listed apart; it does not change the total.
 */
export function diffSnapshots(
  before: readonly SnapDeal[],
  after: readonly SnapDeal[],
  period: { start: Date; end: Date },
): SnapshotDiff {
  const old = new Map(before.map((d) => [d.opportunityId, d]));
  const now = new Map(after.map((d) => [d.opportunityId, d]));
  const buckets = new Map<ChangeKind, ChangedDeal[]>(CHANGE_ORDER.map((k) => [k, []]));
  const moved: ChangedDeal[] = [];

  for (const id of new Set([...old.keys(), ...now.keys()])) {
    const a = old.get(id);
    const b = now.get(id);
    const va = openValue(a, period);
    const vb = openValue(b, period);
    const row: ChangedDeal = {
      opportunityId: id,
      name: (b ?? a)!.name,
      delta: vb - va,
      fromStage: a?.stage ?? null,
      toStage: b?.stage ?? null,
      fromCloseDate: a?.closeDate ?? null,
      toCloseDate: b?.closeDate ?? null,
    };
    let kind: ChangeKind | null = null;
    if (!a) kind = vb > 0 ? "ADDED" : null;
    else if (!b) kind = va > 0 ? "REMOVED" : null;
    else if (b.stage === Stage.CLOSED_WON && OPEN.includes(a.stage)) kind = va > 0 ? "WON" : null;
    else if (b.stage === Stage.CLOSED_LOST && OPEN.includes(a.stage)) kind = va > 0 ? "LOST" : null;
    else if (va > 0 && vb === 0) kind = "PUSHED_OUT";
    else if (va === 0 && vb > 0) kind = "PULLED_IN";
    else if (vb > va) kind = "AMOUNT_UP";
    else if (vb < va) kind = "AMOUNT_DOWN";
    if (kind) buckets.get(kind)!.push(row);
    if (a && b && a.stage !== b.stage && OPEN.includes(a.stage) && OPEN.includes(b.stage)) {
      moved.push(row);
    }
  }

  const from = before.reduce((n, d) => n + openValue(d, period), 0);
  const to = after.reduce((n, d) => n + openValue(d, period), 0);
  const bars = CHANGE_ORDER.map((kind) => {
    const deals = buckets.get(kind)!.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
    return { kind, total: deals.reduce((n, d) => n + d.delta, 0), deals };
  });
  return { from, to, bars, moved };
}

/** Closed over the commit forecast; null for a zero commit (nothing was forecast). */
export function forecastAccuracy(closed: number, commit: number): number | null {
  return commit > 0 ? closed / commit : null;
}

/** "Mon, 3 Mar 2031, 09:00" in Lusaka time, for the snapshot picker. */
export function snapshotLabel(takenAt: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lusaka",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(takenAt);
}
