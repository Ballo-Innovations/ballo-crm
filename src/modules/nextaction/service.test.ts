import { describe, expect, it } from "vitest";

import { nextBestAction, type NextActionFacts } from "./service";

// E21-06: one next best action per record, rules first. A test for every rule, the order
// between them, and that a dismissed rule gives way to the next.
const NOW = new Date("2027-03-10T08:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);
const ahead = (d: number) => new Date(NOW.getTime() + d * 24 * 60 * 60 * 1000);
const words = { deal: "enrolment", business: "Kabwe Stars" };
const base: NextActionFacts = {
  subject: "account",
  firstName: "Ruth",
  name: "Ruth Mwansa",
  lastOutAt: null,
  lastInAt: null,
  lastVisitAt: null,
  followedUpSinceVisit: false,
  renewalAt: null,
  hasOpenTask: false,
};
const nba = (f: Partial<NextActionFacts>, dismissed?: Set<never>) =>
  nextBestAction({ ...base, ...f }, NOW, words, dismissed);

describe("next best action rules (E21-06)", () => {
  it("nothing to do: no action", () => {
    expect(nba({})).toBeNull();
  });

  it("no reply in 3 days: a nudge, drafted in the organisation's words", () => {
    const a = nba({ lastOutAt: ago(4) });
    expect(a).toMatchObject({ rule: "noReply", reason: "No reply in 4 days." });
    expect(a?.accept).toEqual({
      kind: "message",
      draft:
        "Hi Ruth, just checking you saw my last message. Happy to answer any questions about working with Kabwe Stars.",
    });
    expect(nba({ lastOutAt: ago(2) })).toBeNull();
    expect(nba({ lastOutAt: ago(5), lastInAt: ago(4) })).toBeNull();
  });

  it("a deal stuck in its stage for 21 days: a task to move it, in the organisation's word for a deal", () => {
    const a = nba({
      subject: "opportunity",
      stage: { label: "Trial", enteredAt: ago(22), open: true },
    });
    expect(a).toMatchObject({
      rule: "aging",
      title: "Move this enrolment on",
      reason: "In Trial for 22 days.",
      accept: { kind: "task", title: "Agree the next step with Ruth Mwansa" },
    });
    expect(nba({ stage: { label: "Trial", enteredAt: ago(20), open: true } })).toBeNull();
    expect(nba({ stage: { label: "Won", enteredAt: ago(90), open: false } })).toBeNull();
    expect(
      nba({ stage: { label: "Trial", enteredAt: ago(30), open: true }, hasOpenTask: true }),
    ).toBeNull();
  });

  it("a visit with nothing after it: a thank-you message", () => {
    expect(nba({ lastVisitAt: ago(2) })).toMatchObject({
      rule: "visit",
      reason: "Nothing has followed the visit 2 days ago.",
      accept: { kind: "message" },
    });
    expect(nba({ lastVisitAt: ago(2), followedUpSinceVisit: true })).toBeNull();
    expect(nba({ lastVisitAt: NOW })).toBeNull();
  });

  it("renewal due within 60 days: a task to start it", () => {
    expect(nba({ renewalAt: ahead(30) })).toMatchObject({
      rule: "renewal",
      reason: "The contract ends in 30 days.",
      accept: { kind: "task", title: "Renewal: talk to Ruth Mwansa" },
    });
    expect(nba({ renewalAt: ahead(61) })).toBeNull();
    expect(nba({ renewalAt: ago(1) })).toBeNull();
  });

  it("a new lead not contacted after a few hours: say hello", () => {
    expect(nba({ subject: "lead", newLead: { createdAt: ago(1) } })).toMatchObject({
      rule: "newLead",
      accept: { kind: "message" },
    });
    expect(nba({ subject: "lead", newLead: { createdAt: NOW } })).toBeNull();
  });

  it("the most urgent rule wins, and a dismissed one gives way to the next", () => {
    const f = { renewalAt: ahead(10), lastOutAt: ago(5) };
    expect(nba(f)?.rule).toBe("renewal");
    expect(nextBestAction({ ...base, ...f }, NOW, words, new Set(["renewal"]))?.rule).toBe(
      "noReply",
    );
    expect(
      nextBestAction({ ...base, ...f }, NOW, words, new Set(["renewal", "noReply"])),
    ).toBeNull();
  });
});
