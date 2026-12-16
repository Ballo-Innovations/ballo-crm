import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { FIRST_RESPONSE_HOURS } from "@/modules/leadalerts/service";

import { leadOrder } from "./nurture";
import {
  compactAge,
  isMoveStatus,
  LEAD_QUICK_CHANGE,
  leadListToQuery,
  leadMoveBlock,
  leadPageSort,
  leadTabCounts,
  leadTabOf,
  leadTabStatuses,
  median,
  ownerFilterLabel,
  owesReply,
  pageAcrossGroups,
  parseLeadListParams,
  parseLeadMove,
  planLeadMove,
  planLeadUndo,
  replyByAt,
  replyFirstOrder,
  replyMinutes,
  replyState,
  shortDuration,
  untimedLateBefore,
  type LeadMoveFields,
} from "./service";
import { DISQUALIFY_REASONS, LEAD_TABS, leadAssignSchema, leadBulkSchema } from "./types";

// Leads page review (16 Dec 2026): the respond-first list and the status board.
const NOW = new Date("2026-12-15T08:40:00Z"); // 10:40 in Lusaka
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const HOURS = FIRST_RESPONSE_HOURS * 60;

function fieldsOf(err: unknown): Record<string, string> | undefined {
  expect(err).toBeInstanceOf(AppError);
  return (err as AppError).fields;
}
function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("expected an error");
}

describe("the first-reply clock", () => {
  it("is the lead's own reply-by time, else the standard time after it came in", () => {
    const own = new Date("2026-12-15T10:00:00Z");
    expect(replyByAt({ createdAt: minutesAgo(30), slaDueAt: own })).toEqual(own);
    expect(replyByAt({ createdAt: minutesAgo(30), slaDueAt: null })).toEqual(
      new Date(minutesAgo(30).getTime() + FIRST_RESPONSE_HOURS * 3_600_000),
    );
    expect(replyByAt({ createdAt: minutesAgo(30) })).toEqual(replyByAt({ createdAt: minutesAgo(30), slaDueAt: null }));
    expect(untimedLateBefore(NOW)).toEqual(minutesAgo(HOURS));
  });

  it("is owed only by a new lead nobody has reached", () => {
    expect(owesReply({ status: "NEW", firstTouchAt: null })).toBe(true);
    expect(owesReply({ status: "NEW" })).toBe(true);
    expect(owesReply({ status: "NEW", firstTouchAt: minutesAgo(5) })).toBe(false);
    expect(owesReply({ status: "CONTACTED", firstTouchAt: null })).toBe(false);
    expect(owesReply({ status: "NURTURE", firstTouchAt: null })).toBe(false);
  });

  it("says overdue by how long, or due in how long, solid within the last hour", () => {
    const late = { status: "NEW", createdAt: minutesAgo(190), slaDueAt: minutesAgo(70) };
    expect(replyState(late, NOW)).toEqual({ kind: "overdue", minutes: 70 });
    const soon = { status: "NEW", createdAt: minutesAgo(70), slaDueAt: new Date(NOW.getTime() + 50 * 60_000) };
    expect(replyState(soon, NOW)).toEqual({ kind: "due", minutes: 50, soon: true });
    const later = { status: "NEW", createdAt: minutesAgo(45), slaDueAt: new Date(NOW.getTime() + 75 * 60_000) };
    expect(replyState(later, NOW)).toEqual({ kind: "due", minutes: 75, soon: false });
    // No time of its own: the standard hours after it came in.
    expect(replyState({ status: "NEW", createdAt: minutesAgo(HOURS + 30) }, NOW)).toEqual({
      kind: "overdue",
      minutes: 30,
    });
    // Right on the time counts as overdue, never "due in 0m".
    expect(replyState({ status: "NEW", createdAt: NOW, slaDueAt: NOW }, NOW)).toEqual({
      kind: "overdue",
      minutes: 1,
    });
  });

  it("says when a nurtured lead comes back, how fast a reply went, or that none has", () => {
    const at = new Date("2027-01-15T07:00:00Z");
    expect(
      replyState({ status: "NURTURE", createdAt: minutesAgo(900), revisitAt: at, firstTouchAt: minutesAgo(700) }, NOW),
    ).toEqual({ kind: "revisit", at });
    expect(
      replyState({ status: "CONTACTED", createdAt: minutesAgo(100), firstTouchAt: minutesAgo(58) }, NOW),
    ).toEqual({ kind: "replied", minutes: 42 });
    expect(replyState({ status: "QUALIFIED", createdAt: minutesAgo(100), firstTouchAt: null }, NOW)).toEqual({
      kind: "none",
    });
    expect(replyMinutes(minutesAgo(10), minutesAgo(20))).toBe(0);
  });
});

