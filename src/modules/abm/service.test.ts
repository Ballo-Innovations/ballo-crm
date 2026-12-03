import { describe, expect, it } from "vitest";

import {
  abmParamsToQuery,
  EMPTY_PLAN_TEXT,
  planText,
  annualRecurringRevenue,
  COMMITTEE_ROLE_WEIGHT,
  committeeCoverage,
  filterStrategic,
  groupByRole,
  isStrategicTier,
  mapRoles,
  openPipeline,
  parseAbmParams,
  parsePlaybook,
  sortStrategic,
  toggleAbmSort,
  toMemberView,
  toStrategicRow,
  playbookProgress,
  togglePlaybookTask,
} from "./service";
import { DEFAULT_SECTORS } from "@/modules/sectors/types";

import type { CommitteeMemberView, StrategicRow } from "./types";

// E3-03: the ABM tab lists only Tier 1 and Tier 2 accounts with sector, tier, owner, ARR,
// engagement score and open pipeline; sortable and searchable.

const STANDARD = new Map(DEFAULT_SECTORS.map((s) => [s.key, s.name]));

const row = (over: Partial<StrategicRow>): StrategicRow => ({
  id: "a",
  name: "Zambezi Commercial Bank",
  city: "Lusaka",
  sector: "BANKING",
  sectorName: STANDARD.get(over.sector ?? "BANKING") ?? "",
  tier: "TIER1",
  owner: "Mutale Banda",
  engagementScore: 50,
  arr: 0,
  pipeline: 0,
  ...over,
});

describe("isStrategicTier", () => {
  it("is true for Tier 1 and Tier 2 only", () => {
    expect(isStrategicTier("TIER1")).toBe(true);
    expect(isStrategicTier("TIER2")).toBe(true);
    expect(isStrategicTier("TIER3")).toBe(false);
  });
});

describe("annualRecurringRevenue", () => {
  it("sums active subscriptions only", () => {
    expect(
      annualRecurringRevenue([
        { annualValue: 100_00, active: true },
        { annualValue: 250_00, active: true },
        { annualValue: 999_00, active: false },
      ]),
    ).toBe(350_00);
  });

  it("is 0 with no subscriptions", () => {
    expect(annualRecurringRevenue([])).toBe(0);
  });
});

describe("openPipeline", () => {
  it("sums deals not yet won or lost", () => {
    expect(
      openPipeline([
        { amount: 100_00, stage: "QUALIFY" },
        { amount: 200_00, stage: "NEGOTIATE" },
        { amount: 400_00, stage: "CLOSED_WON" },
        { amount: 800_00, stage: "CLOSED_LOST" },
      ]),
    ).toBe(300_00);
  });
});

describe("toStrategicRow", () => {
  it("maps the account with ARR and open pipeline", () => {
    expect(
      toStrategicRow({
        id: "a1",
        name: "ZedMobile",
        city: null,
        sector: "TELECOMS",
        sectorOption: { name: "Telecoms" },
        tier: "TIER2",
        engagementScore: 61,
        owner: { name: "Chanda Mwila" },
        subscriptions: [
          { annualValue: 5_000_00, active: true },
          { annualValue: 1_000_00, active: false },
        ],
        opportunities: [
          { amount: 2_000_00, stage: "PROPOSE" },
          { amount: 9_000_00, stage: "CLOSED_WON" },
        ],
      }),
    ).toEqual({
      id: "a1",
      name: "ZedMobile",
      city: null,
      sector: "TELECOMS",
      sectorName: "Telecoms",
      tier: "TIER2",
      owner: "Chanda Mwila",
      engagementScore: 61,
      arr: 5_000_00,
      pipeline: 2_000_00,
    });
  });
});

