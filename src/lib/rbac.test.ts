import { describe, expect, it } from "vitest";

import type { Role } from "./auth-session";
import {
  CAPABILITIES,
  assertCan,
  assertRole,
  navFor,
  accountReadFilter,
  opportunityReadFilter,
  can,
  canEditRecord,
  scopeFor,
  type Capability,
  type Scope,
} from "./rbac";

// E0-05: the permission matrix in docs/02-architecture/05-security-rbac-audit.md, row by row.
// ✓ = "all", "team only" = "team", "own" = "own", – = "none".
const MATRIX: Record<Capability, Record<Role, Scope>> = {
  "records.view": {
    ADMIN: "all",
    MANAGER: "all",
    REP: "team",
    MARKETING: "all",
    LEGAL: "all",
    READONLY: "all",
  },
  "records.edit": {
    ADMIN: "all",
    MANAGER: "all",
    REP: "own",
    MARKETING: "none",
    LEGAL: "none",
    READONLY: "none",
  },
  "engagement.log": {
    ADMIN: "all",
    MANAGER: "all",
    REP: "all",
    MARKETING: "all",
    LEGAL: "none",
    READONLY: "none",
  },
  "abm.manage": {
    ADMIN: "all",
    MANAGER: "all",
    REP: "none",
    MARKETING: "all",
    LEGAL: "none",
    READONLY: "none",
  },
  "contracts.send": {
    ADMIN: "all",
    MANAGER: "all",
    REP: "none",
    MARKETING: "none",
    LEGAL: "all",
    READONLY: "none",
  },
  "dashboards.executive": {
    ADMIN: "all",
    MANAGER: "all",
    REP: "none",
    MARKETING: "all",
    LEGAL: "none",
    READONLY: "all",
  },
  "admin.manage": {
    ADMIN: "all",
    MANAGER: "none",
    REP: "none",
    MARKETING: "none",
    LEGAL: "none",
    READONLY: "none",
  },
  "data.exportErase": {
    ADMIN: "all",
    MANAGER: "none",
    REP: "none",
    MARKETING: "none",
    LEGAL: "none",
    READONLY: "none",
  },
};

const ROLES: Role[] = ["ADMIN", "MANAGER", "REP", "MARKETING", "LEGAL", "READONLY"];
const cases = (Object.keys(MATRIX) as Capability[]).flatMap((capability) =>
  ROLES.map((role) => [capability, role, MATRIX[capability][role]] as const),
);

describe("permission matrix (security doc)", () => {
  it("covers every capability the code defines", () => {
    expect([...CAPABILITIES].sort()).toEqual(Object.keys(MATRIX).sort());
  });

  it.each(cases)("%s for %s is %s", (capability, role, scope) => {
    expect(scopeFor(role, capability)).toBe(scope);
    expect(can({ role }, capability)).toBe(scope !== "none");
  });
});

const rep = { id: "usr_rep", organisationId: "org_a", role: "REP" as const, teamId: "lusaka" };
const loneRep = { id: "usr_solo", organisationId: "org_a", role: "REP" as const, teamId: null };
const manager = { id: "usr_mgr", organisationId: "org_a", role: "MANAGER" as const, teamId: null };
const legal = { id: "usr_legal", organisationId: "org_a", role: "LEGAL" as const, teamId: null };

describe("row filter for viewing accounts and opportunities", () => {
  it("lets roles with full view see everything", () => {
    expect(accountReadFilter(manager)).toEqual({});
    expect(accountReadFilter(legal)).toEqual({});
  });

  it("limits a rep to accounts owned by their team", () => {
    expect(accountReadFilter(rep)).toEqual({
      owner: { memberships: { some: { organisationId: "org_a", teamId: "lusaka" } } },
    });
  });

  it("limits a rep without a team to their own accounts", () => {
    expect(accountReadFilter(loneRep)).toEqual({ ownerId: "usr_solo" });
  });
});

describe("row filter for viewing opportunities", () => {
  it("lets roles with full view see every deal", () => {
    expect(opportunityReadFilter(manager)).toEqual({});
  });

  it("shows a rep their team's accounts' deals and any deal assigned to their team", () => {
    expect(opportunityReadFilter(rep)).toEqual({
      OR: [
        {
          account: {
            owner: { memberships: { some: { organisationId: "org_a", teamId: "lusaka" } } },
          },
        },
        { owner: { memberships: { some: { organisationId: "org_a", teamId: "lusaka" } } } },
      ],
    });
  });

  it("shows a rep without a team deals on their accounts and deals assigned to them", () => {
    expect(opportunityReadFilter(loneRep)).toEqual({
      OR: [{ account: { ownerId: "usr_solo" } }, { ownerId: "usr_solo" }],
    });
  });
});

describe("who may edit a record", () => {
  it("lets a rep edit only records they own", () => {
    expect(canEditRecord(rep, { ownerId: "usr_rep" })).toBe(true);
    expect(canEditRecord(rep, { ownerId: "usr_other" })).toBe(false);
  });

  it("lets managers edit any record", () => {
    expect(canEditRecord(manager, { ownerId: "usr_other" })).toBe(true);
  });

  it("never lets view-only roles edit, even their own record", () => {
    expect(canEditRecord(legal, { ownerId: "usr_legal" })).toBe(false);
    expect(
      canEditRecord(
        { id: "m", organisationId: "org_a", role: "MARKETING", teamId: null },
        { ownerId: "m" },
      ),
    ).toBe(false);
  });
});

