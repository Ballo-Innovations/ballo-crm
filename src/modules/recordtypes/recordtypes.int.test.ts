import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createAccount, createPerson } from "@/modules/accounts/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createRecord,
  createRecordType,
  deleteRecord,
  deleteRecordType,
  moveRecordType,
  setRecordTypeArchived,
  updateRecord,
  updateRecordType,
} from "./mutations";
import {
  getRecord,
  getRecordTypeSettings,
  getRecordTypesNav,
  listLinkedRecords,
  listRecords,
  searchLinkTargets,
} from "./queries";

// E22-01 to E22-04: an organisation's own record types and their records, against a real
// database: who may define and change them, links and who sees what, and isolation.
const TAG = `rt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let farRep: SessionUser;
let viewer: SessionUser;
let otherAdmin: SessionUser;
let acme = "";
let ruthAccount = "";
let ruth = "";
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const POLICY = {
  nameOne: "Policy",
  nameMany: "Policies",
  links: ["account", "contact"],
  fields: [
    { label: "Status", type: "SELECT", options: "Active\nLapsed" },
    { label: "Premium", type: "NUMBER", required: "on" },
    { label: "Underwriter", type: "TEXT" },
  ],
};

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP", `${TAG}-a`);
  farRep = await org.user("far", "REP", `${TAG}-b`);
  viewer = await org.user("viewer", "READONLY");
  otherAdmin = await other.user("admin", "ADMIN");
  acme = (
    await createAccount(rep, {
      name: `${TAG} Acme`,
      sector: "RETAIL",
      tier: "TIER2",
      lifecycle: "ACTIVE",
    })
  ).id;
  ruthAccount = (
    await createPerson(rep, { firstName: "Ruth", lastName: `${TAG}son`, sector: "RETAIL" })
  ).id;
  ruth = (
    await org.db.contact.findFirstOrThrow({
      where: { accountId: ruthAccount },
      select: { id: true },
    })
  ).id;
}, 60_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("record types (E22-01)", () => {
  let policyId = "";

  it("only an admin defines a type", async () => {
    expect((await caught(createRecordType(rep, POLICY))).code).toBe("FORBIDDEN");
  });

  it("creates a type with its address, links and field keys, audited", async () => {
    const t = await createRecordType(admin, POLICY);
    policyId = t.id;
    expect(t.key).toBe("policies");
    expect(t.links).toEqual(["account", "contact"]);
    expect(t.fields.map((f) => [f.key, f.type, f.required])).toEqual([
      ["status", "SELECT", false],
      ["premium", "NUMBER", true],
      ["underwriter", "TEXT", false],
    ]);
    const log = await org.db.auditLog.findFirst({
      where: { entity: "RecordType", entityId: t.id, action: "CREATE" },
    });
    expect(log?.actorId).toBe(admin.id);
  });

  it("refuses a second type with the same name", async () => {
    const err = await caught(createRecordType(admin, { nameOne: "Policy", nameMany: "policies" }));
    expect(err.code).toBe("CONFLICT");
    expect(err.fields).toEqual({ nameMany: "Pick another name." });
  });

  it("puts the type in the menu and in Settings with its record count", async () => {
    expect(await getRecordTypesNav(org.id)).toEqual([
      { key: "policies", nameOne: "Policy", nameMany: "Policies" },
    ]);
    const settings = await getRecordTypeSettings(admin);
    expect(settings.types.map((t) => [t.key, t.records])).toEqual([["policies", 0]]);
    expect(settings.limit).toBeNull(); // The test organisation is on Enterprise.
  });

  it("holds a Starter organisation to its plan's three types", async () => {
    await db.organisation.update({ where: { id: other.id }, data: { plan: "STARTER" } });
    for (const n of ["One", "Two", "Three"]) {
      await createRecordType(otherAdmin, { nameOne: n, nameMany: `${n}s` });
    }
    const err = await caught(createRecordType(otherAdmin, { nameOne: "Four", nameMany: "Fours" }));
    expect(err.code).toBe("FORBIDDEN");
    expect(err.message).toContain("3 record types");
  });

  describe("records (E22-03)", () => {
    let mtr = "";

    it("someone who only views cannot add a record", async () => {
      expect((await caught(createRecord(viewer, "policies", { name: "X" }))).code).toBe(
        "FORBIDDEN",
      );
    });

    it("checks the values against the type's fields", async () => {
      const err = await caught(
        createRecord(rep, "policies", { name: "MTR-0042", "cf.status": "Pending" }),
      );
      expect(err.code).toBe("VALIDATION");
      expect(err.fields).toEqual({
        "cf.status": "Pick one of the Status choices.",
        "cf.premium": "Enter Premium.",
      });
    });

    it("adds a record linked to an account, audited", async () => {
      mtr = (
        await createRecord(rep, "policies", {
          name: "MTR-0042",
          accountId: acme,
          "cf.status": "Active",
          "cf.premium": "12,500",
          "cf.underwriter": "Kafue Mutual",
        })
      ).id;
      const stored = await org.db.customRecord.findUniqueOrThrow({ where: { id: mtr } });
      expect(stored.values).toEqual({
        status: "Active",
        premium: 12500,
        underwriter: "Kafue Mutual",
      });
      expect(stored.accountId).toBe(acme);
      expect(stored.createdById).toBe(rep.id);
      const log = await org.db.auditLog.findFirst({
        where: { entity: "CustomRecord", entityId: mtr, action: "CREATE" },
      });
      expect(log?.actorId).toBe(rep.id);
    });

    it("a record linked to a person carries the person's account", async () => {
      const id = (
        await createRecord(rep, "policies", {
          name: "LIFE-0007",
          contactId: ruth,
          "cf.premium": "900",
        })
      ).id;
      const stored = await org.db.customRecord.findUniqueOrThrow({ where: { id } });
      expect(stored.contactId).toBe(ruth);
      expect(stored.accountId).toBe(ruthAccount);
    });

    it("refuses a link the type does not offer, and one the user cannot see", async () => {
      const deal = await caught(
        createRecord(rep, "policies", { name: "X", opportunityId: "nope", "cf.premium": "1" }),
      );
      expect(deal.fields).toEqual({
        opportunityId: "That link isn't offered for this record type.",
      });
      const hidden = await caught(
        createRecord(farRep, "policies", { name: "X", accountId: acme, "cf.premium": "1" }),
      );
      expect(hidden.fields).toEqual({ accountId: "Pick one from the list." });
    });

    it("lists the type's records and finds them by name, by a text value and by account", async () => {
      const all = await listRecords(admin, "policies");
      expect(all?.total).toBe(2);
      expect(all?.rows.map((r) => r.name).sort()).toEqual(["LIFE-0007", "MTR-0042"]);
      const row = all?.rows.find((r) => r.name === "MTR-0042");
      expect(row?.account).toEqual({ id: acme, name: `${TAG} Acme` });
      const byName = await listRecords(admin, "policies", { q: "mtr" });
      expect(byName?.rows.map((r) => r.name)).toEqual(["MTR-0042"]);
      const byValue = await listRecords(admin, "policies", { q: "kafue" });
      expect(byValue?.rows.map((r) => r.name)).toEqual(["MTR-0042"]);
      const byAccount = await listRecords(admin, "policies", { q: `${TAG} Acme` });
      expect(byAccount?.rows.map((r) => r.name)).toEqual(["MTR-0042"]);
      const active = await listRecords(admin, "policies", { filter: { status: ["Active"] } });
      expect(active?.rows.map((r) => r.name)).toEqual(["MTR-0042"]);
      expect([active?.total, active?.grandTotal]).toEqual([1, 2]);
      const blank = await listRecords(admin, "policies", { filter: { status: ["__blank"] } });
      expect(blank?.rows.map((r) => r.name)).toEqual(["LIFE-0007"]);
      expect(await listRecords(admin, "nothing-here")).toBeNull();
    });

    it("a rep sees only the records of accounts they may see", async () => {
      expect((await listRecords(farRep, "policies"))?.total).toBe(0);
      expect(await getRecord(farRep, mtr)).toBeNull();
      expect((await caught(updateRecord(farRep, mtr, { name: "Mine now" }))).code).toBe(
        "NOT_FOUND",
      );
      expect((await getRecord(rep, mtr))?.record.canEdit).toBe(true);
      expect((await getRecord(viewer, mtr))?.record.canEdit).toBe(false);
    });

    it("a record linked to nothing is seen by all and changed by its creator or a manager", async () => {
      const id = (await createRecord(farRep, "policies", { name: "FLOAT-1", "cf.premium": "5" }))
        .id;
      expect((await getRecord(rep, id))?.record.canEdit).toBe(false);
      expect((await caught(updateRecord(rep, id, { name: "Taken" }))).code).toBe("FORBIDDEN");
      expect((await getRecord(farRep, id))?.record.canEdit).toBe(true);
      await deleteRecord(admin, id);
      expect(await org.db.customRecord.count({ where: { id } })).toBe(0);
    });

    it("updates values, keeping those the save does not name, audited", async () => {
      await updateRecord(rep, mtr, { name: "MTR-0042", "cf.status": "Lapsed" });
      const stored = await org.db.customRecord.findUniqueOrThrow({ where: { id: mtr } });
      expect(stored.values).toEqual({
        status: "Lapsed",
        premium: 12500,
        underwriter: "Kafue Mutual",
      });
      expect(stored.accountId).toBe(acme);
      const log = await org.db.auditLog.findFirst({
        where: { entity: "CustomRecord", entityId: mtr, action: "UPDATE" },
      });
      expect(log).not.toBeNull();
    });

    it("shows linked records on the account and the person, by type (E22-04)", async () => {
      const onAccount = await listLinkedRecords(rep, "account", acme);
      expect(onAccount.canAdd).toBe(true);
      expect(onAccount.groups.map((g) => [g.type.key, g.records.map((r) => r.name)])).toEqual([
        ["policies", ["MTR-0042"]],
      ]);
      expect(onAccount.groups[0]?.addAs).toEqual({
        link: "account",
        ref: { id: acme, name: `${TAG} Acme` },
      });
      const onPerson = await listLinkedRecords(rep, "contact", ruth);
      expect(onPerson.groups[0]?.records.map((r) => r.name)).toEqual(["LIFE-0007"]);
      // A person served on their own: their page is their account's, and it shows the same.
      const onPersonPage = await listLinkedRecords(rep, "account", ruthAccount);
      expect(onPersonPage.groups[0]?.records.map((r) => r.name)).toEqual(["LIFE-0007"]);
      // Policies do not link to deals, so a deal's drawer has no section for them.
      expect((await listLinkedRecords(rep, "deal", "any")).groups).toEqual([]);
      // Someone who may not see the account gets nothing about it.
      expect((await listLinkedRecords(farRep, "account", acme)).groups).toEqual([]);
      expect((await listLinkedRecords(viewer, "account", acme)).canAdd).toBe(false);
    });

    it("a type that links to people only is added to the person from their own page", async () => {
      const plots = await createRecordType(admin, {
        nameOne: "Plot",
        nameMany: "Plots",
        links: ["contact"],
      });
      const view = await listLinkedRecords(rep, "account", ruthAccount);
      const group = view.groups.find((g) => g.type.key === "plots");
      expect(group?.addAs).toEqual({ link: "contact", ref: { id: ruth, name: `Ruth ${TAG}son` } });
      // On a company's page there is no single person, so the form asks.
      const onCompany = await listLinkedRecords(rep, "account", acme);
      expect(onCompany.groups.find((g) => g.type.key === "plots")?.addAs).toBeNull();
      await deleteRecordType(admin, plots.id);
    });

    it("offers link targets the user may see, by name", async () => {
      expect((await searchLinkTargets(rep, "account", TAG)).map((o) => o.id)).toContain(acme);
      expect(await searchLinkTargets(farRep, "account", TAG)).toEqual([]);
      const people = await searchLinkTargets(rep, "contact", `ruth ${TAG}`);
      expect(people).toEqual([{ id: ruth, name: `Ruth ${TAG}son`, hint: null }]);
      expect(await searchLinkTargets(rep, "account", "a")).toEqual([]);
    });
  });

  describe("changing a type (E22-02)", () => {
    it("keeps a renamed field's key and refuses a new type for it", async () => {
      const renamed = await updateRecordType(admin, policyId, {
        ...POLICY,
        fields: [
          { key: "status", label: "State", type: "SELECT", options: ["Active", "Lapsed"] },
          { key: "premium", label: "Premium", type: "NUMBER", required: true },
          { key: "underwriter", label: "Underwriter", type: "TEXT" },
        ],
      });
      expect(renamed.fields[0]).toMatchObject({ key: "status", label: "State" });
      const err = await caught(
        updateRecordType(admin, policyId, {
          ...POLICY,
          fields: [{ key: "premium", label: "Premium", type: "TEXT" }],
        }),
      );
      expect(err.code).toBe("VALIDATION");
      expect(err.fields).toHaveProperty("fields.0.type");
    });

    it("removing a field deletes its values from the type's records only", async () => {
      await updateRecordType(admin, policyId, {
        ...POLICY,
        fields: [
          { key: "status", label: "State", type: "SELECT", options: ["Active", "Lapsed"] },
          { key: "premium", label: "Premium", type: "NUMBER", required: true },
        ],
      });
      const rows = await org.db.customRecord.findMany({
        where: { typeId: policyId },
        select: { name: true, values: true },
        orderBy: { name: "asc" },
      });
      expect(rows).toEqual([
        { name: "LIFE-0007", values: { premium: 900 } },
        { name: "MTR-0042", values: { status: "Lapsed", premium: 12500 } },
      ]);
    });

    it("a type that holds records is archived, not deleted", async () => {
      const err = await caught(deleteRecordType(admin, policyId));
      expect(err.code).toBe("CONFLICT");
      expect(err.message).toContain("2 records");
      await setRecordTypeArchived(admin, policyId, true);
      expect(await getRecordTypesNav(org.id)).toEqual([]);
      expect(await listRecords(admin, "policies")).toBeNull();
      expect((await caught(createRecord(rep, "policies", { name: "X" }))).code).toBe("NOT_FOUND");
      expect((await getRecordTypeSettings(admin)).types[0]).toMatchObject({
        archived: true,
        records: 2,
      });
      await setRecordTypeArchived(admin, policyId, false);
      expect((await listRecords(admin, "policies"))?.total).toBe(2);
    });

    it("orders the types in the menu and deletes an empty one", async () => {
      const claims = await createRecordType(admin, { nameOne: "Claim", nameMany: "Claims" });
      expect((await getRecordTypesNav(org.id)).map((t) => t.key)).toEqual(["policies", "claims"]);
      await moveRecordType(admin, claims.id, "up");
      expect((await getRecordTypesNav(org.id)).map((t) => t.key)).toEqual(["claims", "policies"]);
      await deleteRecordType(admin, claims.id);
      expect((await getRecordTypesNav(org.id)).map((t) => t.key)).toEqual(["policies"]);
    });
  });

  describe("isolation (ADR-005)", () => {
    it("another organisation sees none of the types or records and cannot reach them by id", async () => {
      expect((await getRecordTypesNav(other.id)).map((t) => t.key)).not.toContain("policies");
      expect(await listRecords(otherAdmin, "policies")).toBeNull();
      const mine = await org.db.customRecord.findFirstOrThrow({ where: { name: "MTR-0042" } });
      expect(await getRecord(otherAdmin, mine.id)).toBeNull();
      expect((await caught(updateRecord(otherAdmin, mine.id, { name: "Theirs" }))).code).toBe(
        "NOT_FOUND",
      );
      expect((await caught(deleteRecordType(otherAdmin, policyId))).code).toBe("NOT_FOUND");
      expect(
        (await caught(updateRecordType(otherAdmin, policyId, { ...POLICY, fields: [] }))).code,
      ).toBe("NOT_FOUND");
    });

    it("the same address can be used by two organisations", async () => {
      await db.organisation.update({ where: { id: other.id }, data: { plan: "ENTERPRISE" } });
      const theirs = await createRecordType(otherAdmin, {
        nameOne: "Policy",
        nameMany: "Policies",
      });
      expect(theirs.key).toBe("policies");
      expect((await listRecords(otherAdmin, "policies"))?.total).toBe(0);
    });
  });
});