describe("short times", () => {
  it("writes a length the short way", () => {
    expect(shortDuration(0)).toBe("0m");
    expect(shortDuration(42)).toBe("42m");
    expect(shortDuration(-70)).toBe("1h 10m");
    expect(shortDuration(120)).toBe("2h");
    expect(shortDuration(150)).toBe("2h 30m");
    expect(shortDuration(60 * 24 * 3 + 5)).toBe("3d");
  });

  it("writes a lead's age the short way", () => {
    expect(compactAge(minutesAgo(5), NOW)).toBe("5m");
    expect(compactAge(minutesAgo(190), NOW)).toBe("3h");
    expect(compactAge(minutesAgo(60 * 24 * 12 + 1), NOW)).toBe("12d");
    // A clock a little ahead never shows a negative age.
    expect(compactAge(new Date(NOW.getTime() + 60_000), NOW)).toBe("0m");
  });

  it("takes the middle value, rounding the mean of two", () => {
    expect(median([])).toBeNull();
    expect(median([42])).toBe(42);
    expect(median([300, 5, 42])).toBe(42);
    expect(median([5, 42, 70, 300])).toBe(56);
  });
});

describe("reply-first order", () => {
  const lead = (id: string, createdMinutesAgo: number, slaInMinutes?: number) => ({
    id,
    createdAt: minutesAgo(createdMinutesAgo),
    slaDueAt: slaInMinutes === undefined ? null : new Date(NOW.getTime() + slaInMinutes * 60_000),
  });

  it("puts the earliest reply-by first, whether the time is the lead's own or the standard one", () => {
    const order = replyFirstOrder([
      lead("due-later", 45, 75),
      lead("most-overdue", HOURS + 200),
      lead("overdue", 190, -70),
      lead("due-soon", 70, 50),
    ]).map((l) => l.id);
    expect(order).toEqual(["most-overdue", "overdue", "due-soon", "due-later"]);
  });

  it("breaks a tie by the newest, then by id", () => {
    const a = lead("a", 100, 30);
    const b = lead("b", 50, 30);
    const c = { ...lead("c", 50, 30) };
    expect(replyFirstOrder([a, b]).map((l) => l.id)).toEqual(["b", "a"]);
    expect(replyFirstOrder([b, c]).map((l) => l.id)).toEqual(["c", "b"]);
    expect(replyFirstOrder([c, b]).map((l) => l.id)).toEqual(["c", "b"]);
    expect(replyFirstOrder([c, c]).map((l) => l.id)).toEqual(["c", "c"]);
  });

  it("pages across the groups in turn", () => {
    expect(pageAcrossGroups([3, 5, 2], 0, 25)).toEqual([
      { skip: 0, take: 3 },
      { skip: 0, take: 5 },
      { skip: 0, take: 2 },
    ]);
    expect(pageAcrossGroups([3, 5, 2], 2, 4)).toEqual([
      { skip: 2, take: 1 },
      { skip: 0, take: 3 },
      { skip: 0, take: 0 },
    ]);
    expect(pageAcrossGroups([3, 5, 2], 9, 4)).toEqual([
      { skip: 3, take: 0 },
      { skip: 5, take: 0 },
      { skip: 1, take: 1 },
    ]);
    expect(pageAcrossGroups([0, 0], 0, 25)).toEqual([
      { skip: 0, take: 0 },
      { skip: 0, take: 0 },
    ]);
  });
});

