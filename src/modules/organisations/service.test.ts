import { describe, expect, it } from "vitest";

import { TRIAL_DAYS } from "@/lib/plans";

import { seatsLeft, slugify, trialDaysLeft, trialEndsAt, uniqueSlug } from "./service";
import { signupSchema } from "./types";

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
    company: "Kafue Valley Foods",
  };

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
    ["company", " "],
  ])("refuses a bad %s", (field, value) => {
    expect(signupSchema.safeParse({ ...valid, [field]: value }).success).toBe(false);
  });
});
