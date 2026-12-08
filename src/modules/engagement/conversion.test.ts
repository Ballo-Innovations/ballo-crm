import type { EngagementType } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { engagementConversion } from "./service";

const day = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 86_400_000);
const deal = (accountId: string, won: boolean, closeDay = 0) => ({
  accountId,
  won,
  closeDate: day(closeDay),
});
const ev = (accountId: string, type: EngagementType, onDay: number) => ({
  accountId,
  type,
  occurredAt: day(onDay),
});

describe("engagementConversion", () => {
  it("compares the win rate of deals with each experience against deals with none", () => {
    const r = engagementConversion(
      [deal("a", true), deal("b", true), deal("c", false), deal("d", false), deal("e", true)],
      [ev("a", "DC_TOUR", -10), ev("b", "DC_TOUR", -5), ev("c", "DEMO", -3), ev("e", "CALL", -1)],
    );
    expect(r.closed).toBe(5);
    expect(r.byType.find((t) => t.type === "DC_TOUR")!.rate).toEqual({ won: 2, lost: 0, rate: 1 });
    expect(r.byType.find((t) => t.type === "DEMO")!.rate).toEqual({ won: 0, lost: 1, rate: 0 });
    // d had nothing; e only had a call, which is not an experience.
    expect(r.noExperience).toEqual({ won: 1, lost: 1, rate: 0.5 });
  });

  it("counts only engagement before the close date and inside the lookback", () => {
    const r = engagementConversion(
      [deal("a", true, 0)],
      [ev("a", "DC_TOUR", 1), ev("a", "DEMO", -181), ev("a", "MEETING", 0)],
    );
    expect(r.byType.find((t) => t.type === "DC_TOUR")!.rate.rate).toBeNull();
    expect(r.byType.find((t) => t.type === "DEMO")!.rate.rate).toBeNull();
    expect(r.byType.find((t) => t.type === "MEETING")!.rate.won).toBe(1);
    expect(r.byTouches.find((b) => b.bucket === "few")!.rate.won).toBe(1);
  });

  it("buckets deals by touches of any kind", () => {
    const many = Array.from({ length: 6 }, (_, i) => ev("m", "CALL", -i - 1));
    const r = engagementConversion(
      [deal("z", false), deal("m", true), deal("s", true)],
      [...many, ev("s", "NOTE", -1), ev("s", "SMS", -2), ev("s", "CALL", -3)],
    );
    const by = Object.fromEntries(r.byTouches.map((b) => [b.bucket, b.rate]));
    expect(by.none).toEqual({ won: 0, lost: 1, rate: 0 });
    expect(by.some).toEqual({ won: 1, lost: 0, rate: 1 });
    expect(by.many).toEqual({ won: 1, lost: 0, rate: 1 });
    expect(by.few.rate).toBeNull();
  });

  it("names the best experience only with enough deals, and its multiple of the baseline", () => {
    const deals = [
      deal("t1", true),
      deal("t2", true),
      deal("t3", false),
      deal("n1", true),
      deal("n2", false),
      deal("n3", false),
      deal("d1", true),
    ];
    const events = [ev("t1", "DC_TOUR", -1), ev("t2", "DC_TOUR", -1), ev("t3", "DC_TOUR", -1)];
    events.push(ev("d1", "DEMO", -1));
    const r = engagementConversion(deals, events);
    // The demo is 1 of 1 (100%) but too few deals; the tour is 2 of 3.
    expect(r.best).toEqual({ type: "DC_TOUR", rate: 2 / 3, multiple: 2 });
  });

  it("has no best and no rates when nothing closed", () => {
    const r = engagementConversion([], []);
    expect(r.closed).toBe(0);
    expect(r.best).toBeNull();
    expect(r.noExperience.rate).toBeNull();
  });
});