describe("the list's tabs, owner filter and sort", () => {
  it("maps each tab to its statuses and back", () => {
    expect(leadTabStatuses("ALL")).toEqual([]);
    expect(leadTabStatuses("NEW")).toEqual(["NEW"]);
    expect(leadTabStatuses("CLOSED")).toEqual(["CONVERTED", "DISQUALIFIED"]);
    for (const tab of LEAD_TABS) expect(leadTabOf(leadTabStatuses(tab))).toBe(tab);
    expect(leadTabOf(["DISQUALIFIED", "CONVERTED"])).toBe("CLOSED");
    expect(leadTabOf(["NEW", "CONTACTED"])).toBeNull();
  });

  it("counts each tab; All leaves nurtured leads out, Closed adds converted and disqualified", () => {
    expect(
      leadTabCounts({ NEW: 6, CONTACTED: 3, QUALIFIED: 3, NURTURE: 2, CONVERTED: 1, DISQUALIFIED: 1 }),
    ).toEqual({ ALL: 14, NEW: 6, CONTACTED: 3, QUALIFIED: 3, NURTURE: 2, CLOSED: 2 });
    expect(leadTabCounts({})).toEqual({
      ALL: 0,
      NEW: 0,
      CONTACTED: 0,
      QUALIFIED: 0,
      NURTURE: 0,
      CLOSED: 0,
    });
  });

  it("keeps the owner filter and the new sorts in the URL only when set", () => {
    expect("owner" in parseLeadListParams({})).toBe(false);
    expect("owner" in parseLeadListParams({ owner: "someone" })).toBe(false);
    expect(parseLeadListParams({ owner: "me" }).owner).toBe("me");
    expect(parseLeadListParams({ owner: ["none", "me"] }).owner).toBe("none");
    for (const sort of ["reply", "fit", "newest"]) {
      expect(parseLeadListParams({ sort }).sort).toBe(sort);
    }
    expect(leadListToQuery(parseLeadListParams({ owner: "none", sort: "fit", status: "NEW" }))).toEqual({
      owner: "none",
      sort: "fit",
      status: "NEW",
    });
    expect(ownerFilterLabel("me")).toBe("yours");
    expect(ownerFilterLabel("none")).toBe("unassigned");
    expect(ownerFilterLabel(undefined)).toBeNull();
  });

  it("shows reply first unless a sort is picked, and nurtured leads by soonest revisit", () => {
    expect(leadPageSort({ status: [] })).toBe("reply");
    expect(leadPageSort({ status: ["NEW"] })).toBe("reply");
    expect(leadPageSort({ status: ["NURTURE"] })).toBe("revisit");
    expect(leadPageSort({ status: ["NURTURE"], sort: "fit" })).toBe("fit");
    expect(leadPageSort({ status: [], sort: "newest" })).toBe("newest");
  });

  it("orders best fit by score, unscored last; newest and reply read newest first", () => {
    expect(leadOrder({ status: [], sort: "fit" })).toEqual([
      { fitScore: { sort: "desc", nulls: "last" } },
      { createdAt: "desc" },
      { id: "desc" },
    ]);
    const newest = [{ createdAt: "desc" }, { id: "desc" }];
    expect(leadOrder({ status: [], sort: "newest" })).toEqual(newest);
    expect(leadOrder({ status: [], sort: "reply" })).toEqual(newest);
    expect(leadOrder({ status: ["NURTURE"], sort: "newest" })).toEqual(newest);
  });
});

