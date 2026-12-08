import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { userFromApiKey } from "@/lib/api-auth";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { verifyPassword } from "@/lib/password";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  changeUser,
  createApiKey,
  createProduct,
  createUser,
  eraseAccount,
  exportAccount,
  revokeApiKey,
  setMarketingConsent,
  updateProduct,
} from "./mutations";
import {
  getMarketingConsent,
  listAccountsForPrivacy,
  listApiKeys,
  listAudit,
  listProducts,
  listUsers,
} from "./queries";
import { parseAuditParams } from "./service";

// ADR-005: an admin of organisation A never sees or changes anything of organisation B through
// the cims module, and one person may belong to both with a role of their own in each.
const TAG = `ci${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let orgA: TestOrg;
let orgB: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let repA: SessionUser;
let repB: SessionUser;
let accountA: string;
let accountB: string;
let keyB: { key: string; id: string };

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const memberOf = (userId: string, organisationId: string) =>
  db.membership.findUnique({ where: { userId_organisationId: { userId, organisationId } } });

async function seed(org: TestOrg, owner: SessionUser, label: string) {
  const account = await org.db.account.create({
    data: { name: `${TAG} ${label} Foods`, sector: "RETAIL", ownerId: owner.id },
  });
  await org.db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Ruth",
      lastName: `Phiri ${label}`,
      title: "CFO",
      email: `ruth.${label}@kafue.example`,
      phone: "+260977123456",
    },
  });
  return account.id;
}

/** Everything of B that A's admin could have touched, to compare before and after. */
const snapshotB = async () => ({
  members: await db.membership.findMany({
    where: { organisationId: orgB.id },
    orderBy: { id: "asc" },
  }),
  account: await orgB.db.account.findUniqueOrThrow({ where: { id: accountB } }),
  contacts: await orgB.db.contact.findMany({ orderBy: { id: "asc" } }),
  keys: await orgB.db.apiKey.findMany({ orderBy: { id: "asc" }, omit: { lastUsed: true } }),
  audits: await orgB.db.auditLog.count(),
});

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}-a`);
  orgB = await createTestOrg(`${TAG}-b`);
  adminA = await orgA.user("admin", "ADMIN");
  repA = await orgA.user("rep", "REP", "north");
  adminB = await orgB.user("admin", "ADMIN");
  repB = await orgB.user("rep", "REP", "south");
  accountA = await seed(orgA, repA, "Alpha");
  accountB = await seed(orgB, repB, "Bravo");
  await createApiKey(adminA, { name: `${TAG} A key`, userId: repA.id });
  const made = await createApiKey(adminB, { name: `${TAG} B key`, userId: repB.id });
  keyB = { key: made.key, id: made.apiKey.id };
  // An audit row of B's own, besides the key's.
  await setMarketingConsent(adminB, accountB, { consent: "true" });
});

afterAll(async () => {
  // B first: its keys and audit rows point at people who may have been made for A.
  await orgB.remove();
  await orgA.remove();
});

describe("cims lists stay inside the organisation", () => {
  it("listUsers shows only the organisation's own members", async () => {
    const ids = (await listUsers(adminA)).map((u) => u.id);
    expect(ids.sort()).toEqual([adminA.id, repA.id].sort());
    expect(ids).not.toContain(adminB.id);
    expect(ids).not.toContain(repB.id);
  });

  it("listAudit shows only the organisation's own rows, entities and actors", async () => {
    const r = await listAudit(adminA, parseAuditParams({}));
    expect(r.total).toBe(await orgA.db.auditLog.count());
    expect(r.rows.length).toBe(r.total);
    expect(r.rows.every((x) => x.actorId === adminA.id)).toBe(true);
    expect(r.rows.some((x) => x.entityId === accountB || x.entityId === keyB.id)).toBe(false);
    // B has Account rows in its log, A has none: the entity filter options are A's alone.
    expect(r.entities).toEqual(["ApiKey"]);
    expect(r.actors.map((a) => a.id)).toEqual([adminA.id]);
    // Asking for B's actor or B's record by id finds nothing.
    expect((await listAudit(adminA, parseAuditParams({ actor: adminB.id }))).total).toBe(0);
    expect((await listAudit(adminA, parseAuditParams({ q: accountB }))).total).toBe(0);
  });

  it("listApiKeys shows only the organisation's own keys", async () => {
    const keys = await listApiKeys(adminA);
    expect(keys.map((k) => k.name)).toEqual([`${TAG} A key`]);
    expect(keys.some((k) => k.id === keyB.id)).toBe(false);
  });

  it("listAccountsForPrivacy and getMarketingConsent do not reach the other organisation", async () => {
    expect((await listAccountsForPrivacy(adminA)).map((a) => a.id)).toEqual([accountA]);
    expect(await getMarketingConsent(adminA, accountB)).toBeNull();
    expect(await getMarketingConsent(adminA, accountA)).toEqual({ value: false, canEdit: true });
  });
});

