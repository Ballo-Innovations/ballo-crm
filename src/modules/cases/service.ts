import type { CaseSeverity, CaseStatus } from "@prisma/client";

import { SEVERITIES, SEVERITY_LABEL, type CaseHold, type SeverityCount } from "./types";

/**
 * Where a case may go from where it is: open and pending go either way or to resolved, and a
 * resolved case can be reopened. Staying put is not a move.
 */
const MOVES: Record<CaseStatus, readonly CaseStatus[]> = {
  OPEN: ["PENDING", "RESOLVED"],
  PENDING: ["OPEN", "RESOLVED"],
  RESOLVED: ["OPEN"],
};

export function canMoveCase(from: CaseStatus, to: CaseStatus): boolean {
  return MOVES[from].includes(to);
}

/** The moves a case offers from where it is, in the order they are shown. */
export function nextStatuses(from: CaseStatus): readonly CaseStatus[] {
  return MOVES[from];
}

/** Resolving stamps the time; reopening or pending clears it. */
export function resolvedAtFor(to: CaseStatus, now: Date): Date | null {
  return to === "RESOLVED" ? now : null;
}

/** Severities that hold upsell while a case is open. */
export const HOLDING: ReadonlySet<CaseSeverity> = new Set(["HIGH", "CRITICAL"]);

type OpenCase = {
  id: string;
  subject: string;
  severity: CaseSeverity;
  status: CaseStatus;
  openedAt: Date;
};

const isOpen = (c: { status: CaseStatus }) => c.status !== "RESOLVED";

/**
 * Hold: open case. An account with an open High or Critical case should not be sold to until
 * it is sorted out. The reason names the most severe, then oldest, such case.
 */
export function caseHold(cases: readonly OpenCase[]): CaseHold | null {
  const holding = cases
    .filter((c) => isOpen(c) && HOLDING.has(c.severity))
    .sort(
      (a, b) =>
        SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
        a.openedAt.getTime() - b.openedAt.getTime(),
    );
  const first = holding[0];
  if (!first) return null;
  const more = holding.length - 1;
  return {
    label: "Hold: open case",
    caseId: first.id,
    why: `A ${SEVERITY_LABEL[first.severity].toLowerCase()} case is open: "${first.subject}"${
      more ? `, and ${more} more` : ""
    }. Resolve it before offering more.`,
  };
}

/** Open (not resolved) cases by severity, most severe first, leaving out severities with none. */
export function openBySeverity(
  cases: readonly { severity: CaseSeverity; status: CaseStatus }[],
): SeverityCount[] {
  return SEVERITIES.map((severity) => ({
    severity,
    count: cases.filter((c) => isOpen(c) && c.severity === severity).length,
  })).filter((s) => s.count > 0);
}

/** "2 critical, 1 low", or "No open cases". */
export function openCasesLabel(counts: readonly SeverityCount[]): string {
  if (!counts.length) return "No open cases";
  return counts.map((c) => `${c.count} ${SEVERITY_LABEL[c.severity].toLowerCase()}`).join(", ");
}
