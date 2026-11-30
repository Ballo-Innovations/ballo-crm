import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";

import { convertLead } from "./mutations";

// E1-02 against a real database.
const TAG = `cv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const userIds: string[] = [];
let rep: SessionUser;
let teammate: SessionUser;
let otherTeam: SessionUser;
let existingId: string;
let farAccountId: string;

const deal = (over: Record<string, string> = {}) => ({
  accountId: "",
  sector: "",
  name: `${TAG} Colocation`,
  amount: "250,000",
  closeDate: "2027-03-31",
  ...over,
});
const lead = (company: string, over: Record<string, unknown> = {}) =>
  db.lead.create({
    data: {
      company: `${TAG} ${company}`,
      contactName: "Ruth Phiri",
      email: "ruth@example.zm",
      phone: "+260977123456",
      sector: "RETAIL",
      status: "QUALIFIED",
      ownerId: rep.id,
      ...over,
    },
  });

beforeAll(async () => {
  const mk = async (s: string, team: string) => {
    const u = await db.user.create({
      data: {
        email: `${TAG}-${s}@test.local`,
        name: `${TAG} ${s}`,
        password: "x",
        role: "REP",
        teamId: `${TAG}-${team}`,
      },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", "a");
  teammate = await mk("mate", "a");
  otherTeam = await mk("other", "b");
  existingId = (
    await db.account.create({
      data: { name: `${TAG} Existing Co`, sector: "MINING", ownerId: rep.id },
    })
  ).id;
  farAccountId = (
    await db.account.create({
      data: { name: `${TAG} Far Co`, sector: "MINING", ownerId: otherTeam.id },
    })
  ).id;
});

afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.contact.deleteMany({ where: { accountId: { in: accounts } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("convertLead", () => {
  it("to a new account: creates the account, the contact and a Qualify deal, and marks the lead CONVERTED", async () => {
    const l = await lead("Kafue Valley Foods");
    const r = await convertLead(rep, l.id, deal());
    const account = await db.account.findUniqueOrThrow({ where: { id: r.accountId } });
    expect(account).toMatchObject({
      name: `${TAG} Kafue Valley Foods`,
      sector: "RETAIL",
      ownerId: rep.id,
    });
    const contact = await db.contact.findFirstOrThrow({ where: { accountId: r.accountId } });
    expect(contact).toMatchObject({
      firstName: "Ruth",
      lastName: "Phiri",
      email: "ruth@example.zm",
    });
    const opp = await db.opportunity.findUniqueOrThrow({ where: { id: r.opportunityId } });
    expect(opp).toMatchObject({
      stage: "QUALIFY",
      grade: "BRONZE",
      amount: 25_000_000,
      ownerId: rep.id,
      accountId: r.accountId,
    });
    const after = await db.lead.findUniqueOrThrow({ where: { id: l.id } });
    expect(after).toMatchObject({
      status: "CONVERTED",
      convertedAccountId: r.accountId,
      convertedOpportunityId: r.opportunityId,
    });
    const audit = await db.auditLog.findFirst({
      where: { entity: "Lead", entityId: l.id, action: "UPDATE" },
    });
    expect(audit?.after).toMatchObject({ status: "CONVERTED" });
  });

  it("to an existing account: adds the deal there and does not duplicate a contact with the same email", async () => {
    await db.contact.create({
      data: {
        accountId: existingId,
        firstName: "Ruth",
        lastName: "Phiri",
        email: "ruth@example.zm",
      },
    });
    const l = await lead("Existing branch");
    const r = await convertLead(rep, l.id, deal({ accountId: existingId }));
    expect(r.accountId).toBe(existingId);
    expect(await db.contact.count({ where: { accountId: existingId } })).toBe(1);
  });

  it("needs a sector for a new account when the lead has none", async () => {
    const l = await lead("No sector Ltd", { sector: null });
    const err = (await convertLead(rep, l.id, deal()).catch((e: unknown) => e)) as AppError;
    expect(err.fields?.sector).toBe("Pick a sector for the new account.");
  });

  it("refuses an account the user cannot see, and a lead converted already", async () => {
    const l = await lead("Twice Co");
    expect(
      (
        (await convertLead(rep, l.id, deal({ accountId: farAccountId })).catch(
          (e: unknown) => e,
        )) as AppError
      ).code,
    ).toBe("NOT_FOUND");
    await convertLead(rep, l.id, deal());
    expect(((await convertLead(rep, l.id, deal()).catch((e: unknown) => e)) as AppError).code).toBe(
      "CONFLICT",
    );
  });

  it("lets only the lead's owner or a manager convert it", async () => {
    const l = await lead("Not yours");
    expect(
      ((await convertLead(teammate, l.id, deal()).catch((e: unknown) => e)) as AppError).code,
    ).toBe("FORBIDDEN");
  });
});