describe("cims writes by id are NOT_FOUND across organisations", () => {
  it("refuses every change to the other organisation's records and leaves them as they were", async () => {
    const before = await snapshotB();

    expect((await caught(changeUser(adminA, repB.id, { role: "ADMIN" }))).code).toBe("NOT_FOUND");
    expect((await caught(changeUser(adminA, adminB.id, { active: "false" }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(revokeApiKey(adminA, keyB.id))).code).toBe("NOT_FOUND");
    expect((await caught(exportAccount(adminA, accountB))).code).toBe("NOT_FOUND");
    expect((await caught(eraseAccount(adminA, accountB))).code).toBe("NOT_FOUND");
    expect((await caught(setMarketingConsent(adminA, accountB, { consent: "false" }))).code).toBe(
      "NOT_FOUND",
    );
    // A key cannot be made for someone who is not a member here.
    const err = await caught(createApiKey(adminA, { name: "Borrowed", userId: repB.id }));
    expect(err.fields?.userId).toBe("Pick an active user.");

    expect(await snapshotB()).toEqual(before);
    expect(before.account.consentMarketing).toBe(true);
    expect(before.contacts.map((c) => c.email)).toEqual(["ruth.Bravo@kafue.example"]);
    expect(await orgA.db.apiKey.count({ where: { userId: repB.id } })).toBe(0);
    // None of the refused calls left an audit row in A either.
    expect(
      await orgA.db.auditLog.count({ where: { entityId: { in: [repB.id, keyB.id, accountB] } } }),
    ).toBe(0);
  });

  it("erasing A's account does not touch B's contact with the same phone", async () => {
    expect(await eraseAccount(adminA, accountA)).toEqual({ contactsErased: 1, filesDeleted: 0 });
    const contact = await orgB.db.contact.findFirstOrThrow({ where: { accountId: accountB } });
    expect(contact).toMatchObject({ firstName: "Ruth", phone: "+260977123456" });
  });
});

describe("the product catalogue is each organisation's own", () => {
  const CODE = `${TAG.toUpperCase()}V`;
  const product = (name: string, listPrice: string) => ({
    code: CODE,
    name,
    category: "Connectivity",
    listPrice,
  });
  const rowOf = (admin: SessionUser) =>
    listProducts(admin).then((rows) => rows.filter((p) => p.code === CODE));

  it("two organisations can each have a product with the same code", async () => {
    await createProduct(adminA, product("Voice for A", "48000"));
    // The code is taken in A only: B may use it, A may not use it twice.
    await createProduct(adminB, product("Voice for B", "52000"));
    const again = await caught(createProduct(adminA, product("Another", "1")));
    expect(again.fields?.code).toBe("Another product already uses this code.");

    expect(await rowOf(adminA)).toEqual([
      { code: CODE, name: "Voice for A", category: "Connectivity", listPrice: 4_800_000 },
    ]);
    expect(await rowOf(adminB)).toEqual([
      { code: CODE, name: "Voice for B", category: "Connectivity", listPrice: 5_200_000 },
    ]);
    expect(await db.product.count({ where: { code: CODE } })).toBe(2);
  });

  it("updating one does not change the other", async () => {
    const before = await orgB.db.product.findFirstOrThrow({ where: { code: CODE } });
    const auditsB = await orgB.db.auditLog.count();

    const saved = await updateProduct(adminA, CODE, product("SIP Voice for A", "60000"));
    expect(saved).toMatchObject({ code: CODE, name: "SIP Voice for A", listPrice: 6_000_000 });

    expect(await orgB.db.product.findFirstOrThrow({ where: { code: CODE } })).toEqual(before);
    expect(before).toMatchObject({ name: "Voice for B", listPrice: 5_200_000 });
    expect(await orgB.db.auditLog.count()).toBe(auditsB);
    expect((await rowOf(adminA))[0]?.name).toBe("SIP Voice for A");
    expect((await rowOf(adminB))[0]?.name).toBe("Voice for B");
  });
});

describe("one person in two organisations", () => {
  let shared: SessionUser;

  beforeAll(async () => {
    shared = await orgA.user("shared", "REP", "north");
  });

  it("changeUser on someone who is only a member of another organisation is NOT_FOUND", async () => {
    expect((await caught(changeUser(adminB, shared.id, { role: "MANAGER" }))).code).toBe(
      "NOT_FOUND",
    );
    expect(await memberOf(shared.id, orgB.id)).toBeNull();
    expect(await memberOf(shared.id, orgA.id)).toMatchObject({ role: "REP", active: true });
  });

  it("createUser with an email that has an account elsewhere adds a membership and keeps the password", async () => {
    const hashBefore = (await db.user.findUniqueOrThrow({ where: { id: shared.id } })).password;
    const usersBefore = await db.user.count({ where: { email: shared.email } });

    const row = await createUser(adminB, {
      name: "A different name",
      email: shared.email,
      role: "MANAGER",
      teamId: "south",
      password: "a-brand-new-password-1",
    });

    expect(row).toMatchObject({ id: shared.id, role: "MANAGER", team: "south", active: true });
    const person = await db.user.findUniqueOrThrow({ where: { id: shared.id } });
    expect(person.password).toBe(hashBefore);
    expect(await verifyPassword("a-brand-new-password-1", person.password).catch(() => false)).toBe(
      false,
    );
    expect(person.name).toBe(shared.name);
    expect(await db.user.count({ where: { email: shared.email } })).toBe(usersBefore);
    expect(await db.membership.count({ where: { userId: shared.id } })).toBe(2);
    // The membership in A is as it was.
    expect(await memberOf(shared.id, orgA.id)).toMatchObject({
      role: "REP",
      teamId: shared.teamId,
    });
    // Adding the same person to B a second time is refused.
    const again = await caught(
      createUser(adminB, {
        name: "Again",
        email: shared.email,
        role: "REP",
        password: "long-enough-1",
      }),
    );
    expect(again.fields?.email).toBe("Someone already uses this email.");
  });

  it("has an independent role and active flag in each organisation", async () => {
    const inA = () => listUsers(adminA).then((rows) => rows.find((u) => u.id === shared.id));
    const inB = () => listUsers(adminB).then((rows) => rows.find((u) => u.id === shared.id));
    expect(await inA()).toMatchObject({ role: "REP", team: "north", active: true });
    expect(await inB()).toMatchObject({ role: "MANAGER", team: "south", active: true });

    await changeUser(adminB, shared.id, { role: "READONLY" });
    expect(await inA()).toMatchObject({ role: "REP", active: true });
    expect(await inB()).toMatchObject({ role: "READONLY", active: true });

    await changeUser(adminA, shared.id, { active: "false" });
    expect(await inA()).toMatchObject({ role: "REP", active: false });
    expect(await inB()).toMatchObject({ role: "READONLY", active: true });
    await changeUser(adminA, shared.id, { active: "true" });
  });

  it("an API key resolves to the key's organisation and stops when that membership is deactivated", async () => {
    const a = await createApiKey(adminA, { name: `${TAG} shared in A`, userId: shared.id });
    const b = await createApiKey(adminB, { name: `${TAG} shared in B`, userId: shared.id });

    expect(await userFromApiKey(a.key)).toMatchObject({
      id: shared.id,
      organisationId: orgA.id,
      role: "REP",
      teamId: shared.teamId,
    });
    expect(await userFromApiKey(b.key)).toMatchObject({
      id: shared.id,
      organisationId: orgB.id,
      role: "READONLY",
      teamId: (await orgB.db.team.findFirstOrThrow({ where: { name: "south" } })).id,
    });

    // Deactivated in B only: B's key stops, the same person's key in A keeps working.
    await changeUser(adminB, shared.id, { active: "false" });
    expect(await userFromApiKey(b.key)).toBeNull();
    expect(await userFromApiKey(a.key)).toMatchObject({ id: shared.id, organisationId: orgA.id });

    await changeUser(adminB, shared.id, { active: "true" });
    expect(await userFromApiKey(b.key)).toMatchObject({ organisationId: orgB.id });
  });
});
