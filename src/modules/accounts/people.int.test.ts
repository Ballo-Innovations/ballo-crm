import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { convertLead, createLead } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createContact, createPerson, updateContact } from "./mutations";
import { listAccounts } from "./queries";
import { parseListParams } from "./service";

// E21-01: people as customers. A person served on their own is a PERSON account holding them
// as its one contact, so deals, timeline and messages work unchanged.
const TAG = `pp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let church: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let otherRep: SessionUser;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  church = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  await db.organisation.update({ where: { id: church.id }, data: { serves: "PEOPLE" } });
  rep = await church.user("rep", "REP", `${TAG}-a`);
  otherRep = await other.user("rep", "REP", `${TAG}-b`);
}, 60_000);

afterAll(async () => {
  await church.remove();
  await other.remove();
}, 60_000);

describe("people as customers (E21-01)", () => {
  let personId = "";

  it("creates a person: a PERSON account named after them with them as its contact, audited", async () => {
    const made = await createPerson(rep, {
      firstName: "Ruth",
      lastName: "Mwansa",
      email: "ruth@example.org",
      phone: "097 123 4567",
      sector: "RETAIL",
    });
    personId = made.id;
    const account = await church.db.account.findUniqueOrThrow({
      where: { id: made.id },
      select: { kind: true, name: true, ownerId: true, contacts: { select: { firstName: true } } },
    });
    expect(account).toMatchObject({ kind: "PERSON", name: "Ruth Mwansa", ownerId: rep.id });
    expect(account.contacts).toEqual([{ firstName: "Ruth" }]);
    const audit = await db.auditLog.findFirst({
      where: { organisationId: church.id, entity: "Account", entityId: made.id },
    });
    expect(audit?.action).toBe("CREATE");
  });

  it("refuses a person without a name, and a second contact on a person", async () => {
    expect(
      (await caught(createPerson(rep, { firstName: "", lastName: "X", sector: "RETAIL" }))).code,
    ).toBe("VALIDATION");
    expect(
      (await caught(createContact(rep, personId, { firstName: "Ann", lastName: "B" }))).code,
    ).toBe("VALIDATION");
  });

  it("renames the person when their contact's name changes", async () => {
    const contact = await church.db.contact.findFirstOrThrow({ where: { accountId: personId } });
    await updateContact(rep, contact.id, {
      firstName: "Ruthie",
      lastName: "Mwansa",
      influence: "3",
      stance: "NEUTRAL",
    });
    const a = await church.db.account.findUniqueOrThrow({ where: { id: personId } });
    expect(a.name).toBe("Ruthie Mwansa");
  });

  it("lists people and organisations apart", async () => {
    await church.db.account.create({
      data: { name: `${TAG} Grace Bakery`, sector: "RETAIL", ownerId: rep.id },
    });
    const people = await listAccounts(rep, parseListParams({ kind: "person" }));
    expect(people.rows.map((r) => r.name)).toEqual(["Ruthie Mwansa"]);
    expect(people.rows[0]!.kind).toBe("PERSON");
    const orgs = await listAccounts(rep, parseListParams({ kind: "organisation" }));
    expect(orgs.rows.map((r) => r.name)).toEqual([`${TAG} Grace Bakery`]);
    expect((await listAccounts(rep, parseListParams({}))).rows).toHaveLength(2);
  });

  it("converts a lead into a person when the organisation serves people", async () => {
    const lead = await church.db.lead.create({
      data: {
        company: "Joseph Banda",
        contactName: "Joseph Banda",
        sector: "RETAIL",
        status: "QUALIFIED",
        ownerId: rep.id,
      },
    });
    const r = await convertLead(rep, lead.id, {
      accountId: "",
      sector: "",
      name: "Membership",
      amount: "0",
      closeDate: "2027-03-31",
    });
    const a = await church.db.account.findUniqueOrThrow({
      where: { id: r.accountId },
      select: { kind: true, name: true },
    });
    expect(a).toEqual({ kind: "PERSON", name: "Joseph Banda" });
  });

  it("files a lead under the person's own name when the organisation serves people", async () => {
    const made = await createLead(rep, {
      company: "",
      contactName: "Mary Tembo",
      sector: "RETAIL",
    });
    const lead = await church.db.lead.findUniqueOrThrow({ where: { id: made.id } });
    expect(lead.company).toBe("Mary Tembo");
  });

  it("never shows one organisation's people to another", async () => {
    const theirs = await listAccounts(otherRep, parseListParams({ kind: "person" }));
    expect(theirs.rows).toEqual([]);
    expect(
      (await caught(createContact(otherRep, personId, { firstName: "A", lastName: "B" }))).code,
    ).toBe("NOT_FOUND");
  });
});
