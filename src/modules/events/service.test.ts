import { describe, expect, it } from "vitest";

import {
  attendanceSummary,
  checkInOpen,
  lapsedAttendees,
  matchAttendee,
  phoneKey,
} from "./service";

// E21-13: events and attendance. Pure rules only.

describe("checkInOpen", () => {
  const ev = {
    startsAt: new Date("2026-12-13T09:00:00Z"),
    endsAt: new Date("2026-12-13T11:00:00Z"),
  };

  it("opens two hours before the start and closes two hours after the end", () => {
    expect(checkInOpen(ev, new Date("2026-12-13T06:59:00Z"))).toBe(false);
    expect(checkInOpen(ev, new Date("2026-12-13T07:00:00Z"))).toBe(true);
    expect(checkInOpen(ev, new Date("2026-12-13T12:59:00Z"))).toBe(true);
    expect(checkInOpen(ev, new Date("2026-12-13T13:01:00Z"))).toBe(false);
  });

  it("without an end, stays open six hours after the start", () => {
    const open = { startsAt: ev.startsAt, endsAt: null };
    expect(checkInOpen(open, new Date("2026-12-13T14:59:00Z"))).toBe(true);
    expect(checkInOpen(open, new Date("2026-12-13T15:01:00Z"))).toBe(false);
  });
});

describe("phoneKey", () => {
  it("compares the last nine digits, so 0977 and +260977 match", () => {
    expect(phoneKey("+260 977 123 456")).toBe("977123456");
    expect(phoneKey("0977-123-456")).toBe("977123456");
    expect(phoneKey("12")).toBeNull();
    expect(phoneKey(null)).toBeNull();
  });
});

describe("matchAttendee", () => {
  const people = [
    { id: "a", name: "Mary Tembo", phone: "0977123456", email: null },
    { id: "b", name: "John Banda", phone: null, email: "john@example.org" },
    { id: "c", name: "John Banda", phone: null, email: null },
  ];

  it("matches by phone first", () => {
    expect(matchAttendee(people, { name: "M Tembo", phone: "+260977123456" })).toBe("a");
  });

  it("matches a name only when exactly one person has it", () => {
    expect(matchAttendee(people, { name: "  mary   tembo " })).toBe("a");
    expect(matchAttendee(people, { name: "John Banda" })).toBeNull();
    expect(matchAttendee(people, { name: "Nobody" })).toBeNull();
  });
});

describe("attendanceSummary", () => {
  it("counts registered and attended, with the rate and room left", () => {
    expect(
      attendanceSummary(
        [{ status: "ATTENDED" }, { status: "ATTENDED" }, { status: "REGISTERED" }],
        10,
      ),
    ).toEqual({ registered: 3, attended: 2, rate: 67, left: 7 });
    expect(attendanceSummary([], null)).toEqual({
      registered: 0,
      attended: 0,
      rate: 0,
      left: null,
    });
  });
});

describe("lapsedAttendees", () => {
  // Five past events, newest first; who came to each.
  const events = [
    { id: "e5", attended: ["a"] },
    { id: "e4", attended: ["a"] },
    { id: "e3", attended: ["a", "b"] },
    { id: "e2", attended: ["a", "b", "c"] },
    { id: "e1", attended: ["b", "c"] },
  ];

  it("finds regulars who missed the last few events", () => {
    expect(lapsedAttendees(events, { missed: 2, before: 2 })).toEqual([
      { contactId: "b", attendedBefore: 3 },
      { contactId: "c", attendedBefore: 2 },
    ]);
    expect(lapsedAttendees(events, { missed: 2, before: 3 })).toEqual([
      { contactId: "b", attendedBefore: 3 },
    ]);
  });

  it("is empty when there are too few events to tell", () => {
    expect(lapsedAttendees(events.slice(0, 2), { missed: 2, before: 2 })).toEqual([]);
  });
});
