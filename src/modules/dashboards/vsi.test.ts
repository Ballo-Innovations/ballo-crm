import { describe, expect, it } from "vitest";

import { DEFAULT_SECTORS, type SectorKey } from "@/modules/sectors/types";

import { arrAsOf, buildVsi, formatGrowth, type VsiAccount } from "./service";

// E6-02: the Vertical Sales Index. docs/01-product/03-vsi-and-dashboards-spec.md, "VSI
// definitions": sector ARR, sector pipeline, growth QoQ and YoY, rank by ARR with movement
// against last quarter, and penetration (accounts with a subscription / accounts in the sector).

const NOW = new Date("2026-11-20T08:00:00Z"); // Q4 2026 started 1 October
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const sub = (annualValue: number, start: string, end: string | null = null, active = true) => ({
  annualValue,
  startDate: day(start),
  endDate: end ? day(end) : null,
  active,
});
let n = 0;
const account = (sector: SectorKey, subscriptions: VsiAccount["subscriptions"]): VsiAccount => ({
  id: `a${++n}`,
  sector,
  subscriptions,
});

describe("arrAsOf", () => {
  const subs = [
    sub(100, "2025-01-01"),
    sub(50, "2026-10-15"), // started this quarter
    sub(30, "2025-01-01", "2026-06-30", false), // ended in June
    sub(7, "2027-01-01"), // starts in the future
  ];
  it("counts what is active now", () => {
    expect(arrAsOf(subs, NOW, NOW)).toBe(150);
  });
  it("counts what was running on a past date, including what has since ended", () => {
    expect(arrAsOf(subs, day("2026-10-01"), NOW)).toBe(100);
    expect(arrAsOf(subs, day("2026-06-01"), NOW)).toBe(130);
    expect(arrAsOf(subs, day("2024-06-01"), NOW)).toBe(0);
  });
  it("does not count a subscription switched off without an end date", () => {
    expect(arrAsOf([sub(100, "2025-01-01", null, false)], NOW, NOW)).toBe(0);
  });
});