describe("filterStrategic", () => {
  const rows = [
    row({ id: "1", name: "Zambezi Commercial Bank", tier: "TIER1" }),
    row({ id: "2", name: "Ministry of Health", sector: "GOVERNMENT", tier: "TIER2", city: null }),
    row({ id: "3", name: "Hope Zambia", sector: "NGO", tier: "TIER3" }),
  ];

  it("never returns a Tier 3 account", () => {
    expect(filterStrategic(rows, { q: "", tier: [] }).map((r) => r.id)).toEqual(["1", "2"]);
    expect(filterStrategic(rows, { q: "zambia", tier: [] })).toEqual([]);
  });

  it("searches name, city, sector and owner, every word, any case", () => {
    expect(filterStrategic(rows, { q: "ZAMBEZI lusaka", tier: [] }).map((r) => r.id)).toEqual([
      "1",
    ]);
    expect(filterStrategic(rows, { q: "government", tier: [] }).map((r) => r.id)).toEqual(["2"]);
    expect(filterStrategic(rows, { q: "mutale", tier: [] })).toHaveLength(2);
  });

  it("narrows to the picked tier", () => {
    expect(filterStrategic(rows, { q: "", tier: ["TIER2"] }).map((r) => r.id)).toEqual(["2"]);
  });
});

describe("sortStrategic", () => {
  const rows = [
    row({ id: "b", name: "Beta", arr: 300, pipeline: 10, engagementScore: 5, tier: "TIER2" }),
    row({ id: "a", name: "Alpha", arr: 100, pipeline: 30, engagementScore: 9, owner: "Zed" }),
    row({ id: "c", name: "Gamma", arr: 300, pipeline: 20, engagementScore: 7, sector: "MINING" }),
  ];
  const ids = (r: StrategicRow[]) => r.map((x) => x.id);

  it("sorts by each column both ways, ties by name", () => {
    expect(ids(sortStrategic(rows, "arr", "desc"))).toEqual(["b", "c", "a"]);
    expect(ids(sortStrategic(rows, "arr", "asc"))).toEqual(["a", "b", "c"]);
    expect(ids(sortStrategic(rows, "pipeline", "desc"))).toEqual(["a", "c", "b"]);
    expect(ids(sortStrategic(rows, "engagement", "asc"))).toEqual(["b", "c", "a"]);
    expect(ids(sortStrategic(rows, "name", "asc"))).toEqual(["a", "b", "c"]);
    expect(ids(sortStrategic(rows, "tier", "asc"))).toEqual(["a", "c", "b"]);
    expect(ids(sortStrategic(rows, "sector", "asc"))).toEqual(["a", "b", "c"]);
    expect(ids(sortStrategic(rows, "owner", "desc"))).toEqual(["a", "b", "c"]);
  });

  it("does not change the input", () => {
    const copy = [...rows];
    sortStrategic(rows, "name", "desc");
    expect(rows).toEqual(copy);
  });
});

describe("parseAbmParams / abmParamsToQuery", () => {
  it("defaults to ARR highest first", () => {
    expect(parseAbmParams({})).toEqual({ q: "", tier: [], sort: "arr", dir: "desc" });
    expect(abmParamsToQuery(parseAbmParams({}))).toEqual({ tab: "abm" });
  });

  it("reads search, tiers and sort, dropping unknown and Tier 3 values", () => {
    const p = parseAbmParams({ q: "  bank ", tier: ["TIER2,TIER3", "BOGUS"], sort: "name" });
    expect(p).toEqual({ q: "bank", tier: ["TIER2"], sort: "name", dir: "asc" });
    expect(abmParamsToQuery(p)).toEqual({ tab: "abm", q: "bank", tier: "TIER2", sort: "name" });
    expect(parseAbmParams({ sort: "-pipeline" })).toMatchObject({ sort: "pipeline", dir: "desc" });
    expect(parseAbmParams({ sort: ["nope"] })).toMatchObject({ sort: "arr", dir: "desc" });
  });

  it("round-trips a descending non-default sort", () => {
    const q = abmParamsToQuery({ q: "", tier: [], sort: "engagement", dir: "desc" });
    expect(q.sort).toBe("-engagement");
  });
});

