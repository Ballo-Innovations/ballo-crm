import { describe, expect, it } from "vitest";

import {
  DEFAULT_HANDOVER_STEPS,
  daysBetween,
  isOverdue,
  lifecycleOnLive,
  lifecycleOnWin,
  medianDaysToLive,
  parseStepLines,
  planItems,
  readSteps,
  statusOf,
  stepLines,
  stepsForDeal,
} from "./service";

// E19-04: the checklist a won deal gets, the lifecycle moves, status and the overdue rule.
const WON = new Date("2026-12-01T09:00:00Z");
const day = (n: number) => new Date(WON.getTime() + n * 86_400_000);

describe("which steps a won deal gets", () => {
  const templates = [
    {
      productCode: "FIB",
      steps: [
        { label: "Survey the route", dueDays: 5 },
        { label: "Kick-off", dueDays: 2 },
      ],
    },
    {
      productCode: "VOICE",
      steps: [
        { label: "Port numbers", dueDays: 10 },
        { label: "kick-off", dueDays: 1 },
      ],
    },
    { productCode: null, steps: [{ label: "Default step", dueDays: 4 }] },
  ];

  it("joins each product's own steps, keeps a step named twice once with the earlier date", () => {
    expect(stepsForDeal(templates, ["FIB", "VOICE"])).toEqual([
      { label: "Kick-off", dueDays: 1 },
      { label: "Survey the route", dueDays: 5 },
      { label: "Port numbers", dueDays: 10 },
    ]);
  });

  it("falls back to the saved default, then the built-in one", () => {
    expect(stepsForDeal(templates, ["CLOUD"])).toEqual([{ label: "Default step", dueDays: 4 }]);
    expect(stepsForDeal([], [])).toEqual([...DEFAULT_HANDOVER_STEPS]);
  });

  it("ignores stored steps that do not read as steps", () => {
    expect(readSteps("nope")).toEqual([]);
    expect(
      readSteps([null, { label: " " }, { label: "Go", dueDays: -2 }, { label: "Ok", dueDays: 3 }]),
    ).toEqual([
      { label: "Go", dueDays: 0 },
      { label: "Ok", dueDays: 3 },
    ]);
  });

  it("plans each step from the win day, owned by the delivery owner", () => {
    expect(planItems([{ label: "A", dueDays: 3 }], WON, "u1")).toEqual([
      { position: 0, label: "A", dueAt: day(3), ownerId: "u1" },
    ]);
  });
});

describe("lifecycle", () => {
  it("a win moves a prospect or a churned customer to onboarding; others stay", () => {
    expect(lifecycleOnWin("PROSPECT")).toBe("ONBOARDING");
    expect(lifecycleOnWin("CHURNED")).toBe("ONBOARDING");
    expect(lifecycleOnWin("ACTIVE")).toBeNull();
    expect(lifecycleOnWin("AT_RISK")).toBeNull();
    expect(lifecycleOnWin("ONBOARDING")).toBeNull();
  });

  it("going live moves onboarding to active, and nothing else", () => {
    expect(lifecycleOnLive("ONBOARDING")).toBe("ACTIVE");
    expect(lifecycleOnLive("AT_RISK")).toBeNull();
  });
});

describe("status, overdue and timing", () => {
  it("not started, in progress, live when every step is done", () => {
    expect(statusOf([])).toBe("OPEN");
    expect(statusOf([{ done: false }, { done: false }])).toBe("OPEN");
    expect(statusOf([{ done: true }, { done: false }])).toBe("IN_PROGRESS");
    expect(statusOf([{ done: true }, { done: true }])).toBe("DONE");
  });

  it("a step is overdue once its date has passed and it is not done", () => {
    expect(isOverdue({ done: false, dueAt: day(1) }, day(2))).toBe(true);
    expect(isOverdue({ done: true, dueAt: day(1) }, day(2))).toBe(false);
    expect(isOverdue({ done: false, dueAt: day(3) }, day(2))).toBe(false);
    expect(isOverdue({ done: false, dueAt: null }, day(2))).toBe(false);
  });

  it("median days from won to live, over handovers that went live", () => {
    expect(medianDaysToLive([])).toBeNull();
    expect(
      medianDaysToLive([
        { wonAt: WON, liveAt: day(10) },
        { wonAt: WON, liveAt: day(20) },
        { wonAt: WON, liveAt: null },
      ]),
    ).toBe(15);
    expect(daysBetween(WON, day(3))).toBe(3);
    expect(daysBetween(day(3), WON)).toBe(0);
  });
});

describe("the Settings text", () => {
  it("reads one step a line, 'label | days', a missing number meaning the win day", () => {
    expect(parseStepLines("Kick-off | 3\n\n  Install|21 \nWelcome pack")).toEqual([
      { label: "Kick-off", dueDays: "3" },
      { label: "Install", dueDays: "21" },
      { label: "Welcome pack", dueDays: "0" },
    ]);
    expect(stepLines([{ label: "A", dueDays: 2 }])).toBe("A | 2");
  });
});
