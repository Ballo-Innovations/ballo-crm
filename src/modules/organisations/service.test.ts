import { describe, expect, it } from "vitest";

import { TRIAL_DAYS } from "@/lib/plans";

import {
  currencyChangeRefusal,
  currencyOptions,
  timeZoneOptions,
  hashInviteToken,
  INVITE_DAYS,
  inviteEmail,
  inviteExpiresAt,
  inviteState,
  seatsLeft,
  slugify,
  trialDaysLeft,
  trialEndsAt,
  uniqueSlug,
} from "./service";
import { acceptInviteSchema, inviteSchema, signupSchema } from "./types";

// ADR-005: a company signs up, gets its own organisation on a 14-day trial, and invites people
// up to its plan's seat limit.

describe("slugify", () => {
  it.each([
    ["Kafue Valley Foods", "kafue-valley-foods"],
    ["  Zed & Sons (Pvt) Ltd.  ", "zed-sons-pvt-ltd"],
    ["Société Générale", "societe-generale"],
    ["A", "a"],
  ])("%s -> %s", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("falls back when nothing usable is left", () => {
    expect(slugify("!!!")).toBe("org");
  });

  it("keeps it short enough for a link", () => {
    expect(slugify("x".repeat(200)).length).toBeLessThanOrEqual(40);
  });
});

describe("uniqueSlug", () => {
  it("uses the plain slug when it is free", () => {
    expect(uniqueSlug("acme", new Set())).toBe("acme");
  });

  it("adds the first free number when it is taken", () => {
    expect(uniqueSlug("acme", new Set(["acme", "acme-2"]))).toBe("acme-3");
  });
});

describe("trial", () => {
  const start = new Date("2026-12-01T10:00:00Z");

  it(`ends ${TRIAL_DAYS} days after signing up`, () => {
    expect(trialEndsAt(start).toISOString()).toBe("2026-12-15T10:00:00.000Z");
  });

  it("counts the days left, rounding a part day up", () => {
    const ends = trialEndsAt(start);
    expect(trialDaysLeft(ends, start)).toBe(14);
    expect(trialDaysLeft(ends, new Date("2026-12-14T11:00:00Z"))).toBe(1);
  });

  it("is zero once it has ended, and null without a trial", () => {
    expect(trialDaysLeft(trialEndsAt(start), new Date("2026-12-16T00:00:00Z"))).toBe(0);
    expect(trialDaysLeft(null, start)).toBeNull();
  });
});

describe("seatsLeft", () => {
  it("is the plan's limit less the active members", () => {
    expect(seatsLeft("STARTER", 3)).toBe(2);
    expect(seatsLeft("STARTER", 5)).toBe(0);
  });

  it("never goes below zero", () => {
    expect(seatsLeft("STARTER", 9)).toBe(0);
  });

  it("is null (no limit) on Enterprise", () => {
    expect(seatsLeft("ENTERPRISE", 400)).toBeNull();
  });
});

describe("signupSchema", () => {
  const valid = {
    name: "Natasha Mwanza",
    email: " Natasha@Kafue.co.zm ",
    password: "long-enough-1",
    confirmPassword: "long-enough-1",
    company: "Kafue Valley Foods",
  };

  it("leaves the workspace and promo code empty when they are not given", () => {
    const out = signupSchema.parse({ ...valid, company: " " });
    expect(out.company).toBeNull();
    expect(out.promoCode).toBeNull();
  });

  it("refuses passwords that don't match, under Confirm password", () => {
    const res = signupSchema.safeParse({ ...valid, confirmPassword: "other-password" });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]).toMatchObject({
      path: ["confirmPassword"],
      message: "The passwords don't match.",
    });
  });

  it("accepts a person, their company and a password, and tidies the email", () => {
    const out = signupSchema.parse(valid);
    expect(out.email).toBe("natasha@kafue.co.zm");
    expect(out.plan).toBe("STARTER");
  });

  it("takes Growth when the pricing page asked for it", () => {
    expect(signupSchema.parse({ ...valid, plan: "GROWTH" }).plan).toBe("GROWTH");
  });

  it("does not let a signup pick Enterprise for itself", () => {
    expect(signupSchema.safeParse({ ...valid, plan: "ENTERPRISE" }).success).toBe(false);
  });

  it.each([
    ["name", ""],
    ["email", "not-an-email"],
    ["password", "short"],
    ["company", "x".repeat(81)],
  ])("refuses a bad %s", (field, value) => {
    expect(signupSchema.safeParse({ ...valid, [field]: value }).success).toBe(false);
  });
});

