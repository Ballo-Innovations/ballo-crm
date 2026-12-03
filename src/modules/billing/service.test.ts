import { describe, expect, it } from "vitest";

import { PAYMENT_GRACE_DAYS } from "@/lib/organisation-access";
import { PLANS } from "@/lib/plans";

import {
  ABANDON_AFTER_MS,
  addMonths,
  confirmationPatch,
  invoiceNumber,
  isStale,
  maskMsisdn,
  matchesAmount,
  narration,
  needsConfirmation,
  networkOf,
  normaliseMsisdn,
  paymentReference,
  planChange,
  quote,
  standing,
  upgradeCredit,
  type BillingOrg,
} from "./service";

// E12-10, from the ticket and ADR-005: an ADMIN pays for Starter or Growth for the active members
// (seats x pricePerSeat, ngwee) for a month; a confirmed payment makes the organisation ACTIVE
// with a paid-until date; plan changes up or down; Enterprise is "talk to us".

const DAY = 86_400_000;
const NOW = new Date("2026-12-03T10:00:00.000Z");
const days = (n: number) => new Date(NOW.getTime() + n * DAY);

const org = (over: Partial<BillingOrg> = {}): BillingOrg => ({
  status: "TRIALING",
  plan: "STARTER",
  trialEndsAt: days(5),
  paidUntil: null,
  nextPlan: null,
  ...over,
});
const paid = (over: Partial<BillingOrg> = {}) =>
  org({ status: "ACTIVE", plan: "STARTER", paidUntil: days(10), ...over });

const ok = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error(`refused: ${(r as unknown as { message: string }).message}`);
  return r as Extract<T, { ok: true }>;
};
const refused = (r: { ok: boolean }) =>
  r.ok ? null : (r as unknown as { message: string }).message;

describe("addMonths", () => {
  it("adds calendar months at the same time of day", () => {
    expect(addMonths(new Date("2026-12-03T10:00:00Z"), 1).toISOString()).toBe(
      "2027-01-03T10:00:00.000Z",
    );
  });

  it("clamps to the last day of a shorter month", () => {
    expect(addMonths(new Date("2027-01-31T08:00:00Z"), 1).toISOString()).toBe(
      "2027-02-28T08:00:00.000Z",
    );
    expect(addMonths(new Date("2028-01-31T08:00:00Z"), 1).toISOString()).toBe(
      "2028-02-29T08:00:00.000Z",
    );
  });
});

describe("mobile money numbers", () => {
  it("normalises the usual ways of writing a Zambian mobile number", () => {
    for (const input of [
      "0971234567",
      "971234567",
      "260971234567",
      "+260 97 123 4567",
      "097-123-4567",
    ]) {
      expect(normaliseMsisdn(input), input).toBe("260971234567");
    }
  });

  it("refuses what is not a Zambian mobile number", () => {
    for (const input of ["", "12345", "0211234567", "+44 7700 900123", "09712345678", "abc"]) {
      expect(normaliseMsisdn(input), input).toBeNull();
    }
  });

  it("knows the network from the prefix", () => {
    expect(networkOf(normaliseMsisdn("0961234567")!)).toBe("MTN");
    expect(networkOf(normaliseMsisdn("0761234567")!)).toBe("MTN");
    expect(networkOf(normaliseMsisdn("0971234567")!)).toBe("AIRTEL");
    expect(networkOf(normaliseMsisdn("0571234567")!)).toBe("AIRTEL");
    expect(networkOf(normaliseMsisdn("0951234567")!)).toBe("ZAMTEL");
  });

  it("keeps only the last three digits", () => {
    expect(maskMsisdn("260971234567")).toBe("*********567");
  });
});

