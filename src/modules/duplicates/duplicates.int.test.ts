import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { fillBlanks, mergeRecords } from "./mutations";
import { findDuplicateMatches, listDuplicates } from "./queries";

// E18-04: merging moves every related row to the kept record in one transaction, keeps a
// snapshot in MergeLog, needs the right to edit both and rolls back on failure.
const TAG = `dup${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let org: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let other: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  other = await org.user("other", "REP");
});

afterAll(async () => {
  await org?.remove();
});

describe("leads", () => {
  it("lists the pair, merges with the chosen values, moves tasks and segment members, and logs it", async () => {
    const keep = await org.db.lead.create({
      data: {
        company: `${TAG} Kafue Foods Ltd`,
        contactName: "Mwila",
        email: "mwila@kafue.example",
        ownerId: rep.id,
      },
    });
    const dupe = await org.db.lead.create({
      data: {
        company: `${TAG} KAFUE FOODS`,
        contactName: "Mwila B",
        phone: "+260971234567",
        email: "MWILA@kafue.example",
        ownerId: rep.id,
        notes: "From the expo",
      },
    });
    const view = await listDuplicates(admin, "LEAD");
    const pair = view.pairs.find(
      (p) => [p.a.id, p.b.id].sort().join() === [keep.id, dupe.id].sort().join(),
    );
    expect(pair?.rules.sort()).toEqual(["DOMAIN", "EMAIL", "NAME"]);

    await org.db.task.create({
      data: { title: "Call back", dueAt: new Date(), ownerId: rep.id, leadId: dupe.id },
    });
    const seg = await org.db.segment.create({ data: { name: `${TAG} seg`, filter: {} } });
    const seg2 = await org.db.segment.create({ data: { name: `${TAG} seg2`, filter: {} } });
    await org.db.segmentMember.create({ data: { segmentId: seg.id, leadId: keep.id } });
    await org.db.segmentMember.create({ data: { segmentId: seg.id, leadId: dupe.id } }); // would clash
    await org.db.segmentMember.create({ data: { segmentId: seg2.id, leadId: dupe.id } });

    const res = await mergeRecords(rep, {
      entity: "LEAD",
      keepId: keep.id,
      mergeId: dupe.id,
      take: { phone: "merge", notes: "merge", company: "keep" },
    });
    expect(res.moved).toMatchObject({ Task: 1, SegmentMember: 1 });
    expect(await org.db.lead.findUnique({ where: { id: dupe.id } })).toBeNull();
    expect(await org.db.lead.findUniqueOrThrow({ where: { id: keep.id } })).toMatchObject({
      company: `${TAG} Kafue Foods Ltd`,
      phone: "+260971234567",
      notes: "From the expo",
    });
    expect(await org.db.task.count({ where: { leadId: keep.id } })).toBe(1);
    expect(await org.db.segmentMember.count({ where: { leadId: keep.id } })).toBe(2);
    const log = await org.db.mergeLog.findFirstOrThrow({ where: { keptId: keep.id } });
    expect(log).toMatchObject({ entity: "Lead", mergedId: dupe.id, byId: rep.id });
    expect(JSON.stringify(log.snapshot)).toContain("From the expo");
    expect(
      await platformDb.auditLog.count({
        where: { organisationId: org.id, entity: "Lead", entityId: keep.id, action: "UPDATE" },
      }),
    ).toBe(1);
  });

  it("needs the right to edit both, and two different records", async () => {
    const mine = await org.db.lead.create({
      data: { company: `${TAG} Mine`, contactName: "A", ownerId: rep.id },
    });
    const theirs = await org.db.lead.create({
      data: { company: `${TAG} Theirs`, contactName: "B", ownerId: other.id },
    });
    const err = await caught(
      mergeRecords(rep, { entity: "LEAD", keepId: mine.id, mergeId: theirs.id }),
    );
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(err.code);
    expect(
      (await caught(mergeRecords(rep, { entity: "LEAD", keepId: mine.id, mergeId: mine.id }))).code,
    ).toBe("VALIDATION");
    expect(await org.db.lead.count({ where: { id: { in: [mine.id, theirs.id] } } })).toBe(2);
  });
});

describe("accounts", () => {
  async function account(name: string) {
    return org.db.account.create({
      data: { name: `${TAG} ${name}`, sector: "RETAIL", ownerId: rep.id },
    });
  }

  it("moves contacts, deals, events, tasks, the plan (when the kept one has none) and converted leads", async () => {
    const keep = await account("Chisamba Mills");
    const dupe = await account("Chisamba Mills Limited");
    const contact = await org.db.contact.create({
      data: { accountId: dupe.id, firstName: "Ruth", lastName: "Banda" },
    });
    const deal = await org.db.opportunity.create({
      data: {
        accountId: dupe.id,
        name: `${TAG} Racks`,
        amount: 1,
        closeDate: new Date("2031-05-01"),
        ownerId: rep.id,
      },
    });
    await org.db.engagementEvent.create({
      data: {
        accountId: dupe.id,
        contactId: contact.id,
        type: "NOTE",
        title: "Met",
        occurredAt: new Date(),
      },
    });
    await org.db.accountPlan.create({
      data: { accountId: dupe.id, objectives: "Grow", strategy: "Land", playbook: [] },
    });
    const lead = await org.db.lead.create({
      data: {
        company: `${TAG} L`,
        contactName: "X",
        convertedAccountId: dupe.id,
        status: "CONVERTED",
      },
    });

    const res = await mergeRecords(manager, {
      entity: "ACCOUNT",
      keepId: keep.id,
      mergeId: dupe.id,
    });
    expect(res.moved).toMatchObject({
      Contact: 1,
      Opportunity: 1,
      EngagementEvent: 1,
      AccountPlan: 1,
    });
    expect(await org.db.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      accountId: keep.id,
    });
    expect(await org.db.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).toMatchObject({
      accountId: keep.id,
    });
    expect(await org.db.accountPlan.count({ where: { accountId: keep.id } })).toBe(1);
    expect(await org.db.lead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({
      convertedAccountId: keep.id,
    });
    expect(await org.db.account.findUnique({ where: { id: dupe.id } })).toBeNull();
  });

  it("rolls back everything when the merge fails part-way", async () => {
    const keep = await account("Rollback A");
    const dupe = await account("Rollback B");
    const contact = await org.db.contact.create({
      data: { accountId: dupe.id, firstName: "R", lastName: "B" },
    });
    await expect(
      mergeRecords(
        admin,
        { entity: "ACCOUNT", keepId: keep.id, mergeId: dupe.id },
        { failAfterMove: true },
      ),
    ).rejects.toThrow(/on purpose/);
    expect(await org.db.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      accountId: dupe.id,
    });
    expect(await org.db.account.count({ where: { id: { in: [keep.id, dupe.id] } } })).toBe(2);
    expect(await org.db.mergeLog.count({ where: { keptId: keep.id } })).toBe(0);
  });

  it("two accounts with signed contracts need an admin", async () => {
    const keep = await account("Signed A");
    const dupe = await account("Signed B");
    const template = await org.db.contractTemplate.create({
      data: { name: `${TAG} T`, body: "x" },
    });
    for (const a of [keep, dupe]) {
      await org.db.contract.create({
        data: {
          accountId: a.id,
          templateId: template.id,
          title: "MSA",
          status: "SIGNED",
          annualValue: 1,
          startDate: new Date("2031-01-01"),
          endDate: new Date("2032-01-01"),
          mergeData: {},
        },
      });
    }
    expect(
      (
        await caught(
          mergeRecords(manager, { entity: "ACCOUNT", keepId: keep.id, mergeId: dupe.id }),
        )
      ).message,
    ).toMatch(/admin/);
    const res = await mergeRecords(admin, { entity: "ACCOUNT", keepId: keep.id, mergeId: dupe.id });
    expect(res.moved).toMatchObject({ Contract: 1 });
  });
});

describe("contacts", () => {
  it("a committee seat both hold stays once; the merged one's other seats move", async () => {
    const acc = await org.db.account.create({
      data: { name: `${TAG} Committee Co`, sector: "RETAIL", ownerId: rep.id },
    });
    const deal = await org.db.opportunity.create({
      data: {
        accountId: acc.id,
        name: `${TAG} D`,
        amount: 1,
        closeDate: new Date("2031-05-01"),
        ownerId: rep.id,
      },
    });
    const deal2 = await org.db.opportunity.create({
      data: {
        accountId: acc.id,
        name: `${TAG} D2`,
        amount: 1,
        closeDate: new Date("2031-05-01"),
        ownerId: rep.id,
      },
    });
    const keep = await org.db.contact.create({
      data: {
        accountId: acc.id,
        firstName: "Ruth",
        lastName: "Banda",
        email: "ruth@committee.example",
      },
    });
    const dupe = await org.db.contact.create({
      data: {
        accountId: acc.id,
        firstName: "Ruth",
        lastName: "B",
        email: "RUTH@committee.example",
        title: "CFO",
      },
    });
    await org.db.committeeMember.create({
      data: { opportunityId: deal.id, contactId: keep.id, role: "CHAMPION" },
    });
    await org.db.committeeMember.create({
      data: { opportunityId: deal.id, contactId: dupe.id, role: "ECONOMIC_BUYER" },
    });
    await org.db.committeeMember.create({
      data: { opportunityId: deal2.id, contactId: dupe.id, role: "CHAMPION" },
    });

    const matches = await findDuplicateMatches(rep, "CONTACT", { email: "ruth@committee.example" });
    expect(matches.map((m) => m.id).sort()).toEqual([keep.id, dupe.id].sort());
    expect(matches[0]!.href).toBe(`/accounts?open=${acc.id}`);

    await mergeRecords(rep, {
      entity: "CONTACT",
      keepId: keep.id,
      mergeId: dupe.id,
      take: { title: "merge" },
    });
    expect(await org.db.committeeMember.count({ where: { contactId: keep.id } })).toBe(2);
    expect(await org.db.contact.findUniqueOrThrow({ where: { id: keep.id } })).toMatchObject({
      title: "CFO",
    });
  });
});

describe("the warning before creating", () => {
  it("names leads the user can see, and Add details fills only blanks", async () => {
    const mine = await org.db.lead.create({
      data: {
        company: `${TAG} Lusaka Grain`,
        contactName: "Ann",
        email: "ann@lusakagrain.example",
        ownerId: rep.id,
      },
    });
    const matches = await findDuplicateMatches(rep, "LEAD", { company: `${TAG} Lusaka Grain Ltd` });
    expect(matches.map((m) => m.id)).toContain(mine.id);
    expect(matches.find((m) => m.id === mine.id)).toMatchObject({
      rules: ["NAME"],
      href: `/leads?open=${mine.id}`,
    });

    const res = await fillBlanks(rep, "LEAD", mine.id, {
      email: "other@x.example",
      phone: "0961234567",
      notes: "Met at expo",
    });
    expect(res.filled.sort()).toEqual(["notes", "phone"]);
    expect(await org.db.lead.findUniqueOrThrow({ where: { id: mine.id } })).toMatchObject({
      email: "ann@lusakagrain.example",
      phone: "+260961234567",
      notes: "Met at expo",
    });
  });
});