// E12-13: an admin invites an email; the link in the email works once, for seven days.
describe("invitations", () => {
  const now = new Date("2026-12-01T10:00:00Z");

  it("expires seven days after it is sent", () => {
    expect(INVITE_DAYS).toBe(7);
    expect(inviteExpiresAt(now).toISOString()).toBe("2026-12-08T10:00:00.000Z");
  });

  it.each([
    ["open", null, "2026-12-08T10:00:00Z"],
    ["expired", null, "2026-12-01T10:00:00Z"],
    ["expired", null, "2026-11-30T10:00:00Z"],
    ["used", "2026-11-30T10:00:00Z", "2026-12-08T10:00:00Z"],
    // Used wins over expired: the person did join.
    ["used", "2026-11-20T10:00:00Z", "2026-11-25T10:00:00Z"],
  ] as const)("is %s (accepted %s, expires %s)", (state, acceptedAt, expiresAt) => {
    expect(
      inviteState(
        { acceptedAt: acceptedAt ? new Date(acceptedAt) : null, expiresAt: new Date(expiresAt) },
        now,
      ),
    ).toBe(state);
  });

  it("stores a hash of the token, never the token", () => {
    const hash = hashInviteToken("the-secret-from-the-link");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("the-secret");
    expect(hashInviteToken("the-secret-from-the-link")).toBe(hash);
    expect(hashInviteToken("another")).not.toBe(hash);
  });

  it("writes an email that names the organisation, the inviter, the role and the link", () => {
    const mail = inviteEmail({
      organisationName: "Kafue Valley Foods",
      inviterName: "Natasha Mwanza",
      roleLabel: "Sales rep",
      link: "https://crm.example/invite/abc",
    });
    expect(mail.subject).toBe("Join Kafue Valley Foods on BalloCRM");
    expect(mail.text).toContain("Natasha Mwanza");
    expect(mail.text).toContain("Sales rep");
    expect(mail.text).toContain("https://crm.example/invite/abc");
    expect(mail.text).toContain("7 days");
    expect(mail.text).not.toContain("\u2014");
  });

  it("takes an email, a role and an optional team", () => {
    expect(inviteSchema.parse({ email: " Lombe@Kafue.ZM ", role: "MANAGER", teamId: " " })).toEqual(
      { email: "lombe@kafue.zm", role: "MANAGER", teamId: null },
    );
    expect(inviteSchema.safeParse({ email: "nope", role: "REP" }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: "a@b.zm", role: "OWNER" }).success).toBe(false);
  });

  it("a new person sets a name and a password of at least 10 characters", () => {
    expect(acceptInviteSchema.safeParse({ name: "Lombe", password: "long-enough-1" }).success).toBe(
      true,
    );
    expect(acceptInviteSchema.safeParse({ name: "", password: "long-enough-1" }).success).toBe(
      false,
    );
    expect(acceptInviteSchema.safeParse({ name: "Lombe", password: "short" }).success).toBe(false);
  });
});

// ---------- Currency and time zone (E12-16) ----------

describe("currencyOptions", () => {
  it("lists ISO 4217 currencies by name, without withdrawn ones", () => {
    const options = currencyOptions();
    expect(options).toContainEqual({ value: "ZMW", label: "Zambian Kwacha (ZMW)" });
    expect(options).toContainEqual({ value: "USD", label: "US Dollar (USD)" });
    expect(options.some((o) => o.value === "ZMK")).toBe(false);
    const labels = options.map((o) => o.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });
});

describe("timeZoneOptions", () => {
  it("lists every IANA zone and UTC with its offset at that moment", () => {
    const options = timeZoneOptions(new Date("2026-12-01T12:00:00Z"));
    expect(options).toContainEqual({ value: "Africa/Lusaka", label: "Africa/Lusaka (GMT+2)" });
    expect(options).toContainEqual({ value: "UTC", label: "UTC (GMT+0)" });
    expect(options).toContainEqual({
      value: "America/New_York",
      label: "America/New York (GMT-5)",
    });
    // Some ICU builds list India under its older name, Asia/Calcutta.
    const india = options.find((o) => o.value === "Asia/Kolkata" || o.value === "Asia/Calcutta");
    expect(india?.label).toMatch(/^Asia\/(Kolkata|Calcutta) \(GMT\+5:30\)$/);
  });
});

describe("currencyChangeRefusal", () => {
  const change = (to: string, hasMoney: boolean, confirmed = false) =>
    currencyChangeRefusal({ from: "ZMW", to, hasMoney, confirmed });

  it("allows any change while no money is recorded, and keeping the same currency", () => {
    expect(change("JPY", false)).toBeNull();
    expect(change("ZMW", true)).toBeNull();
  });

  it("with money recorded, needs a confirmation, as amounts are not converted", () => {
    expect(change("USD", true)).toMatch(/not converted/);
    expect(change("USD", true, true)).toBeNull();
  });

  it("refuses a currency with other decimals once money is recorded, even confirmed", () => {
    expect(change("JPY", true, true)).toMatch(/2 decimals; JPY has 0/);
  });
});
