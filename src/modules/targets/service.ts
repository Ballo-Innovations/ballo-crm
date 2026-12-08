// targets module - pure rules (E17-03): periods, attainment, gap, coverage and on-track status.
// The forecast definitions (closed, commit, best case) are the dashboards spec's.

import type { Grade } from "@prisma/client";

import { COMMIT_GRADES } from "@/modules/dashboards/service";
import { isOpenStage } from "@/modules/pipeline/service";
import { type StageKey, WON_STAGE } from "@/modules/pipeline/types";

import type { Period, RepFigures, TargetFigures, TargetStatus } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthPeriod(year: number, month: number): Period {
  const start = new Date(Date.UTC(year, month, 1));
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth();
  return {
    kind: "MONTH",
    key: `${y}-${String(m + 1).padStart(2, "0")}`,
    label: `${MONTHS[m]} ${y}`,
    start,
    end: new Date(Date.UTC(y, m + 1, 1)),
  };
}

export function quarterPeriod(year: number, quarter: number): Period {
  const start = new Date(Date.UTC(year, quarter * 3, 1));
  const y = start.getUTCFullYear();
  const q = Math.floor(start.getUTCMonth() / 3);
  return {
    kind: "QUARTER",
    key: `${y}-Q${q + 1}`,
    label: `Q${q + 1} ${y}`,
    start,
    end: new Date(Date.UTC(y, q * 3 + 3, 1)),
  };
}

/** "2031-03" or "2031-Q1" as a period; anything else is null. */
export function parsePeriod(key: string | null | undefined): Period | null {
  const m = key?.match(/^(\d{4})-(?:(0[1-9]|1[0-2])|Q([1-4]))$/);
  if (!m) return null;
  const year = Number(m[1]);
  return m[2] ? monthPeriod(year, Number(m[2]) - 1) : quarterPeriod(year, Number(m[3]) - 1);
}

/** The periods offered: last, this and next quarter, then last, this and next month. */
export function periodOptions(now: Date): Period[] {
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth();
  const q = Math.floor(mo / 3);
  return [
    quarterPeriod(y, q),
    quarterPeriod(y, q + 1),
    quarterPeriod(y, q - 1),
    monthPeriod(y, mo),
    monthPeriod(y, mo + 1),
    monthPeriod(y, mo - 1),
  ];
}

/** The period asked for, or this quarter. */
export function pickPeriod(key: string | null | undefined, now: Date): Period {
  return parsePeriod(key) ?? periodOptions(now)[0]!;
}

export type TargetDeal = {
  ownerId: string;
  stage: StageKey;
  grade: Grade;
  amount: number;
  weightedValue: number;
  closeDate: Date;
};

/** Closed, commit and best case for deals closing in the period (dashboards spec). */
export function figuresFor(deals: readonly TargetDeal[], period: Period): RepFigures {
  const out: RepFigures = { closed: 0, commit: 0, best: 0 };
  for (const d of deals) {
    if (d.closeDate < period.start || d.closeDate >= period.end) continue;
    if (d.stage === WON_STAGE) out.closed += d.amount;
    if (isOpenStage(d.stage)) {
      out.best += d.weightedValue;
      if (COMMIT_GRADES.includes(d.grade)) out.commit += d.weightedValue;
    }
  }
  return out;
}

export function attainment(closed: number, target: number | null): number | null {
  return target === null || target <= 0 ? null : closed / target;
}

export function gapToTarget(closed: number, target: number | null): number | null {
  return target === null ? null : Math.max(0, target - closed);
}

/** Open weighted value over what is left to close; null with nothing left or no target. */
export function coverage(best: number, gap: number | null): number | null {
  return gap === null || gap === 0 ? null : best / gap;
}

/** The on-track rule (see TargetStatus). A zero target is hit. */
export function targetStatus(f: RepFigures, target: number | null): TargetStatus {
  if (target === null) return "NO_TARGET";
  if (f.closed >= target) return "HIT";
  if (f.closed + f.commit >= target) return "ON_TRACK";
  if (f.closed + f.best >= target) return "AT_RISK";
  return "BEHIND";
}

export function withTarget(f: RepFigures, target: number | null): TargetFigures {
  const gap = gapToTarget(f.closed, target);
  return {
    ...f,
    target,
    attainment: attainment(f.closed, target),
    gap,
    coverage: coverage(f.best, gap),
    status: targetStatus(f, target),
  };
}

/** The team line: every rep added up; the target counts only the targets that are set. */
export function totalOf(rows: readonly TargetFigures[]): TargetFigures {
  const sum = (f: (r: TargetFigures) => number) => rows.reduce((n, r) => n + f(r), 0);
  const set = rows.filter((r) => r.target !== null);
  const figures = {
    closed: sum((r) => r.closed),
    commit: sum((r) => r.commit),
    best: sum((r) => r.best),
  };
  return withTarget(figures, set.length ? set.reduce((n, r) => n + r.target!, 0) : null);
}

/** "125%", or a dash. Coverage reads "2.4x". */
export function formatAttainment(a: number | null): string {
  return a === null ? "-" : `${Math.round(a * 100)}%`;
}
export function formatCoverage(c: number | null): string {
  return c === null ? "-" : `${c.toFixed(1)}x`;
}

/**
 * Team rows for the Forecast's targets (E18-02): each team's figures are the sum of its people's
 * rows, counting the teams nested below it, against the team's own target for the period.
 */
export function teamTargetRows(
  teams: readonly { id: string; name: string; depth: number; parentTeamId: string | null }[],
  peopleOf: ReadonlyMap<string, readonly string[]>,
  rows: readonly { userId: string; closed: number; commit: number; best: number }[],
  teamTargets: ReadonlyMap<string, number>,
): (TargetFigures & { teamId: string; name: string; depth: number; people: number })[] {
  const byUser = new Map(rows.map((r) => [r.userId, r]));
  return teams.map((t) => {
    const people = [...new Set(peopleOf.get(t.id) ?? [])];
    const f: RepFigures = { closed: 0, commit: 0, best: 0 };
    for (const id of people) {
      const r = byUser.get(id);
      if (!r) continue;
      f.closed += r.closed;
      f.commit += r.commit;
      f.best += r.best;
    }
    return {
      teamId: t.id,
      name: t.name,
      depth: t.depth,
      people: people.length,
      ...withTarget(f, teamTargets.get(t.id) ?? null),
    };
  });
}
