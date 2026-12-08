// E13-18: the routing rules table and the first-response timer, from the ticket's criteria.

import { describe, expect, it } from "vitest";

import {
  addBusinessHours,
  assignOwner,
  isFirstResponseOverdue,
  nextInTurn,
  overdueInsight,
  ruleMatches,
  type RoutingContext,
  type RoutingLead,
} from "./routing";

const lead = (over: Partial<RoutingLead> = {}): RoutingLead => ({
  accountOwnerId: null,
  senderId: null,
  sector: null,
  region: null,
  ...over,
});

const ctx = (over: Partial<RoutingContext> = {}): RoutingContext => ({
  activeMemberIds: new Set(["owner", "rep", "ana", "ben", "cat"]),
  repIds: ["ana", "ben", "cat"],
  rules: [],
  roundRobin: false,
  recentOwnerIds: [],
  ...over,
});

describe("assignOwner: first match wins", () => {
  it("gives a lead on an account to the account's owner before anyone else", () => {
    const out = assignOwner(
      lead({ accountOwnerId: "owner", senderId: "rep", sector: "BANKING" }),
      ctx({
        rules: [{ label: "t", regions: [], sectors: ["BANKING"], userIds: ["ana"] }],
        roundRobin: true,
      }),
    );
    expect(out).toEqual({ ownerId: "owner", rule: "account-owner" });
  });

  it("gives it to the sending rep when there is no account owner", () => {
    expect(assignOwner(lead({ senderId: "rep" }), ctx())).toEqual({
      ownerId: "rep",
      rule: "sending-rep",
    });
  });

  it("then uses the region and sector rules", () => {
    const rules = [
      { label: "north", regions: ["Kitwe"], sectors: [], userIds: ["ben"] },
      { label: "banks", regions: [], sectors: ["BANKING"], userIds: ["cat"] },
    ];
    expect(assignOwner(lead({ region: "kitwe", sector: "BANKING" }), ctx({ rules }))).toEqual({
      ownerId: "ben",
      rule: "region-sector",
    });
    expect(assignOwner(lead({ region: "Lusaka", sector: "BANKING" }), ctx({ rules }))).toEqual({
      ownerId: "cat",
      rule: "region-sector",
    });
  });

  it("then goes round the active reps when round robin is on", () => {
    const out = assignOwner(lead(), ctx({ roundRobin: true, recentOwnerIds: ["ana", "ben"] }));
    expect(out).toEqual({ ownerId: "cat", rule: "round-robin" });
  });

  it("keeps E9-09's behaviour when no rule matches: unassigned", () => {
    expect(assignOwner(lead({ sector: "RETAIL" }), ctx())).toEqual({ ownerId: null, rule: null });
  });

  it("never chooses an inactive user or someone who is not a member", () => {
    const c = ctx({
      activeMemberIds: new Set(["ana"]),
      rules: [{ label: "t", regions: [], sectors: ["RETAIL"], userIds: ["gone", "ana"] }],
    });
    // The account owner and the sender have left; the rule's inactive member is skipped.
    expect(
      assignOwner(lead({ accountOwnerId: "gone", senderId: "stranger", sector: "RETAIL" }), c),
    ).toEqual({ ownerId: "ana", rule: "region-sector" });
    expect(
      assignOwner(
        lead(),
        ctx({ activeMemberIds: new Set(), roundRobin: true, repIds: ["ana", "ben"] }),
      ),
    ).toEqual({ ownerId: null, rule: null });
  });
});

describe("nextInTurn", () => {
  it("picks someone who has had no lead yet, else whoever waited longest", () => {
    expect(nextInTurn(["a", "b", "c"], [])).toBe("a");
    expect(nextInTurn(["a", "b", "c"], ["a"])).toBe("b");
    expect(nextInTurn(["a", "b"], ["a", "b", "a"])).toBe("b");
    expect(nextInTurn(["a", "b"], ["b", "a"])).toBe("a");
    expect(nextInTurn([], ["a"])).toBeNull();
  });
});

describe("ruleMatches", () => {
  it("needs every part the rule names, and a rule naming nothing matches nothing", () => {
    const rule = { label: "x", regions: ["Ndola"], sectors: ["MINING"], userIds: ["a"] };
    expect(ruleMatches(rule, lead({ region: "Ndola", sector: "MINING" }))).toBe(true);
    expect(ruleMatches(rule, lead({ region: "Ndola", sector: "RETAIL" }))).toBe(false);
    expect(ruleMatches(rule, lead({ sector: "MINING" }))).toBe(false);
    expect(ruleMatches({ ...rule, regions: [], sectors: [] }, lead({ sector: "MINING" }))).toBe(
      false,
    );
  });
});

describe("addBusinessHours (Africa/Lusaka, UTC+2, Monday to Friday 08:00 to 17:00)", () => {
  const zone = "Africa/Lusaka";
  // 2026-12-07 is a Monday.
  it("counts inside one working day", () => {
    expect(addBusinessHours(new Date("2026-12-07T08:00:00Z"), 4, zone)?.toISOString()).toBe(
      "2026-12-07T12:00:00.000Z",
    );
  });

  it("starts the clock at opening time when the lead comes in before it", () => {
    // 05:00 local on Monday: due 12:00 local.
    expect(addBusinessHours(new Date("2026-12-07T03:00:00Z"), 4, zone)?.toISOString()).toBe(
      "2026-12-07T10:00:00.000Z",
    );
  });

  it("carries over the night and the weekend", () => {
    // Friday 16:00 local, 4 hours: 1 on Friday, 3 on Monday, so 11:00 local on Monday.
    expect(addBusinessHours(new Date("2026-12-11T14:00:00Z"), 4, zone)?.toISOString()).toBe(
      "2026-12-14T09:00:00.000Z",
    );
    // Saturday: nothing counts until Monday 08:00.
    expect(addBusinessHours(new Date("2026-12-12T10:00:00Z"), 1, zone)?.toISOString()).toBe(
      "2026-12-14T07:00:00.000Z",
    );
  });

  it("uses the organisation's own time zone", () => {
    // Monday 08:00 in London is 08:00Z in December.
    expect(
      addBusinessHours(new Date("2026-12-07T07:00:00Z"), 2, "Europe/London")?.toISOString(),
    ).toBe("2026-12-07T10:00:00.000Z");
  });
});

describe("isFirstResponseOverdue", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  it("is overdue only for a new, untouched lead past its time", () => {
    const due = new Date("2026-12-07T11:00:00Z");
    expect(isFirstResponseOverdue({ status: "NEW", slaDueAt: due }, now)).toBe(true);
    expect(isFirstResponseOverdue({ status: "NEW", slaDueAt: due, firstTouchAt: due }, now)).toBe(
      false,
    );
    expect(isFirstResponseOverdue({ status: "CONTACTED", slaDueAt: due }, now)).toBe(false);
    expect(isFirstResponseOverdue({ status: "NEW", slaDueAt: now }, now)).toBe(false);
    expect(isFirstResponseOverdue({ status: "NEW", slaDueAt: null }, now)).toBe(false);
  });
});

describe("overdueInsight", () => {
  it("names the lead and its owner and links to it", () => {
    const i = overdueInsight({ id: "l1", company: "Acme", owner: "Ana" });
    expect(i).toMatchObject({ severity: "WARNING", linkHref: "/leads?open=l1" });
    expect(i.title).toContain("Acme");
    expect(i.body).toContain("Ana");
  });
});