describe("quote: the first payment", () => {
  it("charges seats x pricePerSeat for the active members", () => {
    const q = ok(quote({ org: org(), plan: "GROWTH", activeMembers: 3, lastPaid: null, now: NOW }));
    expect(q).toMatchObject({
      kind: "NEW",
      plan: "GROWTH",
      seats: 3,
      pricePerSeat: PLANS.GROWTH.pricePerSeat,
      subtotal: 3 * 95_000,
      credit: 0,
      amount: 285_000,
    });
  });

  it("bills at least one seat", () => {
    const q = ok(
      quote({ org: org(), plan: "STARTER", activeMembers: 0, lastPaid: null, now: NOW }),
    );
    expect(q.seats).toBe(1);
    expect(q.amount).toBe(45_000);
  });

  it("starts the month when a running trial ends, so no trial day is lost", () => {
    const q = ok(
      quote({ org: org(), plan: "STARTER", activeMembers: 2, lastPaid: null, now: NOW }),
    );
    expect(q.periodStart).toEqual(days(5));
    expect(q.periodEnd).toEqual(addMonths(days(5), 1));
  });

  it("starts now once the trial has ended, after a lapse, or when made active by hand", () => {
    const cases = [
      org({ trialEndsAt: days(-2) }),
      paid({ paidUntil: days(-30) }),
      org({ status: "ACTIVE", paidUntil: null }),
    ];
    for (const o of cases) {
      const q = ok(quote({ org: o, plan: "STARTER", activeMembers: 1, lastPaid: null, now: NOW }));
      expect(q.kind).toBe("NEW");
      expect(q.periodStart).toEqual(NOW);
    }
  });

  it("refuses more active members than the plan allows", () => {
    const r = quote({ org: org(), plan: "STARTER", activeMembers: 6, lastPaid: null, now: NOW });
    expect(refused(r)).toMatch(/Starter allows up to 5 active members and you have 6/);
    expect(
      quote({ org: org(), plan: "GROWTH", activeMembers: 6, lastPaid: null, now: NOW }).ok,
    ).toBe(true);
  });

  it("refuses Enterprise: talk to us", () => {
    const r = quote({ org: org(), plan: "ENTERPRISE", activeMembers: 1, lastPaid: null, now: NOW });
    expect(refused(r)).toMatch(/Talk to the BalloCRM team/);
  });

  it("refuses a suspended organisation and an Enterprise customer", () => {
    expect(
      quote({
        org: org({ status: "SUSPENDED" }),
        plan: "STARTER",
        activeMembers: 1,
        lastPaid: null,
        now: NOW,
      }).ok,
    ).toBe(false);
    expect(
      quote({
        org: paid({ plan: "ENTERPRISE", paidUntil: null }),
        plan: "GROWTH",
        activeMembers: 1,
        lastPaid: null,
        now: NOW,
      }).ok,
    ).toBe(false);
  });
});

describe("quote: renewing", () => {
  it("renews the same plan from the end of the paid month", () => {
    const q = ok(
      quote({ org: paid(), plan: "STARTER", activeMembers: 2, lastPaid: null, now: NOW }),
    );
    expect(q.kind).toBe("RENEWAL");
    expect(q.periodStart).toEqual(days(10));
    expect(q.periodEnd).toEqual(addMonths(days(10), 1));
  });

  it("renews from the end of the month during the grace period too, on any plan", () => {
    const o = paid({ plan: "GROWTH", paidUntil: days(-1) });
    for (const plan of ["STARTER", "GROWTH"] as const) {
      const q = ok(quote({ org: o, plan, activeMembers: 2, lastPaid: null, now: NOW }));
      expect(q.kind).toBe("RENEWAL");
      expect(q.periodStart).toEqual(days(-1));
    }
  });

  it("refuses a cheaper plan while the month runs: it is scheduled instead", () => {
    const r = quote({
      org: paid({ plan: "GROWTH" }),
      plan: "STARTER",
      activeMembers: 2,
      lastPaid: null,
      now: NOW,
    });
    expect(refused(r)).toMatch(/when the paid month ends/);
  });
});

