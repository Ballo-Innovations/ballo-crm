import { describe, expect, it } from "vitest";

import { resolveVocabulary } from "@/modules/industry/service";

import {
  leadToWon,
  quarterTotals,
  salesBriefing,
  salesKpiLabels,
  type SalesBriefingInput,
} from "./service";

// Sales A: the Brutus card on the Sales tab names the deals that have gone quiet. It is a
// template, built only from the dashboard's data: every number and name in it is in the input.

const money = (n: number) => `K ${n / 100}`;
const labels = { QUALIFY: "Qualify", PROPOSE: "Propose", NEGOTIATE: "Negotiate" };
const stale = (over: Partial<SalesBriefingInput["stale"][number]>) => ({
  id: "d1",
  name: "Dark fibre link",
  account: "Lusaka Water Trust",
  owner: "Bupe Ngoma",
  stage: "NEGOTIATE",
  amount: 600_00,
  daysQuiet: 19,
  ...over,
});

describe("salesBriefing", () => {
  it("does not repeat the account when the deal name already starts with it", () => {
    const b = salesBriefing({
      stale: [stale({ account: "Zambezi Pharmacies", name: "Zambezi Pharmacies - COLO" })],
      staleCount: 1,
      labels,
      money,
      quarter: null,
    });
    expect(b.detail.startsWith("Zambezi Pharmacies - COLO is worth")).toBe(true);
  });

  it("says nothing is quiet when no open deal is stale", () => {
    const b = salesBriefing({ stale: [], staleCount: 0, labels, money, quarter: null });
    expect(b.headline).toBe("No open deal has gone quiet.");
    expect(b.detail).toBe("Every open deal had activity in the last 14 days.");
    expect(b.ring).toBeUndefined();
  });

  it("names a single quiet deal with its value and days", () => {
    const b = salesBriefing({ stale: [stale({})], staleCount: 1, labels, money, quarter: null });
    expect(b.headline).toBe("One deal has gone quiet, in Negotiate.");
    expect(b.detail).toBe(
      "Lusaka Water Trust's Dark fibre link is worth K 600; nobody has touched it for 19 days.",
    );
  });

  it("counts the quiet deals, names the stage most of them sit in and the two quietest", () => {
    const b = salesBriefing({
      stale: [
        stale({
          id: "a",
          account: "Kafue Logistics",
          name: "SD-WAN refresh",
          daysQuiet: 24,
          amount: 500_00,
        }),
        stale({ id: "b", daysQuiet: 19 }),
        stale({
          id: "c",
          stage: "QUALIFY",
          account: "Mansa Agro",
          name: "Cloud backup",
          daysQuiet: 17,
        }),
        stale({
          id: "d",
          stage: "PROPOSE",
          account: "Ndola Steelworks",
          name: "Rack",
          daysQuiet: 15,
        }),
      ],
      staleCount: 4,
      labels,
      money,
      quarter: null,
    });
    expect(b.headline).toBe("Four deals have gone quiet and two of them are in Negotiate.");
    expect(b.detail).toBe(
      "Kafue Logistics' SD-WAN refresh and Lusaka Water Trust's Dark fibre link are worth K 1100 together; nobody has touched them for 19 days or more.",
    );
  });

  it("drops the stage clause when no stage holds more than one, or not every stale deal is listed", () => {
    const two = [stale({ id: "a", stage: "QUALIFY" }), stale({ id: "b", daysQuiet: 15 })];
    expect(
      salesBriefing({ stale: two, staleCount: 2, labels, money, quarter: null }).headline,
    ).toBe("Two deals have gone quiet.");
    const partial = [stale({ id: "a" }), stale({ id: "b", daysQuiet: 15 })];
    expect(
      salesBriefing({ stale: partial, staleCount: 12, labels, money, quarter: null }).headline,
    ).toBe("12 deals have gone quiet.");
  });

  it("adds the quarter ring only when a target exists", () => {
    const b = salesBriefing({
      stale: [],
      staleCount: 0,
      labels,
      money,
      quarter: { label: "Q4 2026", closed: 320_00, target: 500_00 },
    });
    expect(b.ring).toEqual({
      value: 0.64,
      label: "64%",
      caption: "of target",
      aria: "K 320 won in Q4 2026, 64% of the K 500 target",
    });
  });
});

describe("quarterTotals", () => {
  it("adds closed for every rep and targets for the reps that have one", () => {
    expect(
      quarterTotals({
        a: { closed: 100, target: 400, attainment: 0.25 },
        b: { closed: 50, target: null, attainment: null },
        c: { closed: 0, target: 100, attainment: 0 },
      }),
    ).toEqual({ closed: 150, target: 500 });
  });

  it("has no target when no rep has one", () => {
    expect(quarterTotals({ a: { closed: 100, target: null, attainment: null } })).toEqual({
      closed: 100,
      target: null,
    });
    expect(quarterTotals(undefined)).toEqual({ closed: 0, target: null });
  });
});

describe("leadToWon", () => {
  it("is the last funnel step over the first", () => {
    expect(
      leadToWon([
        { step: "QUALIFY", label: "Qualify", count: 120, fromPrevious: null },
        { step: "WON", label: "Won", count: 11, fromPrevious: 0.1 },
      ]),
    ).toEqual({ won: 11, entered: 120, rate: 11 / 120 });
  });

  it("is null with no deals", () => {
    expect(leadToWon([])).toEqual({ won: 0, entered: 0, rate: null });
    expect(
      leadToWon([
        { step: "QUALIFY", label: "Qualify", count: 0, fromPrevious: null },
        { step: "WON", label: "Won", count: 0, fromPrevious: null },
      ]).rate,
    ).toBeNull();
  });
});

// Page review: the key figures on the Sales tab name the organisation's own records, not "deals".
describe("salesKpiLabels", () => {
  const figures = { open: 4, won: 11, entered: 120, staleDays: 30 };

  it("a B2B organisation reads its own words", () => {
    expect(salesKpiLabels(resolveVocabulary("b2b"), figures)).toEqual({
      open: "Open pipeline, 4 open opportunities",
      conversion: "Lead to won, 11 of 120 opportunities",
      stale: "Stale opportunities, no activity for 30+ days",
    });
  });

  it("a school reads enquiries and admissions", () => {
    expect(salesKpiLabels(resolveVocabulary("school"), figures)).toEqual({
      open: "Open pipeline, 4 open admissions",
      conversion: "Enquiry to won, 11 of 120 admissions",
      stale: "Stale admissions, no activity for 30+ days",
    });
  });

  it("counts one record in the singular", () => {
    const one = salesKpiLabels(resolveVocabulary("school"), {
      ...figures,
      open: 1,
      won: 1,
      entered: 1,
    });
    expect(one.open).toBe("Open pipeline, 1 open admission");
    expect(one.conversion).toBe("Enquiry to won, 1 of 1 admission");
  });
});
