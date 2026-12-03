import type { Grade, Role } from "@prisma/client";

import type { DefaultStage as Stage } from "@/modules/pipeline/types";
import { describe, expect, it } from "vitest";

import { focusLimit, focusReason, rankFocus, urgencyFor, type FocusDeal } from "./service";

// E4-06: the Focus List. Recommender spec, "Opportunity ranking":
//   priority = weightedValue x urgency
//   urgency = 1.5 if close date < 30d, 1.2 if stale > 14d (needs rescue), else 1.0
//   top 5 per rep, top 10 for managers

const NOW = new Date("2026-11-20T08:00:00Z");
const DAY = 86_400_000;
const inDays = (n: number) => new Date(NOW.getTime() + n * DAY);
const deal = (over: Partial<FocusDeal> & { id: string }): FocusDeal => ({
  name: `Deal ${over.id}`,
  account: "Zambezi Commercial Bank",
  owner: "Mutale Banda",
  stage: "NEGOTIATE" as Stage,
  grade: "GOLD" as Grade,
  score: 58,
  amount: 1_000_000_00,
  weightedValue: 500_000_00,
  closeDate: inDays(90),
  lastActivityAt: inDays(-2),
  nextBestActions: ["Add a technical stakeholder"],
  ...over,
});

describe("urgencyFor", () => {
  it.each<[string, number, number, number, string]>([
    ["closes in 10 days", 10, 2, 1.5, "CLOSING_SOON"],
    ["closes in 29 days", 29, 2, 1.5, "CLOSING_SOON"],
    ["closes in exactly 30 days: not under 30", 30, 2, 1, "NONE"],
    ["already overdue", -3, 2, 1.5, "CLOSING_SOON"],
    ["quiet 15 days", 90, 15, 1.2, "NEEDS_RESCUE"],
    ["quiet exactly 14 days: not over 14", 90, 14, 1, "NONE"],
    ["closing soon and quiet: the higher one", 10, 20, 1.5, "CLOSING_SOON"],
    ["neither", 90, 2, 1, "NONE"],
  ])("%s", (_name, closeIn, quietFor, factor, kind) => {
    const u = urgencyFor({ closeDate: inDays(closeIn), lastActivityAt: inDays(-quietFor) }, NOW);
    expect(u.factor).toBe(factor);
    expect(u.kind).toBe(kind);
  });

  it("labels the chip", () => {
    expect(urgencyFor({ closeDate: inDays(10), lastActivityAt: NOW }, NOW).label).toBe(
      "Closes in 10 days",
    );
    expect(urgencyFor({ closeDate: inDays(-3), lastActivityAt: NOW }, NOW).label).toBe(
      "3 days overdue",
    );
    expect(urgencyFor({ closeDate: inDays(90), lastActivityAt: inDays(-18) }, NOW).label).toBe(
      "Quiet 18 days",
    );
    expect(urgencyFor({ closeDate: inDays(90), lastActivityAt: NOW }, NOW).label).toBeNull();
  });
});

describe("rankFocus: priority = weightedValue x urgency", () => {
  it("orders by priority, so an urgent smaller deal can outrank a bigger calm one", () => {
    const ranked = rankFocus(
      [
        deal({ id: "calm", weightedValue: 1_000_00 }),
        deal({ id: "closing", weightedValue: 900_00, closeDate: inDays(10) }), // x1.5 = 1350
        deal({ id: "rescue", weightedValue: 950_00, lastActivityAt: inDays(-20) }), // x1.2 = 1140
      ],
      NOW,
      10,
    );
    expect(ranked.map((r) => r.id)).toEqual(["closing", "rescue", "calm"]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(ranked.map((r) => r.priority)).toEqual([1_350_00, 1_140_00, 1_000_00]);
  });

  it("keeps only the top N", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      deal({ id: `d${i}`, weightedValue: (i + 1) * 100_00 }),
    );
    expect(rankFocus(many, NOW, 5).map((r) => r.id)).toEqual(["d11", "d10", "d9", "d8", "d7"]);
    expect(rankFocus(many, NOW, 10)).toHaveLength(10);
    expect(rankFocus([], NOW, 5)).toEqual([]);
  });

  it("breaks ties by weighted value, then by name, so the order never flickers", () => {
    const ranked = rankFocus(
      [
        deal({ id: "b", name: "Beta", weightedValue: 600_00, closeDate: inDays(10) }), // 900
        deal({ id: "a", name: "Alpha", weightedValue: 900_00 }), // 900
        deal({ id: "c", name: "Aardvark", weightedValue: 900_00 }), // 900
      ],
      NOW,
      10,
    );
    expect(ranked.map((r) => r.id)).toEqual(["c", "a", "b"]);
  });

  it("carries the chip and a one-line reason on each row", () => {
    const [row] = rankFocus([deal({ id: "x", closeDate: inDays(12) })], NOW, 5);
    expect(row!.urgency).toMatchObject({ kind: "CLOSING_SOON", label: "Closes in 12 days" });
    expect(row!.reason).toBe("Closes in 12 days. Next: add a technical stakeholder.");
  });
});

describe("focusLimit: top 5 for a rep, top 10 for managers", () => {
  it.each<[Role, number]>([
    ["REP", 5],
    ["MANAGER", 10],
    ["ADMIN", 10],
    ["MARKETING", 10],
    ["READONLY", 10],
  ])("%s sees %i", (role, n) => {
    expect(focusLimit(role)).toBe(n);
  });
});

describe("focusReason: the template one-liner (the fallback when there is no AI text, E5-04)", () => {
  it("a deal closing soon says when and what to do next", () => {
    expect(focusReason(deal({ id: "x", closeDate: inDays(12) }), NOW)).toBe(
      "Closes in 12 days. Next: add a technical stakeholder.",
    );
  });

  it("a quiet deal says how long and that it needs rescue", () => {
    expect(
      focusReason(
        deal({
          id: "x",
          lastActivityAt: inDays(-18),
          nextBestActions: ["Log a call or meeting this week"],
        }),
        NOW,
      ),
    ).toBe("Quiet for 18 days, needs rescue. Next: log a call or meeting this week.");
  });

  it("a calm deal says why it is on the list", () => {
    expect(focusReason(deal({ id: "x" }), NOW)).toBe(
      "Gold deal in Negotiate, K500K weighted. Next: add a technical stakeholder.",
    );
  });

  it("leaves out the next step when nothing holds the deal back", () => {
    expect(focusReason(deal({ id: "x", nextBestActions: [] }), NOW)).toBe(
      "Gold deal in Negotiate, K500K weighted.",
    );
  });
});