describe("buildVsi", () => {
  const accounts = [
    // Banking: 300 now, 200 at the start of the quarter, 100 a year ago.
    account("BANKING", [sub(100, "2025-01-01"), sub(100, "2026-03-01")]),
    account("BANKING", [sub(100, "2026-10-10")]),
    account("BANKING", []),
    // Mining: 250 now and at the start of the quarter, 250 a year ago.
    account("MINING", [sub(250, "2025-01-01")]),
    // Telecoms: 100 now; 400 at the start of the quarter (a 300 contract ended in October).
    account("TELECOMS", [sub(100, "2025-01-01"), sub(300, "2025-01-01", "2026-10-20", false)]),
    account("TELECOMS", []),
    // Retail: new this quarter.
    account("RETAIL", [sub(40, "2026-11-01")]),
  ];
  const deals = [
    { sector: "BANKING" as SectorKey, stage: "NEGOTIATE" as const, weightedValue: 500 },
    { sector: "BANKING" as SectorKey, stage: "QUALIFY" as const, weightedValue: 50 },
    { sector: "BANKING" as SectorKey, stage: "CLOSED_WON" as const, weightedValue: 999 },
    { sector: "MINING" as SectorKey, stage: "PROPOSE" as const, weightedValue: 70 },
  ];
  const vsi = buildVsi({ sectors: DEFAULT_SECTORS, accounts, deals }, NOW);
  const row = (s: SectorKey) => vsi.find((r) => r.sector === s)!;

  it("has one row per sector, ranked by ARR, highest first", () => {
    expect(vsi).toHaveLength(8);
    expect(vsi.slice(0, 4).map((r) => [r.sector, r.rank, r.arr])).toEqual([
      ["BANKING", 1, 300],
      ["MINING", 2, 250],
      ["TELECOMS", 3, 100],
      ["RETAIL", 4, 40],
    ]);
    expect(vsi.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("sector ARR is the active subscription value of its accounts", () => {
    expect(row("BANKING").arr).toBe(300);
    expect(row("TELECOMS").arr).toBe(100);
    expect(row("NGO").arr).toBe(0);
  });

  it("sector pipeline is the weighted value of its open deals", () => {
    expect(row("BANKING").pipeline).toBe(550);
    expect(row("MINING").pipeline).toBe(70);
    expect(row("TELECOMS").pipeline).toBe(0);
  });

  it("growth QoQ is (ARR now - ARR at the start of the quarter) / ARR then", () => {
    expect(row("BANKING").growthQoQ).toBeCloseTo(0.5, 10); // 200 -> 300
    expect(row("MINING").growthQoQ).toBe(0);
    expect(row("TELECOMS").growthQoQ).toBeCloseTo(-0.75, 10); // 400 -> 100
    expect(row("RETAIL").growthQoQ).toBeNull(); // nothing to grow from
    expect(row("NGO").growthQoQ).toBeNull();
  });

  it("growth YoY compares with the same day last year", () => {
    expect(row("BANKING").growthYoY).toBeCloseTo(2, 10); // 100 -> 300
    expect(row("MINING").growthYoY).toBe(0);
    expect(row("TELECOMS").growthYoY).toBeCloseTo(-0.75, 10);
  });

  it("rank movement is the change in rank against last quarter (TC-51)", () => {
    // Start of the quarter: Telecoms 400, Mining 250, Banking 200, Retail 0.
    expect(row("TELECOMS")).toMatchObject({ priorRank: 1, rank: 3, movement: -2 });
    expect(row("MINING")).toMatchObject({ priorRank: 2, rank: 2, movement: 0 });
    expect(row("BANKING")).toMatchObject({ priorRank: 3, rank: 1, movement: 2 });
    // Retail had no ARR last quarter: it is new on the index, not "up".
    expect(row("RETAIL")).toMatchObject({ priorRank: null, movement: null });
  });

  it("penetration is accounts with a subscription over accounts in the sector", () => {
    expect(row("BANKING")).toMatchObject({ accounts: 3, customers: 2 });
    expect(row("BANKING").penetration).toBeCloseTo(2 / 3, 10);
    expect(row("TELECOMS").penetration).toBe(0.5);
    expect(row("MINING").penetration).toBe(1);
    expect(row("NGO")).toMatchObject({ accounts: 0, customers: 0, penetration: null });
  });

  it("breaks an ARR tie by pipeline, then by sector, so ranks are stable", () => {
    const tied = buildVsi(
      {
        sectors: DEFAULT_SECTORS,
        accounts: [
          account("ENERGY", [sub(100, "2025-01-01")]),
          account("NGO", [sub(100, "2025-01-01")]),
        ],
        deals: [{ sector: "NGO", stage: "PROPOSE", weightedValue: 10 }],
      },
      NOW,
    );
    expect(tied.slice(0, 2).map((r) => r.sector)).toEqual(["NGO", "ENERGY"]);
  });
});

describe("formatGrowth", () => {
  it.each<[number | null, string]>([
    [0.5, "+50%"],
    [0.326, "+33%"],
    [0, "0%"],
    [-0.75, "-75%"],
    [null, "New"],
  ])("%s -> %s", (g, expected) => {
    expect(formatGrowth(g)).toBe(expected);
  });
});

// E10-03: the spec's VSI definitions as tables, including the edges (a sector that loses all
// its ARR, accounts whose only subscription has ended or not started).
describe("growth = (ARR now - ARR prior) / ARR prior, for one sector", () => {
  // Prior ARR runs from 2025 and ends mid-quarter; current ARR starts this quarter.
  const sector = (prior: number, current: number): VsiAccount[] => [
    account("ENERGY", [
      ...(prior > 0 ? [sub(prior, "2025-01-01", "2026-10-15", false)] : []),
      ...(current > 0 ? [sub(current, "2026-10-10")] : []),
    ]),
  ];
  it.each<[number, number, number | null]>([
    [100, 150, 0.5],
    [100, 100, 0],
    [200, 50, -0.75],
    [100, 0, -1], // lost every subscription
    [0, 100, null], // nothing to grow from
    [0, 0, null],
  ])("prior %i, now %i -> QoQ and YoY %s", (prior, current, expected) => {
    const row = buildVsi(
      { sectors: DEFAULT_SECTORS, accounts: sector(prior, current), deals: [] },
      NOW,
    ).find((r) => r.sector === "ENERGY")!;
    expect(row.arr).toBe(current);
    if (expected === null) {
      expect(row.growthQoQ).toBeNull();
      expect(row.growthYoY).toBeNull();
    } else {
      expect(row.growthQoQ).toBeCloseTo(expected, 10);
      expect(row.growthYoY).toBeCloseTo(expected, 10);
    }
  });
});

describe("rank by ARR with movement against last quarter", () => {
  // Start of the quarter: Mining 300, Banking 200, NGO 100.
  // Now: NGO 400, Mining 300, Banking 0 (its only contract ended in October).
  const vsi = buildVsi(
    {
      sectors: DEFAULT_SECTORS,
      accounts: [
        account("MINING", [sub(300, "2025-01-01")]),
        account("BANKING", [sub(200, "2025-01-01", "2026-10-15", false)]),
        account("NGO", [sub(100, "2025-01-01"), sub(300, "2026-10-10")]),
      ],
      deals: [],
    },
    NOW,
  );
  it.each<[SectorKey, number | null, number, number | null]>([
    ["NGO", 3, 1, 2], // up two places
    ["MINING", 1, 2, -1],
    ["BANKING", 2, 3, -1], // first of the sectors with no ARR, by name
    ["ENERGY", null, 5, null], // never had ARR: no movement to show
  ])("%s: last quarter %s, now %i, movement %s", (sector, priorRank, rank, movement) => {
    expect(vsi.find((r) => r.sector === sector)).toMatchObject({ priorRank, rank, movement });
  });
});

describe("penetration counts only accounts with an active subscription", () => {
  const vsi = buildVsi(
    {
      sectors: DEFAULT_SECTORS,
      accounts: [
        account("ENERGY", [sub(100, "2025-01-01")]), // customer
        account("ENERGY", [sub(100, "2025-01-01", "2026-06-30", false)]), // ended
        account("ENERGY", [sub(100, "2027-01-01")]), // not started
        account("ENERGY", [sub(100, "2025-01-01", null, false)]), // switched off
        account("ENERGY", []), // never bought
      ],
      deals: [],
    },
    NOW,
  );
  it("is 1 customer of 5 accounts", () => {
    expect(vsi.find((r) => r.sector === "ENERGY")).toMatchObject({
      accounts: 5,
      customers: 1,
      penetration: 0.2,
    });
  });
});

describe("the rows are the organisation's own sectors (E12-15)", () => {
  const sectors = [
    { key: "AGRI", name: "Agriculture", archived: false },
    { key: "BANKING", name: "Financial services", archived: false },
    { key: "MINING", name: "Mining", archived: true }, // archived, still has an account
    { key: "NGO", name: "NGO", archived: true }, // archived, nothing left
  ];
  const vsi = buildVsi(
    {
      sectors,
      accounts: [
        account("AGRI", [sub(50, "2025-01-01")]),
        account("MINING", [sub(10, "2025-01-01")]),
      ],
      deals: [],
    },
    NOW,
  );

  it("has a row per sector in use, plus an archived one that still has accounts", () => {
    expect(vsi.map((r) => r.sector)).toEqual(["AGRI", "MINING", "BANKING"]);
  });

  it("carries the organisation's name for each sector", () => {
    expect(vsi.map((r) => r.name)).toEqual(["Agriculture", "Mining", "Financial services"]);
  });
});
