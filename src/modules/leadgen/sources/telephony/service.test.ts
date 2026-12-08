import { describe, expect, it } from "vitest";

import items from "./fixtures/items.json";
import { callerNumber, callSummary, callEventSchema, parseCallEvents } from "./service";

// E13-23: the parse of the telephony adapter's call events.
describe("callerNumber", () => {
  it("reads a local or international number as E.164", () => {
    expect(callerNumber("0966 512 330")).toBe("+260966512330");
    expect(callerNumber("+260 977 410 201")).toBe("+260977410201");
  });

  it.each(["", "   ", "anonymous", "Withheld", "PRIVATE", "restricted", "unknown", "abc"])(
    "treats %j as withheld",
    (from) => {
      expect(callerNumber(from)).toBeNull();
    },
  );

  it("treats a missing caller id as withheld", () => {
    expect(callerNumber(null)).toBeNull();
    expect(callerNumber(undefined)).toBeNull();
  });
});

describe("callSummary", () => {
  const base = { id: "c1", direction: "inbound", startedAt: "2026-12-08T07:42:10Z" };

  it("says a call was missed and when", () => {
    const e = callEventSchema.parse({ ...base, answered: false });
    expect(callSummary(e)).toBe("Missed call at 2026-12-08T07:42:10Z.");
  });

  it("says a call was answered, when and how long it took", () => {
    expect(
      callSummary(callEventSchema.parse({ ...base, answered: true, durationSeconds: 184 })),
    ).toBe("Answered call at 2026-12-08T07:42:10Z, 3 min.");
    expect(
      callSummary(callEventSchema.parse({ ...base, answered: true, durationSeconds: 40 })),
    ).toBe("Answered call at 2026-12-08T07:42:10Z, 40 s.");
  });
});

describe("parseCallEvents", () => {
  it("turns the recorded events into PHONE items, skipping withheld and outbound calls", () => {
    const out = parseCallEvents({ events: items });
    expect(out.map((i) => i.channelRef)).toEqual([
      "call:call-0001",
      "call:call-0002",
      "call:call-0003",
    ]);
    expect(out.every((i) => i.channel === "PHONE")).toBe(true);
  });

  it("keeps the number, the time and whether it was answered", () => {
    const [missed, answered] = parseCallEvents(items);
    expect(missed).toMatchObject({
      phone: "+260977410201",
      message: "Missed call at 2026-12-08T07:42:10Z.",
      takenByEmail: null,
      raw: { startedAt: "2026-12-08T07:42:10Z", answered: false },
    });
    expect(answered).toMatchObject({
      phone: "+260966512330",
      takenByEmail: "mutale.rep@kafue-telecom.example.zm",
      raw: { answered: true, durationSeconds: 184 },
    });
  });

  it("gives repeat calls from one number their own reference and the same phone", () => {
    const out = parseCallEvents(items);
    const repeat = out.filter((i) => i.phone === "+260977410201");
    expect(repeat.map((i) => i.channelRef)).toEqual(["call:call-0001", "call:call-0003"]);
  });

  it("names no owner for a missed call, even when the provider names an agent", () => {
    const [item] = parseCallEvents({
      id: 9,
      from: "0977000111",
      startedAt: "2026-12-08T10:00:00Z",
      answered: false,
      agentEmail: "rep@example.zm",
    });
    expect(item).toMatchObject({ channelRef: "call:9", takenByEmail: null });
  });

  it("makes nothing for a withheld number", () => {
    expect(
      parseCallEvents({ id: "w", from: "withheld", startedAt: "2026-12-08T10:00:00Z" }),
    ).toEqual([]);
  });

  it("refuses a delivery it cannot read, so the provider can retry", () => {
    expect(() => parseCallEvents("nope")).toThrow();
    expect(() => parseCallEvents({ events: [{ id: "x", from: "0977000111" }] })).toThrow();
  });
});