describe("moves from the list and the board", () => {
  it("reads a plain move, a nurture with its date and a disqualify with its reason", () => {
    expect(parseLeadMove({ status: "CONTACTED" }, NOW)).toEqual({ status: "CONTACTED" });
    expect(parseLeadMove({ status: "NURTURE", revisitDate: "2027-01-15", reason: " Budget in January " }, NOW)).toEqual({
      status: "NURTURE",
      revisitAt: new Date("2027-01-15T07:00:00.000Z"),
      nurtureReason: "Budget in January",
    });
    expect(parseLeadMove({ status: "DISQUALIFIED", reason: ` ${DISQUALIFY_REASONS[0]} ` }, NOW)).toEqual({
      status: "DISQUALIFIED",
      reason: DISQUALIFY_REASONS[0],
    });
  });

  it("refuses a status it cannot move to, a nurture without a good date and a disqualify without a reason", () => {
    for (const status of ["CONVERTED", "SUGGESTED", "REJECTED", "", "nonsense"]) {
      expect(fieldsOf(caught(() => parseLeadMove({ status }, NOW)))?.status).toBeTruthy();
    }
    expect(fieldsOf(caught(() => parseLeadMove({ status: "NURTURE", revisitDate: "2026-12-15" }, NOW)))?.revisitDate).toBe(
      "Pick a date after today.",
    );
    expect(fieldsOf(caught(() => parseLeadMove({ status: "DISQUALIFIED", reason: "  " }, NOW)))?.reason).toBe(
      "Pick a reason, or say why in a few words.",
    );
    expect(fieldsOf(caught(() => parseLeadMove({ status: "DISQUALIFIED" }, NOW)))?.reason).toBeTruthy();
    expect(
      fieldsOf(caught(() => parseLeadMove({ status: "DISQUALIFIED", reason: "x".repeat(301) }, NOW)))?.reason,
    ).toBe("Keep the reason under 300 characters.");
  });

  it("will not move a converted lead or one still waiting for review", () => {
    expect(leadMoveBlock("CONVERTED")).toMatch(/converted/);
    expect(leadMoveBlock("SUGGESTED")).toMatch(/review queue/);
    expect(leadMoveBlock("REJECTED")).toMatch(/review queue/);
    for (const s of ["NEW", "CONTACTED", "QUALIFIED", "NURTURE", "DISQUALIFIED"] as const) {
      expect(leadMoveBlock(s)).toBeNull();
      expect(isMoveStatus(s)).toBe(true);
    }
    expect(isMoveStatus("CONVERTED")).toBe(false);
  });

  const fresh = { status: "NEW", firstTouchAt: null, rejectedReason: null } as const;

  it("stamps the first reply when a new lead becomes contacted or qualified, and keeps an earlier one", () => {
    expect(planLeadMove(fresh, { status: "CONTACTED" }, NOW)).toEqual({ status: "CONTACTED", firstTouchAt: NOW });
    expect(planLeadMove(fresh, { status: "QUALIFIED" }, NOW)).toEqual({ status: "QUALIFIED", firstTouchAt: NOW });
    const touched = { ...fresh, firstTouchAt: minutesAgo(30) };
    expect(planLeadMove(touched, { status: "QUALIFIED" }, NOW)).toEqual({ status: "QUALIFIED" });
    // Back to New keeps the first reply: the lead is not owed one again.
    expect(planLeadMove({ ...touched, status: "CONTACTED" }, { status: "NEW" }, NOW)).toEqual({ status: "NEW" });
  });

  it("parks with the date and reason, and leaving nurture clears the date but keeps the reason", () => {
    const at = new Date("2027-01-15T07:00:00Z");
    expect(planLeadMove(fresh, { status: "NURTURE", revisitAt: at, nurtureReason: null }, NOW)).toEqual({
      status: "NURTURE",
      revisitAt: at,
      nurtureReason: null,
    });
    expect(planLeadMove({ ...fresh, status: "NURTURE" }, { status: "QUALIFIED" }, NOW)).toEqual({
      status: "QUALIFIED",
      firstTouchAt: NOW,
      revisitAt: null,
    });
  });

  it("keeps why a lead was disqualified, and clears it when the lead is opened again", () => {
    expect(planLeadMove(fresh, { status: "DISQUALIFIED", reason: "No budget" }, NOW)).toEqual({
      status: "DISQUALIFIED",
      rejectedReason: "No budget",
    });
    const out = { status: "DISQUALIFIED", firstTouchAt: minutesAgo(90), rejectedReason: "No budget" } as const;
    expect(planLeadMove(out, { status: "CONTACTED" }, NOW)).toEqual({ status: "CONTACTED", rejectedReason: null });
    expect(planLeadMove({ ...out, rejectedReason: null }, { status: "CONTACTED" }, NOW)).toEqual({
      status: "CONTACTED",
    });
  });

  it("checks the bulk and owner inputs", () => {
    expect(leadBulkSchema.parse({ ids: ["a"], action: "contacted" })).toEqual({ ids: ["a"], action: "contacted" });
    expect(leadBulkSchema.safeParse({ ids: [], action: "contacted" }).success).toBe(false);
    expect(leadBulkSchema.safeParse({ ids: Array.from({ length: 101 }, (_, i) => `l${i}`), action: "assign_me" }).success).toBe(false);
    expect(leadBulkSchema.safeParse({ ids: ["a"], action: "delete" }).success).toBe(false);
    expect(leadAssignSchema.parse({ ownerId: " " })).toEqual({ ownerId: null });
    expect(leadAssignSchema.parse({ ownerId: "u1" })).toEqual({ ownerId: "u1" });
  });
});

