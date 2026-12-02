import { describe, expect, it } from "vitest";

import { arrTrend, parseSector, productMix, sectorSlug } from "./service";

// E6-03: the sector drilldown's ARR trend and product mix (dashboards spec, "Sector drilldown").

const NOW = new Date("2026-11-20T08:00:00Z");
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const sub = (
  productCode: string,
  annualValue: number,
  start: string,
  end: string | null = null,
  active = true,
) => ({ productCode, annualValue, startDate: day(start), endDate: end ? day(end) : null, active });

describe("arrTrend", () => {
  const subs = [
    sub("FIB", 100, "2025-01-01"),
    sub("COLO", 50, "2026-09-10"),
    sub("CLOUD", 30, "2025-01-01", "2026-10-15", false),
  ];
  const trend = arrTrend(subs, NOW, 4);

  it("has one point per month, oldest first, ending today", () => {
    expect(trend.map((p) => p.label)).toEqual(["Aug", "Sep", "Oct", "Nov"]);
    expect(trend.at(-1)!.current).toBe(true);
  });

  it("each past point is the ARR at the end of that month; the last is the ARR now", () => {
    // End of Aug: FIB + CLOUD. End of Sep: + COLO. End of Oct: CLOUD ended. Now: the same.
    expect(trend.map((p) => p.arr)).toEqual([130, 180, 150, 150]);
  });

  it("labels January with its year", () => {
    const t = arrTrend(subs, new Date("2027-02-10T00:00:00Z"), 3);
    expect(t.map((p) => p.label)).toEqual(["Dec", "Jan 27", "Feb"]);
  });

  it("is all zeros with no subscriptions", () => {
    expect(arrTrend([], NOW, 3).map((p) => p.arr)).toEqual([0, 0, 0]);
  });
});

describe("productMix", () => {
  const names = new Map([
    ["FIB", "Dedicated Fibre Internet"],
    ["COLO", "Colocation (rack)"],
  ]);

  it("sums active subscriptions by product, biggest first, with each share", () => {
    const mix = productMix(
      [
        sub("FIB", 100, "2025-01-01"),
        sub("FIB", 200, "2025-06-01"),
        sub("COLO", 100, "2025-01-01"),
        sub("COLO", 999, "2025-01-01", "2026-01-01", false), // ended
        sub("FIB", 999, "2027-01-01"), // not started
      ],
      names,
      NOW,
    );
    expect(mix).toEqual([
      { code: "FIB", name: "Dedicated Fibre Internet", arr: 300, share: 0.75 },
      { code: "COLO", name: "Colocation (rack)", arr: 100, share: 0.25 },
    ]);
  });

  it("falls back to the code for an unknown product, and is empty with no revenue", () => {
    expect(productMix([sub("X", 10, "2025-01-01")], names, NOW)[0]!.name).toBe("X");
    expect(productMix([], names, NOW)).toEqual([]);
  });
});

describe("sector slugs for /forecast/vsi/[sector]", () => {
  it("round trip", () => {
    expect(sectorSlug("EDUCATION_HEALTH")).toBe("education-health");
    expect(parseSector("education-health")).toBe("EDUCATION_HEALTH");
    expect(parseSector("banking")).toBe("BANKING");
    expect(parseSector("BANKING")).toBe("BANKING");
    expect(parseSector("education_health")).toBe("EDUCATION_HEALTH");
  });

  it("is null for anything that is not a sector", () => {
    expect(parseSector("crypto")).toBeNull();
    expect(parseSector("")).toBeNull();
  });
});
