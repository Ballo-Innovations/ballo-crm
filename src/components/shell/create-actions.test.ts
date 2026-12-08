import { describe, expect, it } from "vitest";

import { createActionsFor } from "./create-actions";

const ids = (role: Parameters<typeof createActionsFor>[0]) =>
  createActionsFor(role).map((a) => a.id);

describe("createActionsFor", () => {
  it("gives reps, managers and admins every create action", () => {
    for (const role of ["REP", "MANAGER", "ADMIN"] as const) {
      expect(ids(role)).toEqual(["new-lead", "new-account", "new-opportunity", "log-engagement"]);
    }
  });

  it("lets marketing log engagement only", () => {
    expect(ids("MARKETING")).toEqual(["log-engagement"]);
  });

  it("gives legal and read-only users nothing to create", () => {
    expect(ids("LEGAL")).toEqual([]);
    expect(ids("READONLY")).toEqual([]);
  });

  it("opens each real form through ?open=new", () => {
    expect(createActionsFor("ADMIN").map((a) => a.href)).toEqual([
      "/leads?view=capture",
      "/accounts?open=new",
      "/pipeline?open=new",
      "/engagement?open=new",
    ]);
  });
});
