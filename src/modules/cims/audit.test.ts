import { describe, expect, it } from "vitest";

import { auditToQuery, diffRows, lusakaDayStart, parseAuditParams } from "./service";

// E8-02: the audit log page's URL state and the expanded before/after view.

describe("parseAuditParams", () => {
  it("reads entity and actor lists, a Lusaka date range and the page", () => {
    expect(
      parseAuditParams({
        entity: "Opportunity,User",
        actor: "u1",
        from: "2026-11-01",
        to: "2026-11-30",
        page: "2",
      }),
    ).toEqual({
      q: "",
      entity: ["Opportunity", "User"],
      actor: ["u1"],
      from: "2026-11-01",
      to: "2026-11-30",
      page: 2,
    });
  });

  it("drops what it cannot read", () => {
    expect(parseAuditParams({ entity: "Bad Entity!", from: "yesterday", page: "-3" })).toEqual({
      q: "",
      entity: [],
      actor: [],
      from: null,
      to: null,
      page: 1,
    });
  });

  it("round trips through the URL, leaving out what is empty", () => {
    const p = parseAuditParams({ q: "cmx1", entity: "Lead", to: "2026-11-30" });
    expect(auditToQuery(p)).toEqual({ q: "cmx1", entity: "Lead", to: "2026-11-30" });
    expect(parseAuditParams(auditToQuery(p))).toEqual(p);
  });
});

describe("diffRows (expanded row)", () => {
  it("lists every changed field once, before and after, by name", () => {
    expect(
      diffRows({ stage: "QUALIFY", weightedValue: 100 }, { stage: "PROPOSE", weightedValue: 500 }),
    ).toEqual([
      { field: "stage", before: "QUALIFY", after: "PROPOSE" },
      { field: "weightedValue", before: 100, after: 500 },
    ]);
  });

  it("shows a create as after only and an erase as before only", () => {
    expect(diffRows(null, { name: "Racks" })).toEqual([
      { field: "name", before: null, after: "Racks" },
    ]);
    expect(diffRows({ email: "a@b.zm" }, null)).toEqual([
      { field: "email", before: "a@b.zm", after: null },
    ]);
  });
});

describe("audit URL state, more shapes", () => {
  it("reads repeated parameters and keeps every filter in the URL", () => {
    const p = parseAuditParams({
      entity: ["Lead", "Opportunity,Lead"],
      actor: ["u1", "u2"],
      from: ["2026-11-01", "2026-11-09"],
      page: "3",
    });
    expect(p).toMatchObject({
      entity: ["Lead", "Opportunity"],
      actor: ["u1", "u2"],
      from: "2026-11-01",
      page: 3,
    });
    expect(auditToQuery(p)).toEqual({
      entity: "Lead,Opportunity",
      actor: "u1,u2",
      from: "2026-11-01",
      page: "3",
    });
  });

  it("starts a Lusaka day at 22:00 UTC the day before", () => {
    expect(lusakaDayStart("2026-11-30").toISOString()).toBe("2026-11-29T22:00:00.000Z");
  });
});
