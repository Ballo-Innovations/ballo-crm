import { describe, expect, it } from "vitest";

import { planTeamTree, reportIdsFor, teamSubtree, wouldCreateCycle } from "./service";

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
