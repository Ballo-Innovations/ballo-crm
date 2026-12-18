import { describe, expect, it } from "vitest";

import { hrefWith, otherParams } from "./page-params";

/** The Insights page with every choice set: the feed filter and both cards' dates. */
const insights = {
  severity: "warning",
  cfrom: "2025-01-01",
  cto: "2025-12-31",
  calfrom: "2026-01-01",
  calto: "2026-03-31",
};

describe("otherParams", () => {
  it("keeps the calibration dates and the filter when the win-rate dates are sent", () => {
    expect(otherParams(insights, ["cfrom", "cto"])).toEqual([
      ["severity", "warning"],
      ["calfrom", "2026-01-01"],
      ["calto", "2026-03-31"],
    ]);
  });

  it("keeps the win-rate dates and the filter when the calibration dates are sent", () => {
    expect(otherParams(insights, ["calfrom", "calto"])).toEqual([
      ["severity", "warning"],
      ["cfrom", "2025-01-01"],
      ["cto", "2025-12-31"],
    ]);
  });

  it("keeps a param it does not know, such as the team picked on the Sales dashboard", () => {
    expect(otherParams({ team: "t1", ffrom: "2026-01-01", fd: "won" }, ["ffrom", "fd"])).toEqual([
      ["team", "t1"],
    ]);
  });

  it("keeps every value of a repeated param and skips an empty slot", () => {
    expect(otherParams({ tag: ["a", "b"], gone: undefined }, [])).toEqual([
      ["tag", "a"],
      ["tag", "b"],
    ]);
  });

  it("gives nothing for a page with no other choices", () => {
    expect(otherParams({ cfrom: "2025-01-01" }, ["cfrom", "cto"])).toEqual([]);
    expect(otherParams({}, ["cfrom"])).toEqual([]);
  });
});

describe("hrefWith", () => {
  const keep = otherParams(insights, ["severity"]);

  it("keeps the page's other choices and sets the link's own", () => {
    const url = new URL(hrefWith("/intelligence", keep, { severity: "info" }), "http://x");
    expect(url.pathname).toBe("/intelligence");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      cfrom: "2025-01-01",
      cto: "2025-12-31",
      calfrom: "2026-01-01",
      calto: "2026-03-31",
      severity: "info",
    });
  });

  it("leaves out a choice set to nothing, so All clears only the filter", () => {
    const url = new URL(hrefWith("/intelligence", keep, { severity: null }), "http://x");
    expect(url.searchParams.has("severity")).toBe(false);
    expect(url.searchParams.get("calfrom")).toBe("2026-01-01");
    expect(hrefWith("/x", [], { a: "", b: undefined })).toBe("/x");
  });

  it("replaces a kept value of the same name rather than repeating it", () => {
    expect(hrefWith("/x", [["severity", "warning"]], { severity: "info" })).toBe(
      "/x?severity=info",
    );
  });

  it("adds the fragment after the query", () => {
    expect(hrefWith("/dashboard/sales", [["team", "t1"]], { fd: "won" }, "#funnel-records")).toBe(
      "/dashboard/sales?team=t1&fd=won#funnel-records",
    );
    expect(hrefWith("/dashboard/sales", [], {}, "#funnel-h")).toBe("/dashboard/sales#funnel-h");
  });
});
