import { describe, expect, it } from "vitest";

import {
  canMoveCase,
  caseHold,
  nextStatuses,
  openBySeverity,
  openCasesLabel,
  resolvedAtFor,
} from "./service";

// E19-05: case moves, the hold rule and the open counts.
const NOW = new Date("2026-12-03T09:00:00Z");
const at = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

describe("moves", () => {
  it("open and pending go either way or to resolved; resolved only reopens; staying is no move", () => {
    expect(canMoveCase("OPEN", "PENDING")).toBe(true);
    expect(canMoveCase("OPEN", "RESOLVED")).toBe(true);
    expect(canMoveCase("PENDING", "OPEN")).toBe(true);
    expect(canMoveCase("PENDING", "RESOLVED")).toBe(true);
    expect(canMoveCase("RESOLVED", "OPEN")).toBe(true);
    expect(canMoveCase("RESOLVED", "PENDING")).toBe(false);
    expect(canMoveCase("OPEN", "OPEN")).toBe(false);
    expect(nextStatuses("RESOLVED")).toEqual(["OPEN"]);
  });

  it("resolving stamps the time; any other move clears it", () => {
    expect(resolvedAtFor("RESOLVED", NOW)).toBe(NOW);
    expect(resolvedAtFor("OPEN", NOW)).toBeNull();
    expect(resolvedAtFor("PENDING", NOW)).toBeNull();
  });
});

describe("Hold: open case", () => {
  const c = (
    id: string,
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
    status: "OPEN" | "PENDING" | "RESOLVED",
    days: number,
  ) => ({
    id,
    subject: `Case ${id}`,
    severity,
    status,
    openedAt: at(days),
  });

  it("no open High or Critical case, no hold", () => {
    expect(caseHold([])).toBeNull();
    expect(caseHold([c("a", "MEDIUM", "OPEN", 1), c("b", "CRITICAL", "RESOLVED", 3)])).toBeNull();
  });

  it("names the most severe, then oldest, open case and how many more", () => {
    const hold = caseHold([
      c("h1", "HIGH", "OPEN", 10),
      c("c1", "CRITICAL", "PENDING", 2),
      c("c2", "CRITICAL", "OPEN", 1),
    ]);
    expect(hold).toEqual({
      label: "Hold: open case",
      caseId: "c1",
      why: 'A critical case is open: "Case c1", and 2 more. Resolve it before offering more.',
    });
    expect(caseHold([c("h1", "HIGH", "OPEN", 1)])?.why).toBe(
      'A high case is open: "Case h1". Resolve it before offering more.',
    );
  });
});

describe("open counts", () => {
  it("counts cases not resolved, most severe first, leaving out none", () => {
    const counts = openBySeverity([
      { severity: "LOW", status: "OPEN" },
      { severity: "CRITICAL", status: "PENDING" },
      { severity: "LOW", status: "OPEN" },
      { severity: "HIGH", status: "RESOLVED" },
    ]);
    expect(counts).toEqual([
      { severity: "CRITICAL", count: 1 },
      { severity: "LOW", count: 2 },
    ]);
    expect(openCasesLabel(counts)).toBe("1 critical, 2 low");
    expect(openCasesLabel([])).toBe("No open cases");
  });
});