describe("undo of a quick change", () => {
  const current: LeadMoveFields = {
    status: "CONTACTED",
    ownerId: "rep",
    firstTouchAt: new Date("2026-12-15T08:40:00.000Z"),
    revisitAt: null,
    nurtureReason: null,
    rejectedReason: null,
  };
  const before = { status: "NEW", ownerId: null, firstTouchAt: null, via: null };
  const after = {
    status: "CONTACTED",
    ownerId: "rep",
    firstTouchAt: "2026-12-15T08:40:00.000Z",
    via: LEAD_QUICK_CHANGE,
  };

  it("puts back what the change replaced", () => {
    expect(planLeadUndo(current, before, after)).toEqual({ status: "NEW", ownerId: null, firstTouchAt: null });
  });

  it("brings back dates and reasons as they were", () => {
    const parked: LeadMoveFields = {
      ...current,
      status: "QUALIFIED",
      revisitAt: null,
      nurtureReason: "Budget in January",
    };
    expect(
      planLeadUndo(
        parked,
        { status: "NURTURE", revisitAt: "2027-01-15T07:00:00.000Z", via: null },
        { status: "QUALIFIED", revisitAt: null, via: LEAD_QUICK_CHANGE },
      ),
    ).toEqual({ status: "NURTURE", revisitAt: new Date("2027-01-15T07:00:00.000Z") });
    expect(
      planLeadUndo(
        { ...current, status: "DISQUALIFIED", rejectedReason: "No budget" },
        { status: "CONTACTED", rejectedReason: null, via: null },
        { status: "DISQUALIFIED", rejectedReason: "No budget", via: LEAD_QUICK_CHANGE },
      ),
    ).toEqual({ status: "CONTACTED", rejectedReason: null });
  });

  it("leaves a lead alone that changed since, or a change that was not a quick one", () => {
    expect(planLeadUndo({ ...current, status: "QUALIFIED" }, before, after)).toBeNull();
    expect(planLeadUndo({ ...current, ownerId: "someone" }, before, after)).toBeNull();
    expect(planLeadUndo(current, before, { ...after, via: "undo" })).toBeNull();
    expect(planLeadUndo(current, before, { ...after, via: undefined })).toBeNull();
    expect(planLeadUndo(current, before, { via: LEAD_QUICK_CHANGE })).toBeNull();
    expect(planLeadUndo(current, null, after)).toBeNull();
    expect(planLeadUndo(current, before, ["not", "an", "object"])).toBeNull();
  });

  it("refuses values that cannot have come from a move", () => {
    expect(planLeadUndo(current, { ...before, status: "CONVERTED" }, after)).toBeNull();
    expect(planLeadUndo(current, { ...before, firstTouchAt: "yesterday" }, after)).toBeNull();
    expect(planLeadUndo(current, { ...before, firstTouchAt: 12 }, after)).toBeNull();
    expect(planLeadUndo(current, { ...before, ownerId: 7 }, after)).toBeNull();
  });
});
