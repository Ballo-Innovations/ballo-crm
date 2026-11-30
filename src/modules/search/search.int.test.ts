import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";

import { searchRecords } from "./queries";

// E8-06: global search across accounts, contacts, opportunities and contracts, scoped by row filters.
const TAG = `sr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let admin: SessionUser;
let repA: SessionUser;
let repB: SessionUser;
const ids: { accounts: string[]; templates: string[] } = { accounts: [], templates: [] };

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"], teamId: string | null) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${s}@test.local`, name: `${TAG} ${s}`, password: "x", role, teamId },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  admin = await mk("admin", "ADMIN", null);
  repA = await mk("repa", "REP", `${TAG}-a`);
  repB = await mk("repb", "REP", `${TAG}-b`);
  const template = await db.contractTemplate.create({ data: { name: `${TAG} MSA`, body: "x" } });
  ids.templates.push(template.id);
  for (const [owner, label] of [
    [repA, "Alpha"],
    [repB, "Bravo"],
  ] as const) {
    const a = await db.account.create({
      data: { name: `${TAG} ${label} Mills`, sector: "RETAIL", ownerId: owner.id },
    });
    ids.accounts.push(a.id);
    await db.contact.create({
      data: {
        accountId: a.id,
        firstName: `${TAG}`,
        lastName: `${label}son`,
        email: `${label}@x.zm`,
      },
    });
    await db.opportunity.create({
      data: {
        name: `${TAG} ${label} Racks`,
        accountId: a.id,
        ownerId: owner.id,
        amount: 100_00,
        closeDate: new Date("2027-01-31"),
      },
    });
    await db.contract.create({
      data: {
        accountId: a.id,
        templateId: template.id,
        title: `${TAG} ${label} MSA`,
        annualValue: 100_00,
        startDate: new Date("2027-01-01"),
        endDate: new Date("2028-01-01"),
        mergeData: {},
      },
    });
  }
});

afterAll(async () => {
  await db.contract.deleteMany({ where: { accountId: { in: ids.accounts } } });
  await db.contractTemplate.deleteMany({ where: { id: { in: ids.templates } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: ids.accounts } } });
  await db.contact.deleteMany({ where: { accountId: { in: ids.accounts } } });
  await db.account.deleteMany({ where: { id: { in: ids.accounts } } });
  await db.user.deleteMany({ where: { id: { in: [admin.id, repA.id, repB.id] } } });
});

describe("searchRecords", () => {
  it("finds accounts, contacts, opportunities and contracts, grouped, each with a link that opens it", async () => {
    const r = await searchRecords(admin, `${TAG} Alpha`);
    expect(r.map((x) => x.group).sort()).toEqual([
      "Accounts",
      "Contacts",
      "Contracts",
      "Opportunities",
    ]);
    const opp = r.find((x) => x.group === "Opportunities")!;
    expect(opp.href).toMatch(/^\/pipeline\?open=/);
    expect(r.find((x) => x.group === "Accounts")!.href).toMatch(/^\/accounts\?open=/);
    expect(r.find((x) => x.group === "Contacts")!.href).toMatch(
      /^\/accounts\?open=.+&section=contacts$/,
    );
    expect(r.find((x) => x.group === "Contracts")!.href).toMatch(/^\/contracts\?open=/);
  });

  it("never shows a rep another team's records", async () => {
    const r = await searchRecords(repA, TAG);
    expect(r.length).toBe(4);
    expect(r.every((x) => !x.title.includes("Bravo"))).toBe(true);
    expect(await searchRecords(repB, `${TAG} Alpha`)).toEqual([]);
  });

  it("returns nothing for a blank or one-letter query", async () => {
    expect(await searchRecords(admin, " ")).toEqual([]);
    expect(await searchRecords(admin, "a")).toEqual([]);
  });
});
