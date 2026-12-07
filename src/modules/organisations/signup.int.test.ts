import { afterAll, describe, expect, it } from "vitest";

import { authorizeCredentials } from "@/lib/auth-session";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { verifyPassword } from "@/lib/password";
import { TRIAL_DAYS } from "@/lib/plans";
import { changeUser, createUser } from "@/modules/cims/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createOrganisation, signUp } from "./mutations";
import { getCurrentOrganisation, listMyOrganisations } from "./queries";

// ADR-005 against a real database: sign-up makes a person, their organisation on a trial and
// an ADMIN membership; one email can belong to several organisations; a plan limits its seats.
const TAG = `su${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-01T10:00:00Z");
const made: string[] = [];
const orgs: TestOrg[] = [];
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const form = (suffix: string, company = `${TAG} Foods ${suffix}`) => ({
  name: "Natasha Mwanza",
  email: `${TAG}-${suffix}@test.local`,
  password: "long-enough-1",
  confirmPassword: "long-enough-1",
  company,
});

afterAll(async () => {
  for (const org of orgs) await org.remove();
  await db.auditLog.deleteMany({ where: { organisationId: { in: made } } });
  await db.membership.deleteMany({ where: { organisationId: { in: made } } });
  await db.organisation.deleteMany({ where: { id: { in: made } } });
  await db.user.deleteMany({ where: { email: { startsWith: `${TAG}-` } } });
});

describe("signUp", () => {
  it("names a workspace left blank after the person, and still makes its own link", async () => {
    const { organisation } = await signUp({ ...form("blank"), company: "" }, NOW);
    made.push(organisation.id);
    expect(organisation.name).toBe("Natasha's workspace");
    expect(organisation.slug).toMatch(/^natasha-s-workspace/);
  });

  it("refuses passwords that don't match, under Confirm password, and creates nothing", async () => {
    const err = await caught(signUp({ ...form("mismatch"), confirmPassword: "different-1" }, NOW));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.confirmPassword).toBe("The passwords don't match.");
    expect(await db.user.findUnique({ where: { email: form("mismatch").email } })).toBeNull();
  });

  it("creates the person, their organisation on a 14-day trial and an admin membership", async () => {
    const { userId, organisation } = await signUp(form("a"), NOW);
    made.push(organisation.id);

    const org = await db.organisation.findUniqueOrThrow({ where: { id: organisation.id } });
    expect(org).toMatchObject({ plan: "STARTER", status: "TRIALING", onboardedAt: null });
    expect(org.trialEndsAt?.getTime()).toBe(NOW.getTime() + TRIAL_DAYS * 86_400_000);
    expect(org.slug).toMatch(/^[a-z0-9-]+$/);

    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: { memberships: true },
    });
    expect(user.lastOrganisationId).toBe(org.id);
    expect(user.password).not.toBe("long-enough-1");
    expect(await verifyPassword("long-enough-1", user.password)).toBe(true);
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({
      organisationId: org.id,
      role: "ADMIN",
      active: true,
    });
  });

  it("audits the new organisation inside that organisation, without the password", async () => {
    const { organisation } = await signUp(form("b"), NOW);
    made.push(organisation.id);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { entity: "Organisation", entityId: organisation.id, action: "CREATE" },
    });
    expect(audit.organisationId).toBe(organisation.id);
    expect(JSON.stringify(audit.after)).not.toContain("long-enough-1");
  });

  it("gives two companies with the same name different links", async () => {
    const first = await signUp(form("c", `${TAG} Twin Traders`), NOW);
    const second = await signUp(form("d", `${TAG} Twin Traders`), NOW);
    made.push(first.organisation.id, second.organisation.id);
    expect(second.organisation.slug).not.toBe(first.organisation.slug);
    expect(second.organisation.slug).toBe(`${first.organisation.slug}-2`);
  });

  it("refuses an email that already has an account, and creates nothing", async () => {
    const before = await db.organisation.count();
    const err = await caught(signUp(form("a", `${TAG} Another`), NOW));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.email).toMatch(/already has an account/);
    expect(await db.organisation.count()).toBe(before);
  });

  it("starts on Growth when the pricing page asked for it, never on Enterprise", async () => {
    const { organisation } = await signUp({ ...form("e"), plan: "GROWTH" }, NOW);
    made.push(organisation.id);
    expect(organisation.plan).toBe("GROWTH");
    expect((await caught(signUp({ ...form("f"), plan: "ENTERPRISE" }, NOW))).code).toBe(
      "VALIDATION",
    );
  });

  it("lets the new admin sign in, into their new organisation", async () => {
    const { organisation } = await signUp(form("g"), NOW);
    made.push(organisation.id);
    const session = await authorizeCredentials(
      { email: form("g").email, password: "long-enough-1" },
      {
        findUserByEmail: async (email) => {
          const u = await db.user.findUnique({ where: { email }, include: { memberships: true } });
          return u;
        },
        verifyPassword,
      },
    );
    expect(session).toMatchObject({ organisationId: organisation.id, role: "ADMIN" });
  });
});

describe("one person, several organisations", () => {
  it("a signed-in person adds a second organisation and is admin of it, keeping the first", async () => {
    const org = await createTestOrg(`${TAG}m`);
    orgs.push(org);
    const rep = await org.user("rep", "REP");

    const second = await createOrganisation(rep, { company: `${TAG} Side Venture` }, NOW);
    made.push(second.id);

    const mine = await listMyOrganisations(rep);
    expect(mine.map((o) => [o.id, o.role, o.current]).sort()).toEqual(
      [
        [org.id, "REP", true],
        [second.id, "ADMIN", false],
      ].sort(),
    );
    const audit = await db.auditLog.findFirstOrThrow({
      where: { entity: "Organisation", entityId: second.id },
    });
    expect(audit).toMatchObject({ organisationId: second.id, actorId: rep.id });
  });

  it("does not list an organisation the person was deactivated in, or a suspended one", async () => {
    const a = await createTestOrg(`${TAG}n`);
    const b = await createTestOrg(`${TAG}o`);
    orgs.push(b, a);
    const user = await a.user("multi", "MANAGER");
    await db.membership.create({
      data: { userId: user.id, organisationId: b.id, role: "REP", active: false },
    });
    expect((await listMyOrganisations(user)).map((o) => o.id)).toEqual([a.id]);

    await db.membership.updateMany({ where: { userId: user.id }, data: { active: true } });
    await db.organisation.update({ where: { id: b.id }, data: { status: "SUSPENDED" } });
    expect((await listMyOrganisations(user)).map((o) => o.id)).toEqual([a.id]);
  });

  it("reports the trial days left for the organisation the session is in", async () => {
    const { userId, organisation } = await signUp(form("h"), NOW);
    made.push(organisation.id);
    const session = {
      id: userId,
      email: form("h").email,
      name: "N",
      organisationId: organisation.id,
      role: "ADMIN" as const,
      teamId: null,
    };
    const later = new Date(NOW.getTime() + 4 * 86_400_000);
    expect(await getCurrentOrganisation(session, later)).toMatchObject({
      status: "TRIALING",
      trialDaysLeft: TRIAL_DAYS - 4,
      onboarded: false,
    });
  });
});

describe("seat limit", () => {
  const person = (n: number) => ({
    name: `Person ${n}`,
    email: `${TAG}-seat${n}@test.local`,
    role: "REP",
    teamId: "",
    password: "long-enough-1",
  });

  it("refuses the sixth user on Starter (5 seats), and allows it again once someone is deactivated", async () => {
    const org = await createTestOrg(`${TAG}s`);
    orgs.push(org);
    await db.organisation.update({ where: { id: org.id }, data: { plan: "STARTER" } });
    const admin = await org.user("admin", "ADMIN");
    const added = [];
    for (let n = 1; n <= 4; n += 1) added.push(await createUser(admin, person(n)));

    const full = await caught(createUser(admin, person(5)));
    expect(full.code).toBe("CONFLICT");
    expect(full.message).toMatch(/5 users/);

    await changeUser(admin, added[0]!.id, { active: false });
    await expect(createUser(admin, person(5))).resolves.toMatchObject({ active: true });

    // Bringing the deactivated person back needs a seat too.
    expect((await caught(changeUser(admin, added[0]!.id, { active: true }))).code).toBe("CONFLICT");
  });
});