describe("quote: upgrading", () => {
  const lastPaid = { amount: 90_000, periodStart: days(-20), periodEnd: days(10) };

  it("starts now and credits the unused part of the month, to whole kwacha", () => {
    const q = ok(quote({ org: paid(), plan: "GROWTH", activeMembers: 2, lastPaid, now: NOW }));
    expect(q.kind).toBe("UPGRADE");
    expect(q.periodStart).toEqual(NOW);
    // 10 of 30 days left of K900: K300 credit.
    expect(q.credit).toBe(30_000);
    expect(q.amount).toBe(2 * 95_000 - 30_000);
    expect(q.amount % 100).toBe(0);
  });

  it("gives no credit without a payment to work it out from", () => {
    expect(
      ok(quote({ org: paid(), plan: "GROWTH", activeMembers: 2, lastPaid: null, now: NOW })).credit,
    ).toBe(0);
  });

  it("never credits more than the last payment, also for a month paid ahead (from the trial end)", () => {
    // K450 paid for a month that starts in 14 days, when the trial ends: 45 days of paid time
    // are left, but only the K450 month was paid for.
    const ahead = { amount: 45_000, periodStart: days(14), periodEnd: addMonths(days(14), 1) };
    const credit = upgradeCredit(ahead, ahead.periodEnd, NOW, 95_000);
    expect(credit).toBe(45_000);
    // Half way through that month: half of it back.
    const midway = new Date((ahead.periodStart.getTime() + ahead.periodEnd.getTime()) / 2);
    expect(upgradeCredit(ahead, ahead.periodEnd, midway, 95_000)).toBe(22_500);
  });

  it("never credits so much that less than K1 is left to pay", () => {
    expect(
      upgradeCredit(
        { amount: 10_000_000, periodStart: days(-1), periodEnd: days(29) },
        days(29),
        NOW,
        95_000,
      ),
    ).toBe(94_900);
    expect(upgradeCredit(lastPaid, days(-1), NOW, 95_000)).toBe(0);
  });
});

describe("planChange", () => {
  it("switches a running trial at once", () => {
    const r = ok(planChange({ org: org(), plan: "GROWTH", activeMembers: 2, now: NOW }));
    expect(r).toMatchObject({ effect: "NOW", patch: { plan: "GROWTH" } });
  });

  it("schedules a cheaper plan for the renewal while a paid month runs, and cancels it", () => {
    const scheduled = ok(
      planChange({ org: paid({ plan: "GROWTH" }), plan: "STARTER", activeMembers: 2, now: NOW }),
    );
    expect(scheduled).toMatchObject({ effect: "AT_RENEWAL", patch: { nextPlan: "STARTER" } });
    const cancelled = ok(
      planChange({
        org: paid({ plan: "GROWTH", nextPlan: "STARTER" }),
        plan: "GROWTH",
        activeMembers: 2,
        now: NOW,
      }),
    );
    expect(cancelled).toMatchObject({ effect: "CANCELLED", patch: { nextPlan: null } });
  });

  it("refuses a downgrade the members do not fit", () => {
    const r = planChange({
      org: paid({ plan: "GROWTH" }),
      plan: "STARTER",
      activeMembers: 8,
      now: NOW,
    });
    expect(refused(r)).toMatch(/up to 5 active members/);
  });

  it("sends an upgrade, an ended trial and a lapsed month to paying", () => {
    expect(
      refused(planChange({ org: paid(), plan: "GROWTH", activeMembers: 2, now: NOW })),
    ).toMatch(/Pay for Growth/);
    expect(
      refused(
        planChange({
          org: org({ trialEndsAt: days(-1) }),
          plan: "GROWTH",
          activeMembers: 2,
          now: NOW,
        }),
      ),
    ).toMatch(/trial has ended/);
    expect(
      refused(
        planChange({
          org: paid({ paidUntil: days(-1) }),
          plan: "GROWTH",
          activeMembers: 2,
          now: NOW,
        }),
      ),
    ).toMatch(/Pay for Growth/);
  });

  it("refuses Enterprise and the plan already chosen", () => {
    expect(
      refused(planChange({ org: org(), plan: "ENTERPRISE", activeMembers: 1, now: NOW })),
    ).toMatch(/Talk to/);
    expect(
      refused(planChange({ org: org(), plan: "STARTER", activeMembers: 1, now: NOW })),
    ).toMatch(/already/);
  });
});

