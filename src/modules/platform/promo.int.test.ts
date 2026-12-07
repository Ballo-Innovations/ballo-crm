import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { organisationAccess } from "@/lib/organisation-access";
import { signUp } from "@/modules/organisations/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createPromoCode, setPromoCodeActive } from "./mutations";
import { checkPromoCode, listPromoCodes } from "./queries";
import { PROMO_INVALID_MESSAGE } from "./service";

// Promo codes against a real database: the console creates, lists and switches off codes
// (platform admins only, audited); sign-up with a usable code gets the code's plan, ACTIVE,
// with no trial; a refused code creates nothing; the last use cannot go to two sign-ups.

const TAG = `pr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
const NOW = new Date("2026-12-07T10:00:00Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let home: TestOrg;
let staff: SessionUser;
let outsider: SessionUser;
const made: string[] = [];

const person = (suffix: string, promoCode?: string) => ({
  name: "Mapalo Banda",
  email: `${TAG.toLowerCase()}-${suffix}@test.local`,
  password: "long-enough-1",
  confirmPassword: "long-enough-1",
  company: `${TAG} Workspace ${suffix}`,
  promoCode,
});

beforeAll(async () => {
  home = await createTestOrg(`${TAG.toLowerCase()}h`);
  staff = await home.user("staff", "ADMIN");
  outsider = await home.user("other", "ADMIN");
  await db.user.update({ where: { id: staff.id }, data: { platformAdmin: true } });
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { organisationId: { in: made } } });
  await db.membership.deleteMany({ where: { organisationId: { in: made } } });
  await db.organisation.deleteMany({ where: { id: { in: made } } });
  await db.user.deleteMany({ where: { email: { startsWith: `${TAG.toLowerCase()}-` } } });
  await db.promoCode.deleteMany({ where: { code: { startsWith: TAG } } });
  await home.remove();
});

describe("the console's promo codes", () => {
  it("creates a code, upper-cased, defaulting to Enterprise, and audits it", async () => {
    const created = await createPromoCode(staff, { code: ` ${TAG}-a `.toLowerCase() }, NOW);
    expect(created).toMatchObject({
      code: `${TAG}-A`,
      plan: "ENTERPRISE",
      active: true,
      redemptions: 0,
      usable: true,
    });
    const audit = await home.db.auditLog.findFirst({
      where: { entity: "PromoCode", entityId: created.id, action: "CREATE" },
    });
    expect(audit).not.toBeNull();
    expect((await listPromoCodes(staff, NOW)).some((c) => c.id === created.id)).toBe(true);
  });

  it("refuses a code that already exists and a malformed one", async () => {
    expect((await caught(createPromoCode(staff, { code: `${TAG}-A` }))).fields?.code).toBe(
      "That code already exists.",
    );
    expect((await caught(createPromoCode(staff, { code: "a b!" }))).code).toBe("VALIDATION");
  });

  it("is a 404 for anyone who is not a platform admin", async () => {
    expect((await caught(createPromoCode(outsider, { code: `${TAG}-X` }))).code).toBe("NOT_FOUND");
    expect((await caught(listPromoCodes(outsider))).code).toBe("NOT_FOUND");
  });

  it("switches a code off, so the sign-up form refuses it, and back on", async () => {
    const code = await createPromoCode(staff, { code: `${TAG}-OFF` }, NOW);
    expect(await checkPromoCode(code.code.toLowerCase(), NOW)).toEqual({
      ok: true,
      code: code.code,
    });
    const off = await setPromoCodeActive(staff, code.id, false, NOW);
    expect(off).toMatchObject({ active: false, usable: false });
    expect(await checkPromoCode(code.code, NOW)).toEqual({ ok: false });
    expect((await setPromoCodeActive(staff, code.id, true, NOW)).usable).toBe(true);
  });
});

describe("signing up with a promo code", () => {
  it("gives the code's plan, ACTIVE, no trial, nothing to pay, and counts the use", async () => {
    const code = await createPromoCode(staff, { code: `${TAG}-FULL` }, NOW);
    const { organisation } = await signUp(person("full", code.code.toLowerCase()), NOW);
    made.push(organisation.id);
    const org = await db.organisation.findUniqueOrThrow({ where: { id: organisation.id } });
    expect(org).toMatchObject({
      plan: "ENTERPRISE",
      status: "ACTIVE",
      trialEndsAt: null,
      paidUntil: null,
      promoCodeId: code.id,
    });
    expect(organisationAccess(org, new Date("2030-01-01"))).toBe("FULL");
    expect((await db.promoCode.findUniqueOrThrow({ where: { id: code.id } })).redemptions).toBe(1);
  });

  it("refuses an unknown, switched-off or expired code and creates nothing", async () => {
    const off = await createPromoCode(staff, { code: `${TAG}-GONE` }, NOW);
    await setPromoCodeActive(staff, off.id, false, NOW);
    await createPromoCode(staff, { code: `${TAG}-OLD`, expiresAt: "2026-12-01" }, NOW);
    for (const [suffix, typed] of [
      ["unknown", `${TAG}-NOPE`],
      ["off", `${TAG}-GONE`],
      ["old", `${TAG}-OLD`],
    ] as const) {
      const err = await caught(signUp(person(suffix, typed), NOW));
      expect(err.fields?.promoCode).toBe(PROMO_INVALID_MESSAGE);
      expect(await db.user.findUnique({ where: { email: person(suffix).email } })).toBeNull();
    }
  });

  it("gives a code's last use to one of two sign-ups racing for it", async () => {
    const code = await createPromoCode(staff, { code: `${TAG}-ONE`, maxRedemptions: "1" }, NOW);
    const results = await Promise.allSettled([
      signUp(person("race1", code.code), NOW),
      signUp(person("race2", code.code), NOW),
    ]);
    const won = results.filter((r) => r.status === "fulfilled");
    for (const r of won) made.push(r.value.organisation.id);
    expect(won).toHaveLength(1);
    expect((await db.promoCode.findUniqueOrThrow({ where: { id: code.id } })).redemptions).toBe(1);
    expect(await checkPromoCode(code.code, NOW)).toEqual({ ok: false });
  });
});
