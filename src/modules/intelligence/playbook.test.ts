import { describe, expect, it } from "vitest";

import { playbookFromGaps, PLAYBOOK_DUE_DAYS } from "./service";

// E3-05: playbook tasks are generated from the gaps in a deal's grade: the scoring
// explanation's nextBestActions (for example "Add a technical stakeholder").

const TODAY = new Date("2026-11-20T08:00:00Z");
const deals = [
  {
    name: "Kafue Bank - DRaaS",
    nextBestActions: ["Add a technical stakeholder", "Confirm budget owner"],
  },
  { name: "Kafue Bank - Fibre", nextBestActions: ["Add a technical stakeholder"] },
];

describe("playbookFromGaps", () => {
  it("makes one task per next best action per deal, due in a week, not done", () => {
    const out = playbookFromGaps(deals, [], TODAY);
    expect(PLAYBOOK_DUE_DAYS).toBe(7);
    expect(out.playbook).toEqual([
      {
        task: "Add a technical stakeholder (Kafue Bank - DRaaS)",
        done: false,
        dueDate: "2026-11-27",
      },
      { task: "Confirm budget owner (Kafue Bank - DRaaS)", done: false, dueDate: "2026-11-27" },
      {
        task: "Add a technical stakeholder (Kafue Bank - Fibre)",
        done: false,
        dueDate: "2026-11-27",
      },
    ]);
    expect(out.added).toBe(3);
  });

  it("keeps the tasks already there, in place, with their done state and dates", () => {
    const existing = [
      { task: "Book a DC tour", done: true, dueDate: null },
      { task: "Confirm budget owner (Kafue Bank - DRaaS)", done: true, dueDate: "2026-11-01" },
    ];
    const out = playbookFromGaps(deals, existing, TODAY);
    expect(out.playbook.slice(0, 2)).toEqual(existing);
    expect(out.playbook.map((t) => t.task)).toEqual([
      "Book a DC tour",
      "Confirm budget owner (Kafue Bank - DRaaS)",
      "Add a technical stakeholder (Kafue Bank - DRaaS)",
      "Add a technical stakeholder (Kafue Bank - Fibre)",
    ]);
    expect(out.added).toBe(2);
  });

  it("adds nothing the second time", () => {
    const first = playbookFromGaps(deals, [], TODAY);
    const second = playbookFromGaps(deals, first.playbook, TODAY);
    expect(second.added).toBe(0);
    expect(second.playbook).toEqual(first.playbook);
  });

  it("matches an existing task whatever its capitals or spacing", () => {
    const out = playbookFromGaps(
      [deals[1]!],
      [{ task: "  add a technical stakeholder (kafue bank - fibre) ", done: false, dueDate: null }],
      TODAY,
    );
    expect(out.added).toBe(0);
  });

  it("is unchanged when no deal has a gap", () => {
    const existing = [{ task: "Book a DC tour", done: false, dueDate: null }];
    expect(
      playbookFromGaps([{ name: "Perfect deal", nextBestActions: [] }], existing, TODAY),
    ).toEqual({
      playbook: existing,
      added: 0,
    });
    expect(playbookFromGaps([], [], TODAY)).toEqual({ playbook: [], added: 0 });
  });
});