describe("assertCan / assertRole (behind requireCan and requireRole)", () => {
  it("refuses a signed-out caller as UNAUTHENTICATED", () => {
    expect(() => assertCan(null, "records.view")).toThrow(
      expect.objectContaining({ code: "UNAUTHENTICATED" }),
    );
    expect(() => assertRole(null, ["ADMIN"])).toThrow(
      expect.objectContaining({ code: "UNAUTHENTICATED" }),
    );
  });

  it("refuses a role without the capability as FORBIDDEN", () => {
    expect(() => assertCan(rep, "admin.manage")).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
    expect(() => assertRole(rep, ["ADMIN", "MANAGER"])).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
  });

  it("returns the user when allowed", () => {
    expect(assertCan(rep, "engagement.log")).toBe(rep);
    expect(assertRole(manager, ["ADMIN", "MANAGER"])).toBe(manager);
  });
});

// E10-03: the matrix as the server enforces it, cell by cell, not only as a lookup.
describe("assertCan enforces every cell of the matrix", () => {
  it.each(cases)("%s for %s (%s)", (capability, role, scope) => {
    const user = { id: "u", role, teamId: "t" };
    if (scope === "none") {
      expect(() => assertCan(user, capability)).toThrow(
        expect.objectContaining({ code: "FORBIDDEN" }),
      );
    } else {
      expect(assertCan(user, capability)).toBe(user);
    }
  });
});

describe("edit accounts/opps row by role: ✓ any record, own = only theirs, - never", () => {
  it.each<[Role, boolean, boolean]>([
    ["ADMIN", true, true],
    ["MANAGER", true, true],
    ["REP", true, false],
    ["MARKETING", false, false],
    ["LEGAL", false, false],
    ["READONLY", false, false],
  ])("%s: own record %s, someone else's %s", (role, own, other) => {
    const user = { id: "me", organisationId: "org_a", role, teamId: "lusaka" };
    expect(canEditRecord(user, { ownerId: "me" })).toBe(own);
    expect(canEditRecord(user, { ownerId: "someone-else" })).toBe(other);
  });
});

describe("view accounts/opps row by role: ✓ everything, team only for reps", () => {
  it.each<[Role, ReturnType<typeof accountReadFilter>]>([
    ["ADMIN", {}],
    ["MANAGER", {}],
    ["REP", { owner: { memberships: { some: { organisationId: "org_a", teamId: "lusaka" } } } }],
    ["MARKETING", {}],
    ["LEGAL", {}],
    ["READONLY", {}],
  ])("%s reads with %j", (role, filter) => {
    expect(
      accountReadFilter({ id: "me", organisationId: "org_a", role, teamId: "lusaka" }),
    ).toEqual(filter);
  });
});

describe("navigation by role (TC-01)", () => {
  const titles = (role: Role) => navFor(role).map((item) => item.title);

  it("shows Settings (users, audit log, API keys) to admins only", () => {
    expect(titles("ADMIN")).toContain("Settings");
    for (const role of ["MANAGER", "REP", "MARKETING", "LEGAL", "READONLY"] as const) {
      expect(titles(role)).not.toContain("Settings");
    }
  });

  it("keeps every other module visible to every role", () => {
    for (const role of ROLES) expect(titles(role)).toContain("Accounts");
  });
});

// E18-02: a manager who manages teams is bounded by their reporting line (`reportIds`, worked
// out per request from the team tree: their teams, every team nested below, and themselves).
describe("reporting lines: a manager who manages teams", () => {
  const lead = { ...manager, reportIds: ["usr_mgr", "usr_a", "usr_b"] };

  it("sees only accounts owned by people in their reporting line", () => {
    expect(accountReadFilter(lead)).toEqual({ ownerId: { in: ["usr_mgr", "usr_a", "usr_b"] } });
  });

  it("sees deals on those accounts and deals assigned to those people", () => {
    expect(opportunityReadFilter(lead)).toEqual({
      OR: [
        { account: { ownerId: { in: ["usr_mgr", "usr_a", "usr_b"] } } },
        { ownerId: { in: ["usr_mgr", "usr_a", "usr_b"] } },
      ],
    });
  });

  it("edits records owned inside the reporting line, not another team's", () => {
    expect(canEditRecord(lead, { ownerId: "usr_b" })).toBe(true);
    expect(canEditRecord(lead, { ownerId: "usr_other_team" })).toBe(false);
  });

  it("keeps the full view when they manage no team (reportIds null), as before teams", () => {
    const free = { ...manager, reportIds: null };
    expect(accountReadFilter(free)).toEqual({});
    expect(opportunityReadFilter(free)).toEqual({});
    expect(canEditRecord(free, { ownerId: "anyone" })).toBe(true);
  });

  it("never bounds an admin, even if a list is passed", () => {
    const admin = { id: "a", organisationId: "org_a", role: "ADMIN" as const, teamId: null };
    expect(accountReadFilter({ ...admin, reportIds: ["a"] })).toEqual({});
    expect(canEditRecord({ ...admin, reportIds: ["a"] }, { ownerId: "x" })).toBe(true);
  });
});

// E18-02: dashboards, forecast, leaderboard and lists can be scoped to a team. The team's people
// narrow whatever the user may already see; they never widen it.
describe("team filter narrows the row filters", () => {
  const team = ["usr_a", "usr_b"];

  it("adds the team's owners on top of a full view", () => {
    expect(accountReadFilter({ ...manager, teamFilter: team })).toEqual({
      AND: [{}, { ownerId: { in: team } }],
    });
    expect(opportunityReadFilter({ ...manager, teamFilter: team })).toEqual({
      AND: [{}, { ownerId: { in: team } }],
    });
  });

  it("keeps the rep's own limit and adds the team on top", () => {
    expect(accountReadFilter({ ...loneRep, teamFilter: team })).toEqual({
      AND: [{ ownerId: "usr_solo" }, { ownerId: { in: team } }],
    });
  });
});
