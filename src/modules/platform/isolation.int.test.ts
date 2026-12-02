import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runConsoleCommand } from "./mutations";
import { listOrganisations } from "./queries";

// ADR-005 and E12-14: the console is the one place that reads across organisations, so its
// isolation is the reverse of every other module's. Nobody inside an organisation, whatever
// their role there, can use it to see or change another organisation (or their own); and a
// command on one organisation leaves every other one exactly as it was.
const TAG = `pi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let orgA: TestOrg;
let orgB: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let staff: SessionUser;

const state = async (org: TestOrg) => {
  const { status, plan, trialEndsAt, suspendedFrom } = await db.organisation.findUniqueOrThrow({
    where: { id: org.id },
  });
  return { status, plan, trialEndsAt, suspendedFrom, audit: await org.db.auditLog.count() };
};

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}a`);
  orgB = await createTestOrg(`${TAG}b`);
  adminA = await orgA.user("admin", "ADMIN");
  adminB = await orgB.user("admin", "ADMIN");
  staff = await orgA.user("staff", "READONLY");
  await db.user.update({ where: { id: staff.id }, data: { platformAdmin: true } });
}, 120_000);

afterAll(async () => {
  await orgA?.remove();
  await orgB?.remove();
  await db.$disconnect();
});

describe("platform console isolation", () => {
  it("an admin of A cannot list organisations, B's or their own", async () => {
    expect((await caught(listOrganisations(adminA))).code).toBe("NOT_FOUND");
    expect((await caught(listOrganisations(adminB))).code).toBe("NOT_FOUND");
  });

  it("an admin of A cannot run a command on B, or on A", async () => {
    const before = { a: await state(orgA), b: await state(orgB) };
    for (const target of [orgB, orgA]) {
      for (const command of [
        { action: "suspend" },
        { action: "changePlan", plan: "STARTER" },
        { action: "extendTrial", days: 30 },
        { action: "activate" },
      ]) {
        const err = await caught(runConsoleCommand(adminA, target.id, command));
        expect(err.code).toBe("NOT_FOUND");
      }
    }
    expect({ a: await state(orgA), b: await state(orgB) }).toEqual(before);
  });

  it("being a platform admin is about the person, not their role in an organisation", async () => {
    // `staff` is READONLY in A and not a member of B at all.
    const all = await listOrganisations(staff);
    expect(all.map((o) => o.id)).toEqual(expect.arrayContaining([orgA.id, orgB.id]));
  });

  it("a command on B changes B only, and is audited in B only", async () => {
    const before = await state(orgA);
    await runConsoleCommand(staff, orgB.id, { action: "changePlan", plan: "GROWTH" });
    await runConsoleCommand(staff, orgB.id, { action: "suspend" });
    expect(await state(orgA)).toEqual(before);
    expect(await state(orgB)).toMatchObject({ status: "SUSPENDED", plan: "GROWTH", audit: 2 });
    const rows = await db.auditLog.findMany({ where: { entityId: orgB.id } });
    expect(rows.every((r) => r.organisationId === orgB.id && r.actorId === staff.id)).toBe(true);
    await runConsoleCommand(staff, orgB.id, { action: "reactivate" });
  });
});
