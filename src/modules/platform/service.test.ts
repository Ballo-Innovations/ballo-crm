import { describe, expect, it } from "vitest";

import {
  applyCommand,
  availableActions,
  defaultWorkspaceName,
  extendedTrialEnd,
  normalisePromoCode,
  PROMO_CODE_PATTERN,
  promoCodeUsable,
  summarise,
  type OrganisationState,
} from "./service";
import { consoleCommandSchema, promoCodeSchema } from "./types";

// E12-14: what each console command does to an organisation, and when it is refused.

const DAY_MS = 86_400_000;
const NOW = new Date("2026-12-03T10:00:00.000Z");
const later = (days: number) => new Date(NOW.getTime() + days * DAY_MS);

const org = (over: Partial<OrganisationState> = {}): OrganisationState => ({
  status: "TRIALING",
  plan: "STARTER",
  trialEndsAt: later(5),
  suspendedFrom: null,
  isPlatformOrganisation: false,
  ...over,
});

const patch = (state: OrganisationState, command: Parameters<typeof applyCommand>[1]) => {
  const out = applyCommand(state, command, NOW);
  if (!out.ok) throw new Error(`refused: ${out.message}`);
  return out.patch;
};
const refusal = (state: OrganisationState, command: Parameters<typeof applyCommand>[1]) => {
  const out = applyCommand(state, command, NOW);
  return out.ok ? null : out.message;
};

describe("suspend and reactivate", () => {
  it("suspends and remembers what the organisation was", () => {
    expect(patch(org(), { action: "suspend" })).toEqual({
      status: "SUSPENDED",
      suspendedFrom: "TRIALING",
    });
    expect(patch(org({ status: "ACTIVE" }), { action: "suspend" })).toEqual({
      status: "SUSPENDED",
      suspendedFrom: "ACTIVE",
    });
  });

  it("reactivates to what it was before", () => {
    const suspended = org({ status: "SUSPENDED", suspendedFrom: "TRIALING" });
    expect(patch(suspended, { action: "reactivate" })).toEqual({
      status: "TRIALING",
      suspendedFrom: null,
    });
    expect(
      patch(org({ status: "SUSPENDED", suspendedFrom: "ACTIVE" }), { action: "reactivate" }),
    ).toEqual({ status: "ACTIVE", suspendedFrom: null });
  });

  it("reactivates one suspended by hand, with nothing recorded, as active", () => {
    expect(patch(org({ status: "SUSPENDED" }), { action: "reactivate" })).toEqual({
      status: "ACTIVE",
      suspendedFrom: null,
    });
  });

  it("refuses to suspend twice, to reactivate what is not suspended, and to suspend BalloCRM's own", () => {
    expect(refusal(org({ status: "SUSPENDED" }), { action: "suspend" })).toMatch(/already/);
    expect(refusal(org(), { action: "reactivate" })).toMatch(/not suspended/);
    expect(refusal(org({ isPlatformOrganisation: true }), { action: "suspend" })).toMatch(
      /own organisation/,
    );
  });
});

describe("activate", () => {
  it("makes a trialing organisation active, running trial or ended", () => {
    expect(patch(org(), { action: "activate" })).toEqual({ status: "ACTIVE" });
    expect(patch(org({ trialEndsAt: later(-3) }), { action: "activate" })).toEqual({
      status: "ACTIVE",
    });
  });

  it("is refused for an active or a suspended organisation", () => {
    expect(refusal(org({ status: "ACTIVE" }), { action: "activate" })).toMatch(/already active/);
    expect(refusal(org({ status: "SUSPENDED" }), { action: "activate" })).toMatch(/Reactivate/);
  });

  // E12-10: an ACTIVE organisation whose paid month ran out past the grace period is read-only;
  // activating it by hand clears the paid month, so it no longer runs out.
  it("activates a paid organisation whose month has lapsed, and clears its paid month", () => {
    const lapsed = org({ status: "ACTIVE", paidUntil: later(-10) });
    expect(patch(lapsed, { action: "activate" })).toEqual({ status: "ACTIVE", paidUntil: null });
    expect(availableActions(lapsed, NOW)).toContain("activate");
  });

  it("refuses to activate a paid organisation whose month is still running", () => {
    const paid = org({ status: "ACTIVE", paidUntil: later(10) });
    expect(refusal(paid, { action: "activate" })).toMatch(/already active/);
  });
});

