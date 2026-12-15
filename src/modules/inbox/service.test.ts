import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  PRESENCE_WINDOW_MS,
  canAssign,
  checkClaim,
  durationLabel,
  inView,
  isOverdue,
  mayRelease,
  median,
  otherReplying,
  rangeOf,
  responseSamples,
  responseStats,
  threadStatus,
  waitingSince,
  type TimedMessage,
} from "./service";

// E14-09, E21-11: a conversation's status, the customer's wait and when it is overdue, who may
// take a conversation, who else is writing, and the response times per rep.
const at = (iso: string) => new Date(iso);
const T0 = at("2026-12-07T08:00:00Z");
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

describe("threadStatus", () => {
  it("is open when the customer spoke last", () => {
    expect(threadStatus({ lastAt: min(5), lastDirection: "in", closedAt: null })).toBe("OPEN");
  });

  it("is waiting when we spoke last", () => {
    expect(threadStatus({ lastAt: min(5), lastDirection: "out", closedAt: null })).toBe("WAITING");
  });

  it("is closed while nothing has been said since it was closed", () => {
    expect(threadStatus({ lastAt: min(5), lastDirection: "in", closedAt: min(6) })).toBe("CLOSED");
    expect(threadStatus({ lastAt: min(5), lastDirection: "out", closedAt: min(5) })).toBe("CLOSED");
  });

  it("reopens when a message comes after it was closed", () => {
    expect(threadStatus({ lastAt: min(9), lastDirection: "in", closedAt: min(6) })).toBe("OPEN");
    expect(threadStatus({ lastAt: min(9), lastDirection: "out", closedAt: min(6) })).toBe(
      "WAITING",
    );
  });
});

describe("the customer's wait", () => {
  it("starts at the first message since our last reply", () => {
    expect(
      waitingSince([
        { direction: "in", at: min(0) },
        { direction: "out", at: min(4) },
        { direction: "in", at: min(10) },
        { direction: "in", at: min(12) },
      ]),
    ).toEqual(min(10));
  });

  it("does not depend on the order the messages are given in", () => {
    expect(
      waitingSince([
        { direction: "in", at: min(12) },
        { direction: "out", at: min(4) },
        { direction: "in", at: min(10) },
      ]),
    ).toEqual(min(10));
  });

  it("is over once we have replied, and never started with nothing said", () => {
    expect(
      waitingSince([
        { direction: "in", at: min(0) },
        { direction: "out", at: min(4) },
      ]),
    ).toBeNull();
    expect(waitingSince([])).toBeNull();
    expect(waitingSince([{ direction: "out", at: min(1) }])).toBeNull();
  });

  it("is overdue only past the organisation's response time", () => {
    expect(isOverdue(min(0), min(60), 60)).toBe(false);
    expect(isOverdue(min(0), min(61), 60)).toBe(true);
    expect(isOverdue(min(0), min(20), 15)).toBe(true);
    expect(isOverdue(null, min(600), 60)).toBe(false);
  });

  it("is shown in minutes, hours and days", () => {
    expect(durationLabel(20_000)).toBe("under a minute");
    expect(durationLabel(12 * 60_000)).toBe("12 min");
    expect(durationLabel(59 * 60_000)).toBe("59 min");
    expect(durationLabel(60 * 60_000)).toBe("1 h");
    expect(durationLabel(47 * 3_600_000)).toBe("47 h");
    expect(durationLabel(48 * 3_600_000)).toBe("2 d");
    expect(durationLabel(-5)).toBe("under a minute");
  });
});

describe("views", () => {
  const me = { id: "me" };
  const team = new Set(["me", "mate"]);

  it("Mine is what the viewer holds", () => {
    expect(inView("mine", { assigneeId: "me" }, me, team)).toBe(true);
    expect(inView("mine", { assigneeId: "mate" }, me, team)).toBe(false);
    expect(inView("mine", { assigneeId: null }, me, team)).toBe(false);
  });

  it("Unassigned is what nobody holds", () => {
    expect(inView("unassigned", { assigneeId: null }, me, team)).toBe(true);
    expect(inView("unassigned", { assigneeId: "me" }, me, team)).toBe(false);
  });

  it("Team is what the viewer's team holds, not other teams and not unassigned", () => {
    expect(inView("team", { assigneeId: "mate" }, me, team)).toBe(true);
    expect(inView("team", { assigneeId: "me" }, me, team)).toBe(true);
    expect(inView("team", { assigneeId: "stranger" }, me, team)).toBe(false);
    expect(inView("team", { assigneeId: null }, me, team)).toBe(false);
  });

  it("All is everything", () => {
    expect(inView("all", { assigneeId: "stranger" }, me, team)).toBe(true);
    expect(inView("all", { assigneeId: null }, me, team)).toBe(true);
  });
});

