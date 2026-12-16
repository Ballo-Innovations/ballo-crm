import { describe, expect, it } from "vitest";

import { keyAccountPlansDemo } from "./seed-key-accounts";

// The key accounts page's demo (page review, 16 Dec 2026): plans with progress, overdue tasks
// and one plan all done, dated from the seed day.
const TODAY = new Date("2026-12-16T00:00:00Z");
const NAMES = ["Alpha Mills", "Bravo Bank", "Chisamba Farms", "Delta Logistics", "Echo Telecom"];

describe("keyAccountPlansDemo", () => {
  it("plans the first four key accounts", () => {
    expect(keyAccountPlansDemo(NAMES, TODAY).map((p) => p.account)).toEqual(NAMES.slice(0, 4));
    expect(keyAccountPlansDemo(NAMES.slice(0, 2), TODAY)).toHaveLength(2);
    expect(keyAccountPlansDemo([], TODAY)).toEqual([]);
  });

  it("has overdue tasks on the first and fourth plans and the third all done", () => {
    const [first, second, third, fourth] = keyAccountPlansDemo(NAMES, TODAY);
    const overdue = (p: typeof first) =>
      p!.playbook.filter((t) => !t.done && t.dueDate !== null && t.dueDate < "2026-12-16");
    expect(overdue(first).map((t) => t.dueDate)).toEqual(["2026-12-11"]);
    expect(overdue(second)).toEqual([]);
    expect(third!.playbook.every((t) => t.done)).toBe(true);
    expect(overdue(fourth).map((t) => t.dueDate)).toEqual(["2026-12-14"]);
    expect(fourth!.playbook.some((t) => t.dueDate === null)).toBe(true);
  });

  it("writes objectives and strategy on every plan", () => {
    for (const p of keyAccountPlansDemo(NAMES, TODAY)) {
      expect(p.objectives.length).toBeGreaterThan(10);
      expect(p.strategy.length).toBeGreaterThan(10);
      expect(p.playbook.length).toBeGreaterThan(0);
    }
  });
});