describe("the trial", () => {
  it("ends a running trial now", () => {
    expect(patch(org(), { action: "endTrial" })).toEqual({ trialEndsAt: NOW });
    expect(patch(org({ trialEndsAt: null }), { action: "endTrial" })).toEqual({
      trialEndsAt: NOW,
    });
  });

  it("has nothing to end once it is over, active or suspended", () => {
    expect(refusal(org({ trialEndsAt: NOW }), { action: "endTrial" })).toMatch(/no running trial/);
    expect(refusal(org({ status: "ACTIVE" }), { action: "endTrial" })).toMatch(/no running/);
    expect(refusal(org({ status: "SUSPENDED" }), { action: "endTrial" })).toMatch(/no running/);
  });

  it("extends a running trial from its current end", () => {
    expect(patch(org(), { action: "extendTrial", days: 7 })).toEqual({ trialEndsAt: later(12) });
  });

  it("extends an ended trial from now, so the days are usable", () => {
    expect(patch(org({ trialEndsAt: later(-30) }), { action: "extendTrial", days: 7 })).toEqual({
      trialEndsAt: later(7),
    });
    expect(extendedTrialEnd(null, 14, NOW)).toEqual(later(14));
  });

  it("does not extend the trial of an active or suspended organisation", () => {
    expect(refusal(org({ status: "ACTIVE" }), { action: "extendTrial", days: 7 })).toMatch(
      /no trial to extend/,
    );
    expect(refusal(org({ status: "SUSPENDED" }), { action: "extendTrial", days: 7 })).toMatch(
      /Reactivate/,
    );
  });
});

describe("changePlan", () => {
  it("moves to another plan, in any state", () => {
    expect(patch(org(), { action: "changePlan", plan: "GROWTH" })).toEqual({ plan: "GROWTH" });
    expect(
      patch(org({ status: "SUSPENDED" }), { action: "changePlan", plan: "ENTERPRISE" }),
    ).toEqual({ plan: "ENTERPRISE" });
  });

  it("is refused for the plan it is already on", () => {
    expect(refusal(org(), { action: "changePlan", plan: "STARTER" })).toMatch(/already on/);
  });
});

describe("availableActions", () => {
  it("offers what applies to each state", () => {
    expect(availableActions(org(), NOW)).toEqual([
      "suspend",
      "activate",
      "extendTrial",
      "endTrial",
      "changePlan",
    ]);
    expect(availableActions(org({ trialEndsAt: later(-1) }), NOW)).toEqual([
      "suspend",
      "activate",
      "extendTrial",
      "changePlan",
    ]);
    expect(availableActions(org({ status: "ACTIVE" }), NOW)).toEqual(["suspend", "changePlan"]);
    expect(availableActions(org({ status: "SUSPENDED" }), NOW)).toEqual([
      "reactivate",
      "changePlan",
    ]);
    expect(availableActions(org({ status: "ACTIVE", isPlatformOrganisation: true }), NOW)).toEqual([
      "changePlan",
    ]);
  });
});

describe("summarise", () => {
  it("counts by status, and the read-only ones", () => {
    expect(
      summarise([
        { status: "TRIALING", readOnly: false },
        { status: "TRIALING", readOnly: true },
        { status: "ACTIVE", readOnly: false },
        { status: "SUSPENDED", readOnly: false },
      ]),
    ).toEqual({ total: 4, trialing: 2, active: 1, suspended: 1, readOnly: 1 });
    expect(summarise([])).toEqual({ total: 0, trialing: 0, active: 0, suspended: 0, readOnly: 0 });
  });
});