describe("taking and giving a conversation", () => {
  const rep = { id: "rep", role: Role.REP };
  const manager = { id: "mgr", role: Role.MANAGER };

  it("anyone may claim one that nobody has", () => {
    expect(checkClaim({ assigneeId: null }, rep)).toEqual({ ok: true });
  });

  it("a rep cannot take one from under a colleague", () => {
    expect(checkClaim({ assigneeId: "other" }, rep)).toEqual({ ok: false, reason: "TAKEN" });
  });

  it("claiming your own is fine, and a manager may take any", () => {
    expect(checkClaim({ assigneeId: "rep" }, rep)).toEqual({ ok: true });
    expect(checkClaim({ assigneeId: "other" }, manager)).toEqual({ ok: true });
  });

  it("only managers and admins give conversations away", () => {
    expect(canAssign(Role.MANAGER)).toBe(true);
    expect(canAssign(Role.ADMIN)).toBe(true);
    expect(canAssign(Role.REP)).toBe(false);
    expect(canAssign(Role.MARKETING)).toBe(false);
    expect(canAssign(Role.READONLY)).toBe(false);
  });

  it("a rep lets go of their own only", () => {
    expect(mayRelease({ assigneeId: "rep" }, rep)).toBe(true);
    expect(mayRelease({ assigneeId: "other" }, rep)).toBe(false);
    expect(mayRelease({ assigneeId: "other" }, manager)).toBe(true);
  });
});

describe("who else is writing", () => {
  const now = min(10);
  const fresh = new Date(now.getTime() - 5_000);

  it("names the other person while their mark is fresh", () => {
    expect(otherReplying({ replyingById: "mate", replyingAt: fresh }, "me", now)).toBe("mate");
  });

  it("is nobody when the mark is the viewer's own", () => {
    expect(otherReplying({ replyingById: "me", replyingAt: fresh }, "me", now)).toBeNull();
  });

  it("is nobody once the mark has lapsed", () => {
    const stale = new Date(now.getTime() - PRESENCE_WINDOW_MS - 1);
    expect(otherReplying({ replyingById: "mate", replyingAt: stale }, "me", now)).toBeNull();
  });

  it("is nobody when there is no mark", () => {
    expect(otherReplying({ replyingById: null, replyingAt: null }, "me", now)).toBeNull();
  });
});

describe("response times", () => {
  const thread: TimedMessage[] = [
    { direction: "in", at: min(0), byId: null },
    { direction: "in", at: min(2), byId: null },
    { direction: "out", at: min(10), byId: "a" },
    { direction: "out", at: min(11), byId: "a" },
    { direction: "in", at: min(30), byId: null },
    { direction: "out", at: min(50), byId: "b" },
    { direction: "in", at: min(90), byId: null },
  ];

  it("times each wait from the customer's first unanswered message to our reply", () => {
    expect(responseSamples(thread)).toEqual([
      { repId: "a", askedAt: min(0), ms: 10 * 60_000, first: true },
      { repId: "b", askedAt: min(30), ms: 20 * 60_000, first: false },
    ]);
  });

  it("ignores a message we sent before the customer ever wrote", () => {
    expect(
      responseSamples([
        { direction: "out", at: min(0), byId: "a" },
        { direction: "in", at: min(5), byId: null },
        { direction: "out", at: min(8), byId: "a" },
      ]),
    ).toEqual([{ repId: "a", askedAt: min(5), ms: 3 * 60_000, first: true }]);
  });

  it("does not credit an automatic reply to anyone, and it still ends the wait", () => {
    expect(
      responseSamples([
        { direction: "in", at: min(0), byId: null },
        { direction: "out", at: min(1), byId: null },
        { direction: "out", at: min(9), byId: "a" },
        { direction: "in", at: min(20), byId: null },
        { direction: "out", at: min(26), byId: "a" },
      ]),
    ).toEqual([{ repId: "a", askedAt: min(20), ms: 6 * 60_000, first: false }]);
  });

  it("takes the middle value, or the mean of the two middle values", () => {
    expect(median([])).toBeNull();
    expect(median([7])).toBe(7);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([10, 2, 4, 8])).toBe(6);
  });

  it("gives each rep their medians over the range, busiest first", () => {
    const samples = [
      { repId: "a", askedAt: min(0), ms: 10, first: true },
      { repId: "a", askedAt: min(1), ms: 30, first: false },
      { repId: "a", askedAt: min(2), ms: 50, first: true },
      { repId: "b", askedAt: min(3), ms: 40, first: false },
      // Before the range.
      { repId: "b", askedAt: min(-10), ms: 999, first: true },
      // At the end of the range: the end is not included.
      { repId: "b", askedAt: min(60), ms: 999, first: true },
    ];
    expect(responseStats(samples, { from: min(0), to: min(60) })).toEqual([
      { repId: "a", replies: 3, firstResponses: 2, firstMedianMs: 30, replyMedianMs: 30 },
      { repId: "b", replies: 1, firstResponses: 0, firstMedianMs: null, replyMedianMs: 40 },
    ]);
  });

  it("reads a date range with both days included, and defaults to the last 30 days", () => {
    const now = at("2026-12-14T15:00:00Z");
    expect(rangeOf("2026-12-01", "2026-12-07", now)).toEqual({
      from: at("2026-12-01T00:00:00Z"),
      to: at("2026-12-08T00:00:00Z"),
      fromDay: "2026-12-01",
      toDay: "2026-12-07",
    });
    expect(rangeOf(null, null, now)).toMatchObject({ fromDay: "2026-11-15", toDay: "2026-12-14" });
    // Swapped or nonsense input still gives a range.
    expect(rangeOf("2026-12-07", "2026-12-01", now)).toMatchObject({
      fromDay: "2026-12-01",
      toDay: "2026-12-07",
    });
    expect(rangeOf("yesterday", "2026-13-45", now)).toMatchObject({ toDay: "2026-12-14" });
  });
});