describe("toggleAbmSort", () => {
  it("flips the current column, starts numbers high and text A to Z", () => {
    expect(toggleAbmSort({ sort: "arr", dir: "desc" }, "arr")).toEqual({ sort: "arr", dir: "asc" });
    expect(toggleAbmSort({ sort: "arr", dir: "asc" }, "arr")).toEqual({ sort: "arr", dir: "desc" });
    expect(toggleAbmSort({ sort: "arr", dir: "desc" }, "name")).toEqual({
      sort: "name",
      dir: "asc",
    });
    expect(toggleAbmSort({ sort: "name", dir: "asc" }, "pipeline")).toEqual({
      sort: "pipeline",
      dir: "desc",
    });
  });
});

describe("parsePlaybook", () => {
  it("reads tasks and skips malformed entries", () => {
    expect(
      parsePlaybook([
        { task: " Book a DC tour ", done: true, dueDate: "2026-12-01" },
        { task: "Meet the CFO" },
        { task: "" },
        { done: true },
        null,
        "text",
      ]),
    ).toEqual([
      { task: "Book a DC tour", done: true, dueDate: "2026-12-01" },
      { task: "Meet the CFO", done: false, dueDate: null },
    ]);
  });

  it("is empty for anything that is not a list", () => {
    expect(parsePlaybook(null)).toEqual([]);
    expect(parsePlaybook({ task: "x" })).toEqual([]);
  });
});

describe("toMemberView", () => {
  it("shows the contact's name, title and stance with the committee role", () => {
    expect(
      toMemberView({
        id: "m1",
        contactId: "c1",
        role: "TECHNICAL_BUYER",
        engaged: true,
        contact: { firstName: "Ruth", lastName: "Phiri", title: "CTO", stance: "SKEPTIC" },
      }),
    ).toEqual({
      id: "m1",
      contactId: "c1",
      name: "Ruth Phiri",
      title: "CTO",
      stance: "SKEPTIC",
      role: "TECHNICAL_BUYER",
      engaged: true,
    });
  });
});

