import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { eraseAccount, exportAccount, setMarketingConsent } from "./mutations";

// E8-05: export (TC-71), erase (TC-72) and marketing consent, against a real database.
const TAG = `dp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let accountId: string;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  await org.db.contact.createMany({
    data: [
      {
        accountId,
        firstName: "Ruth",
        lastName: "Phiri",
        title: "CFO",
        email: "ruth@kafue.example",
        phone: "+260977123456",
      },
      { accountId, firstName: "Chanda", lastName: "Mumba", email: "chanda@kafue.example" },
    ],
  });
  const opp = await org.db.opportunity.create({
    data: {
      name: `${TAG} Racks`,
      accountId,
      ownerId: rep.id,
      amount: 1_000_000_00,
      closeDate: new Date("2027-01-31"),
    },
  });
  const templateId = (
    await org.db.contractTemplate.create({ data: { name: `${TAG} MSA`, body: "Terms" } })
  ).id;
  await org.db.contract.create({
    data: {
      accountId,
      opportunityId: opp.id,
      templateId,
      title: `${TAG} Colocation MSA`,
      annualValue: 1_000_000_00,
      startDate: new Date("2027-01-01"),
      endDate: new Date("2028-01-01"),
      mergeData: {},
    },
  });
});

afterAll(async () => {
  await org.remove();
});

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

describe("exportAccount (TC-71)", () => {
  it("returns the account with its contacts, opportunities and contracts, and audits EXPORT", async () => {
    const bundle = await exportAccount(admin, accountId);
    expect(bundle.account).toMatchObject({ id: accountId, name: `${TAG} Kafue Foods` });
    expect(bundle.contacts.map((c) => c.email).sort()).toEqual([
      "chanda@kafue.example",
      "ruth@kafue.example",
    ]);
    expect(bundle.opportunities.map((o) => o.name)).toEqual([`${TAG} Racks`]);
    expect(bundle.contracts.map((c) => c.title)).toEqual([`${TAG} Colocation MSA`]);
    expect(bundle.exportedAt).toBeTruthy();
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Account", entityId: accountId, action: "EXPORT" },
    });
    expect(audit?.actorId).toBe(admin.id);
    expect(JSON.stringify(audit?.after)).not.toContain("ruth@kafue.example");
  });

  it("is for admins only", async () => {
    expect((await caught(exportAccount(rep, accountId))).code).toBe("FORBIDDEN");
  });
});

describe("setMarketingConsent", () => {
  it("turns consent on and off, audited", async () => {
    expect(
      (await setMarketingConsent(admin, accountId, { consent: "true" })).consentMarketing,
    ).toBe(true);
    expect(
      (await setMarketingConsent(admin, accountId, { consent: "false" })).consentMarketing,
    ).toBe(false);
    const audits = await org.db.auditLog.count({
      where: { entity: "Account", entityId: accountId, action: "UPDATE" },
    });
    expect(audits).toBe(2);
  });
});

describe("eraseAccount (TC-72)", () => {
  it("is for admins only", async () => {
    expect((await caught(eraseAccount(rep, accountId))).code).toBe("FORBIDDEN");
  });

  it("anonymises every contact, keeps the commercial records, and audits ERASE without the personal data", async () => {
    const r = await eraseAccount(admin, accountId);
    expect(r.contactsErased).toBe(2);
    const contacts = await org.db.contact.findMany({ where: { accountId } });
    expect(
      contacts.every(
        (c) => c.firstName === "Erased" && c.lastName === "" && !c.email && !c.phone && !c.title,
      ),
    ).toBe(true);
    expect(await org.db.opportunity.count({ where: { accountId } })).toBe(1);
    expect(await org.db.contract.count({ where: { accountId } })).toBe(1);
    expect((await org.db.account.findUniqueOrThrow({ where: { id: accountId } })).name).toBe(
      `${TAG} Kafue Foods`,
    );
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Account", entityId: accountId, action: "ERASE" },
    });
    expect(audit?.actorId).toBe(admin.id);
    const text = JSON.stringify([audit?.before, audit?.after]);
    expect(text).not.toContain("ruth@kafue.example");
    expect(text).not.toContain("Phiri");
  });
});