describe("consoleCommandSchema", () => {
  it("accepts each command", () => {
    for (const action of ["suspend", "reactivate", "activate", "endTrial"]) {
      expect(consoleCommandSchema.parse({ action })).toEqual({ action });
    }
    expect(consoleCommandSchema.parse({ action: "extendTrial", days: "7" })).toEqual({
      action: "extendTrial",
      days: 7,
    });
    expect(consoleCommandSchema.parse({ action: "changePlan", plan: "GROWTH" })).toEqual({
      action: "changePlan",
      plan: "GROWTH",
    });
  });

  it.each([
    [{ action: "delete" }],
    [{ action: "extendTrial" }],
    [{ action: "extendTrial", days: 0 }],
    [{ action: "extendTrial", days: 91 }],
    [{ action: "extendTrial", days: 1.5 }],
    [{ action: "extendTrial", days: "soon" }],
    [{ action: "changePlan", plan: "FREE" }],
    [{}],
    [null],
  ])("refuses %j", (input) => {
    expect(consoleCommandSchema.safeParse(input).success).toBe(false);
  });
});

describe("promo codes", () => {
  const NOW = new Date("2026-12-07T10:00:00Z");
  const usable = { active: true, expiresAt: null, maxRedemptions: null, redemptions: 0 };

  it("normalises what people type: no spaces, upper case", () => {
    expect(normalisePromoCode(" ballo-full ")).toBe("BALLO-FULL");
    expect(normalisePromoCode("ballo full")).toBe("BALLOFULL");
    expect(PROMO_CODE_PATTERN.test("BALLO-FULL")).toBe(true);
    expect(PROMO_CODE_PATTERN.test("AB")).toBe(false);
    expect(PROMO_CODE_PATTERN.test("BALLO_FULL!")).toBe(false);
  });

  it("is usable only when it exists, is on, has not expired and has uses left", () => {
    expect(promoCodeUsable(usable, NOW)).toBe(true);
    expect(promoCodeUsable(null, NOW)).toBe(false);
    expect(promoCodeUsable({ ...usable, active: false }, NOW)).toBe(false);
    expect(promoCodeUsable({ ...usable, expiresAt: NOW }, NOW)).toBe(false);
    expect(promoCodeUsable({ ...usable, expiresAt: new Date(NOW.getTime() + 1) }, NOW)).toBe(true);
    expect(promoCodeUsable({ ...usable, maxRedemptions: 2, redemptions: 1 }, NOW)).toBe(true);
    expect(promoCodeUsable({ ...usable, maxRedemptions: 2, redemptions: 2 }, NOW)).toBe(false);
  });

  it("names a workspace left blank after the person", () => {
    expect(defaultWorkspaceName("Natasha Mwanza")).toBe("Natasha's workspace");
    expect(defaultWorkspaceName("  Mapalo ")).toBe("Mapalo's workspace");
    expect(defaultWorkspaceName("")).toBe("My workspace");
  });

  it("reads the console form: empty limits mean none, a date ends that day in Lusaka", () => {
    const parsed = promoCodeSchema.parse({ code: "launch-1", maxRedemptions: "", expiresAt: "" });
    expect(parsed).toMatchObject({ code: "LAUNCH-1", plan: "ENTERPRISE", maxRedemptions: null });
    expect(parsed.expiresAt).toBeNull();
    const dated = promoCodeSchema.parse({
      code: "X-1-2",
      maxRedemptions: "5",
      expiresAt: "2027-01-31",
    });
    expect(dated.maxRedemptions).toBe(5);
    expect(dated.expiresAt?.toISOString()).toBe("2027-01-31T21:59:59.999Z");
    expect(promoCodeSchema.safeParse({ code: "X-1-2", maxRedemptions: "0" }).success).toBe(false);
  });
});