describe("confirming a payment", () => {
  const payment = { plan: "GROWTH" as const, periodEnd: days(30) };

  it("makes the organisation ACTIVE on the plan paid for, paid until the end of the month", () => {
    expect(confirmationPatch(org(), payment)).toEqual({
      status: "ACTIVE",
      plan: "GROWTH",
      paidUntil: days(30),
      nextPlan: null,
    });
  });

  it("never moves paidUntil back", () => {
    expect(confirmationPatch(paid({ paidUntil: days(40) }), payment).paidUntil).toEqual(days(40));
  });

  it("leaves a suspended organisation suspended, to come back ACTIVE", () => {
    expect(confirmationPatch(org({ status: "SUSPENDED" }), payment)).toEqual({
      suspendedFrom: "ACTIVE",
      plan: "GROWTH",
      paidUntil: days(30),
      nextPlan: null,
    });
  });

  it("knows when the organisation already reflects the payment", () => {
    expect(needsConfirmation(org(), payment)).toBe(true);
    expect(needsConfirmation(paid({ paidUntil: days(30) }), payment)).toBe(false);
    expect(needsConfirmation(paid({ paidUntil: days(29) }), payment)).toBe(true);
  });

  it("only confirms the amount and currency that were asked for", () => {
    const ours = { amount: 285_000, currency: "ZMW" };
    expect(matchesAmount(ours, { amount: 285_000, currency: "ZMW" })).toBe(true);
    expect(matchesAmount(ours, {})).toBe(true);
    expect(matchesAmount(ours, { amount: 100 })).toBe(false);
    expect(matchesAmount(ours, { currency: "USD" })).toBe(false);
  });

  it("abandons a payment nobody approved within the window", () => {
    expect(isStale({ createdAt: new Date(NOW.getTime() - ABANDON_AFTER_MS + 1) }, NOW)).toBe(false);
    expect(isStale({ createdAt: new Date(NOW.getTime() - ABANDON_AFTER_MS) }, NOW)).toBe(true);
  });
});

describe("references and wording", () => {
  it("numbers invoices by year", () => {
    expect(invoiceNumber(2026, 7)).toBe("INV-2026-0007");
  });

  it("makes a URL-safe reference under 40 characters", () => {
    const ref = paymentReference(NOW, "a1b2c3d4");
    expect(ref).toMatch(/^BCRM-[0-9A-Z]+-A1B2C3D4$/);
    expect(ref.length).toBeLessThan(40);
  });

  it("tells the payer what they pay for", () => {
    expect(narration("GROWTH", 3)).toBe("BalloCRM Growth, 3 users, 1 month");
    expect(narration("STARTER", 1)).toBe("BalloCRM Starter, 1 user, 1 month");
  });
});

describe("standing", () => {
  it("names every state the Billing tab describes", () => {
    expect(standing(org(), NOW)).toBe("TRIAL");
    expect(standing(org({ trialEndsAt: days(-1) }), NOW)).toBe("TRIAL_ENDED");
    expect(standing(paid(), NOW)).toBe("PAID");
    expect(standing(paid({ paidUntil: days(-1) }), NOW)).toBe("GRACE");
    expect(standing(paid({ paidUntil: days(-PAYMENT_GRACE_DAYS) }), NOW)).toBe("LAPSED");
    expect(standing(paid({ paidUntil: null }), NOW)).toBe("MANUAL");
    expect(standing(org({ plan: "ENTERPRISE" }), NOW)).toBe("ENTERPRISE");
    expect(standing(org({ status: "SUSPENDED" }), NOW)).toBe("SUSPENDED");
  });
});
