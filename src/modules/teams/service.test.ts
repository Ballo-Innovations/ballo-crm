import { describe, expect, it } from "vitest";

import {
  matchTerritory,
  pickLeastLoaded,
  planTeamTree,
  reportIdsFor,
  teamSubtree,
  wouldCreateCycle,
} from "./service";

// Sales (mgr m1) > Lusaka (mgr m2) > Lusaka East (mgr m3); Copperbelt (mgr m4) is a sibling tree.
const teams = [
  { id: "sales", name: "Sales", parentTeamId: null, managerId: "m1" },
  { id: "lsk", name: "Lusaka", parentTeamId: "sales", managerId: "m2" },
  { id: "lske", name: "Lusaka East", parentTeamId: "lsk", managerId: "m3" },
  { id: "cb", name: "Copperbelt", parentTeamId: null, managerId: "m4" },
];
const members = [
  { userId: "r1", teamId: "sales" },
  { userId: "r2", teamId: "lsk" },
  { userId: "r3", teamId: "lske" },
  { userId: "r4", teamId: "cb" },
];

describe("teamSubtree", () => {
  it("includes the team and every team nested below it, at any depth", () => {
    expect([...teamSubtree(teams, ["sales"])].sort()).toEqual(["lsk", "lske", "sales"]);
    expect([...teamSubtree(teams, ["lsk"])].sort()).toEqual(["lsk", "lske"]);
  });

  it("stops on a corrupt loop instead of spinning", () => {
    const loop = [
      { id: "a", name: "A", parentTeamId: "b", managerId: null },
      { id: "b", name: "B", parentTeamId: "a", managerId: null },
    ];
    expect([...teamSubtree(loop, ["a"])].sort()).toEqual(["a", "b"]);
  });
});

describe("reportIdsFor (the manager's reporting line)", () => {
  it("is null for someone who manages no team, so they keep the full view", () => {
    expect(reportIdsFor("nobody", teams, members)).toBeNull();
    expect(reportIdsFor("m1", [], [])).toBeNull();
  });

  it("covers the manager, their team and every nested team's members", () => {
    expect(reportIdsFor("m1", teams, members)?.slice().sort()).toEqual([
      "m1",
      "m2",
      "m3",
      "r1",
      "r2",
      "r3",
    ]);
  });

  it("includes the managers of nested teams but not a sibling tree", () => {
    const line = reportIdsFor("m2", teams, members) ?? [];
    expect(line.slice().sort()).toEqual(["m2", "m3", "r2", "r3"]);
    expect(line).not.toContain("r4");
    expect(line).not.toContain("r1");
  });
});

describe("wouldCreateCycle", () => {
  it("refuses a team under itself or under one of its own descendants", () => {
    expect(wouldCreateCycle(teams, "sales", "sales")).toBe(true);
    expect(wouldCreateCycle(teams, "sales", "lske")).toBe(true);
  });

  it("allows a move to another tree or to the top", () => {
    expect(wouldCreateCycle(teams, "lsk", "cb")).toBe(false);
    expect(wouldCreateCycle(teams, "lsk", null)).toBe(false);
  });
});

describe("planTeamTree (Settings order)", () => {
  it("lists parents before their children with a depth, alphabetically per level", () => {
    expect(planTeamTree(teams).map((t) => [t.id, t.depth])).toEqual([
      ["cb", 0],
      ["sales", 0],
      ["lsk", 1],
      ["lske", 2],
    ]);
  });
});

describe("matchTerritory (assignment by territory)", () => {
  const territories = [
    { id: "t1", name: "Lusaka all", regions: ["Lusaka"], sectors: [], teamId: "lsk" },
    { id: "t2", name: "Lusaka banks", regions: ["Lusaka"], sectors: ["banking"], teamId: "lskb" },
    { id: "t3", name: "Mining", regions: [], sectors: ["mining"], teamId: "cb" },
    { id: "t4", name: "No team", regions: ["Ndola"], sectors: [], teamId: null },
  ];

  it("prefers the territory that matches both region and sector", () => {
    expect(matchTerritory(territories, { region: "lusaka", sector: "banking" })?.id).toBe("t2");
  });

  it("matches on region alone or sector alone, case and spaces ignored", () => {
    expect(matchTerritory(territories, { region: " Lusaka ", sector: "retail" })?.id).toBe("t1");
    expect(matchTerritory(territories, { region: null, sector: "mining" })?.id).toBe("t3");
  });

  it("never matches a territory that names a sector the lead is not in", () => {
    expect(matchTerritory(territories, { region: null, sector: "banking" })).toBeNull();
  });

  it("skips territories no team works, and gives nothing without region or sector", () => {
    expect(matchTerritory(territories, { region: "Ndola", sector: null })).toBeNull();
    expect(matchTerritory(territories, { region: null, sector: null })).toBeNull();
  });
});

describe("pickLeastLoaded (round robin by open load)", () => {
  it("picks the person with the fewest open leads, then by id for a stable tie", () => {
    expect(
      pickLeastLoaded(
        ["b", "a", "c"],
        new Map([
          ["a", 3],
          ["b", 1],
          ["c", 1],
        ]),
      ),
    ).toBe("b");
    expect(pickLeastLoaded(["c", "b"], new Map())).toBe("b");
    expect(pickLeastLoaded([], new Map())).toBeNull();
  });
});