// E3-02: committee coverage feeds scoring (spec: EB 0.4, Champion 0.3, Technical 0.2,
// Procurement 0.1). The spec's worked example has coverage 0.7 (no Technical buyer).
describe("committeeCoverage", () => {
  it("is 0 for an empty committee", () => {
    expect(committeeCoverage([])).toBe(0);
  });

  it("is 0.7 for the worked example: economic buyer and champion, no technical buyer", () => {
    expect(committeeCoverage([{ role: "ECONOMIC_BUYER" }, { role: "CHAMPION" }])).toBe(0.7);
    // Feeds the score: 75 * (0.6 + 0.4 * 0.7) = 66 before engagement (spec: x 0.88).
    expect(
      0.6 + 0.4 * committeeCoverage([{ role: "ECONOMIC_BUYER" }, { role: "CHAMPION" }]),
    ).toBeCloseTo(0.88, 10);
  });

  it("weighs each scoring role per the spec", () => {
    expect(committeeCoverage([{ role: "ECONOMIC_BUYER" }])).toBe(0.4);
    expect(committeeCoverage([{ role: "CHAMPION" }])).toBe(0.3);
    expect(committeeCoverage([{ role: "TECHNICAL_BUYER" }])).toBe(0.2);
    expect(committeeCoverage([{ role: "PROCUREMENT" }])).toBe(0.1);
  });

  it("is 1 with all four scoring roles, and never more", () => {
    expect(
      committeeCoverage([
        { role: "ECONOMIC_BUYER" },
        { role: "CHAMPION" },
        { role: "TECHNICAL_BUYER" },
        { role: "PROCUREMENT" },
        { role: "BLOCKER" },
      ]),
    ).toBe(1);
  });

  it("counts a role once however many people hold it, and other roles add nothing", () => {
    expect(committeeCoverage([{ role: "CHAMPION" }, { role: "CHAMPION" }, { role: "USER" }])).toBe(
      0.3,
    );
    expect(committeeCoverage([{ role: "USER" }, { role: "INFLUENCER" }, { role: "BLOCKER" }])).toBe(
      0,
    );
    expect(Object.values(COMMITTEE_ROLE_WEIGHT).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
});

describe("mapRoles", () => {
  it("always shows the four weighted roles, then any other role someone holds", () => {
    expect(mapRoles([])).toEqual(["ECONOMIC_BUYER", "CHAMPION", "TECHNICAL_BUYER", "PROCUREMENT"]);
    expect(mapRoles([{ role: "BLOCKER" }, { role: "CHAMPION" }])).toEqual([
      "ECONOMIC_BUYER",
      "CHAMPION",
      "TECHNICAL_BUYER",
      "PROCUREMENT",
      "BLOCKER",
    ]);
  });
});

describe("groupByRole", () => {
  const m = (id: string, name: string, role: CommitteeMemberView["role"]): CommitteeMemberView => ({
    id,
    contactId: `c${id}`,
    name,
    title: null,
    stance: "NEUTRAL",
    role,
    engaged: false,
  });

  it("puts members under their role, in the order given, names A to Z", () => {
    const groups = groupByRole(
      [m("1", "Zed", "CHAMPION"), m("2", "Ann", "CHAMPION"), m("3", "Bo", "BLOCKER")],
      ["ECONOMIC_BUYER", "CHAMPION", "BLOCKER"],
    );
    expect(groups.map((g) => [g.role, g.members.map((x) => x.name)])).toEqual([
      ["ECONOMIC_BUYER", []],
      ["CHAMPION", ["Ann", "Zed"]],
      ["BLOCKER", ["Bo"]],
    ]);
  });
});

// E3-04: playbook tasks toggle and persist; a toggle never lands on a task the user did not see.
describe("togglePlaybookTask", () => {
  const playbook = [
    { task: "Book a DC tour", done: false, dueDate: "2026-12-10" },
    { task: "Send the DRaaS proposal", done: true, dueDate: null },
  ];

  it("ticks the task at the index and leaves the others", () => {
    expect(togglePlaybookTask(playbook, 0, "Book a DC tour", true)).toEqual([
      { task: "Book a DC tour", done: true, dueDate: "2026-12-10" },
      playbook[1],
    ]);
    expect(togglePlaybookTask(playbook, 1, "Send the DRaaS proposal", false)?.[1]?.done).toBe(
      false,
    );
  });

  it("does not change the input", () => {
    togglePlaybookTask(playbook, 0, "Book a DC tour", true);
    expect(playbook[0]?.done).toBe(false);
  });

  it("returns null when the task at the index is not the one seen", () => {
    expect(togglePlaybookTask(playbook, 0, "Send the DRaaS proposal", true)).toBeNull();
    expect(togglePlaybookTask(playbook, 5, "Book a DC tour", true)).toBeNull();
  });
});

describe("playbookProgress", () => {
  it("counts done and total", () => {
    expect(
      playbookProgress([
        { task: "a", done: true, dueDate: null },
        { task: "b", done: false, dueDate: null },
      ]),
    ).toEqual({ done: 1, total: 2 });
    expect(playbookProgress([])).toEqual({ done: 0, total: 0 });
  });
});

describe("planText (account plan placeholder)", () => {
  it("a plan created from deal gaps starts with empty objectives and strategy", () => {
    expect(EMPTY_PLAN_TEXT).toEqual({ objectives: "", strategy: "" });
  });

  it("reads the old saved placeholder as empty, never as content", () => {
    expect(planText("Not set yet.")).toBe("");
    expect(planText("  ")).toBe("");
    expect(planText("Grow colocation")).toBe("Grow colocation");
  });
});
