import { describe, expect, it } from "vitest";

import {
  canNurture,
  isRevisitDue,
  leadOrder,
  nurtureInputSchema,
  NURTURE_RETURN_STATUS,
  revisitTaskTitle,
  statusFilter,
} from "./nurture";
import { leadListToQuery, parseLeadListParams } from "./service";

// E14-08: a lead that is not ready is parked with a revisit date, not disqualified.
const now = new Date("2026-12-03T10:00:00Z"); // 3 Dec, 12:00 in Lusaka

describe("which leads can be nurtured", () => {
  it("is any lead still being worked, or one that was disqualified", () => {
    for (const status of ["NEW", "CONTACTED", "QUALIFIED", "DISQUALIFIED"] as const) {
      expect(canNurture(status)).toBe(true);
    }
  });

  it("is never a converted, suggested, rejected or already nurtured lead", () => {
    for (const status of ["CONVERTED", "SUGGESTED", "REJECTED", "NURTURE"] as const) {
      expect(canNurture(status)).toBe(false);
    }
  });

  it("comes back as Contacted", () => {
    expect(NURTURE_RETURN_STATUS).toBe("CONTACTED");
  });
});

describe("the nurture form", () => {
  const parse = (input: Record<string, string>) => nurtureInputSchema(now).safeParse(input);
  const message = (input: Record<string, string>, field: string) =>
    parse(input).error?.issues.find((i) => i.path[0] === field)?.message;

  it("needs a revisit date after today and stores it as 09:00 in Lusaka", () => {
    const ok = parse({ revisitDate: "2027-03-01", reason: " Budget next quarter " });
    expect(ok.success).toBe(true);
    expect(ok.data).toEqual({
      revisitAt: new Date("2027-03-01T07:00:00.000Z"),
      nurtureReason: "Budget next quarter",
    });
    expect(parse({ revisitDate: "2026-12-04" }).data).toEqual({
      revisitAt: new Date("2026-12-04T07:00:00.000Z"),
      nurtureReason: null,
    });
  });

  it("refuses no date, today, a past date, an impossible one and one too far ahead", () => {
    expect(message({}, "revisitDate")).toBe("Pick the date to come back to this lead.");
    expect(message({ revisitDate: "" }, "revisitDate")).toBe(
      "Pick the date to come back to this lead.",
    );
    expect(message({ revisitDate: "2026-02-30" }, "revisitDate")).toBe(
      "Pick the date to come back to this lead.",
    );
    expect(message({ revisitDate: "2026-12-03" }, "revisitDate")).toBe("Pick a date after today.");
    expect(message({ revisitDate: "2026-11-30" }, "revisitDate")).toBe("Pick a date after today.");
    expect(message({ revisitDate: "2029-01-01" }, "revisitDate")).toBe(
      "Pick a date within two years.",
    );
  });

  it("uses the Lusaka day, not the UTC one, for today", () => {
    // 23:30 UTC on 3 Dec is already 4 Dec in Lusaka.
    const late = new Date("2026-12-03T23:30:00Z");
    expect(nurtureInputSchema(late).safeParse({ revisitDate: "2026-12-04" }).success).toBe(false);
    expect(nurtureInputSchema(late).safeParse({ revisitDate: "2026-12-05" }).success).toBe(true);
  });

  it("keeps the reason short", () => {
    expect(message({ revisitDate: "2027-01-01", reason: "x".repeat(301) }, "reason")).toBe(
      "Keep the reason under 300 characters.",
    );
  });
});

describe("coming back", () => {
  it("is due once the revisit time has come, for a nurtured lead only", () => {
    const revisitAt = new Date("2026-12-03T07:00:00Z");
    expect(isRevisitDue({ status: "NURTURE", revisitAt }, now)).toBe(true);
    expect(isRevisitDue({ status: "NURTURE", revisitAt: now }, now)).toBe(true);
    expect(
      isRevisitDue({ status: "NURTURE", revisitAt: new Date("2026-12-04T07:00:00Z") }, now),
    ).toBe(false);
    expect(isRevisitDue({ status: "NURTURE", revisitAt: null }, now)).toBe(false);
    expect(isRevisitDue({ status: "CONTACTED", revisitAt }, now)).toBe(false);
  });

  it("names the task after the company, with the reason as its note", () => {
    expect(revisitTaskTitle("Lumwana Stores")).toBe("Revisit Lumwana Stores");
    expect(revisitTaskTitle("x".repeat(200)).length).toBeLessThanOrEqual(140);
  });
});

describe("the leads list", () => {
  it("leaves nurtured leads out unless the status filter asks for them", () => {
    expect(statusFilter([])).toEqual({ status: { not: "NURTURE" } });
    expect(statusFilter(["NEW", "QUALIFIED"])).toEqual({ status: { in: ["NEW", "QUALIFIED"] } });
    expect(statusFilter(["NURTURE"])).toEqual({ status: { in: ["NURTURE"] } });
  });

  it("sorts by revisit date when asked, soonest first in the nurture view by default", () => {
    const newest = [{ createdAt: "desc" }, { id: "desc" }];
    expect(leadOrder({ status: [] })).toEqual(newest);
    expect(leadOrder({ status: ["NEW", "NURTURE"] })).toEqual(newest);
    expect(leadOrder({ status: ["NURTURE"] })).toEqual([
      { revisitAt: { sort: "asc", nulls: "last" } },
      { id: "desc" },
    ]);
    expect(leadOrder({ status: [], sort: "-revisit" })).toEqual([
      { revisitAt: { sort: "desc", nulls: "last" } },
      { id: "desc" },
    ]);
    expect(leadOrder({ status: ["NURTURE"], sort: "revisit" })).toEqual([
      { revisitAt: { sort: "asc", nulls: "last" } },
      { id: "desc" },
    ]);
  });

  it("keeps the sort in the URL only when it is set", () => {
    expect(parseLeadListParams({}).sort).toBeUndefined();
    expect("sort" in parseLeadListParams({ sort: "nonsense" })).toBe(false);
    expect(parseLeadListParams({ sort: "revisit" }).sort).toBe("revisit");
    expect(parseLeadListParams({ sort: "-revisit" }).sort).toBe("-revisit");
    expect(leadListToQuery(parseLeadListParams({ sort: "-revisit", status: "NURTURE" }))).toEqual({
      status: "NURTURE",
      sort: "-revisit",
    });
    expect(leadListToQuery(parseLeadListParams({}))).toEqual({});
  });
});
