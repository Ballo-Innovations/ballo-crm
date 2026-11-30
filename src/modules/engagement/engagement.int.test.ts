import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { listTimeline } from "@/modules/accounts/queries";

import { logEngagementEvent, recomputeAccountEngagementScore } from "./mutations";
import { listAccountChoices, listEngagementEvents } from "./queries";
import { parseEngagementListParams } from "./service";

// E3-01 against a real database: builds its own users, account, contact and deal under a
// unique tag (CI's database is empty), and removes them afterwards.
const TAG = `eg${Date.now().toString(36)}`;
const NOW = new Date("2026-11-30T10:00:00.000Z");
const userIds: string[] = [];
let rep: SessionUser;
let otherRep: SessionUser;
let marketing: SessionUser;
let legal: SessionUser;
let accountId = "";
let otherAccountId = "";
let contactId = "";
let opportunityId = "";

const input = (over: Record<string, string> = {}) => ({
  type: "DC_TOUR",
  accountId,
  contactId: "",
  opportunityId: "",
  title: `${TAG} Data-centre tour`,
  productCode: "",
  date: "2026-11-30",
  body: "",
  ...over,
});

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

const score = async (id: string) =>
  (await db.account.findUniqueOrThrow({ where: { id }, select: { engagementScore: true } }))
    .engagementScore;

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"], teamId: string | null) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${s}@test.local`, name: `User ${s}`, password: "x", role, teamId },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", "REP", `${TAG}-a`);
  otherRep = await mk("other", "REP", `${TAG}-b`);
  marketing = await mk("mkt", "MARKETING", null);
  legal = await mk("legal", "LEGAL", null);

  const account = await db.account.create({
    data: { name: `${TAG} Copperbelt Mining`, sector: "MINING", ownerId: rep.id },
  });
  accountId = account.id;
  const other = await db.account.create({
    data: { name: `${TAG} Other Bank`, sector: "BANKING", ownerId: otherRep.id },
  });
  otherAccountId = other.id;
  const contact = await db.contact.create({
    data: { accountId, firstName: "Mwila", lastName: "Banda", email: `${TAG}@mining.example` },
  });
  contactId = contact.id;
  const opp = await db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} Colocation`,
      ownerId: rep.id,
      amount: 100_000_00,
      closeDate: new Date("2027-01-31T00:00:00Z"),
    },
  });
  opportunityId = opp.id;
});

afterAll(async () => {
  const ids = [accountId, otherAccountId].filter(Boolean);
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.engagementEvent.deleteMany({ where: { accountId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("logEngagementEvent", () => {
  it("logs a DC tour and recomputes the account engagement score (TC-30: +25)", async () => {
    expect(await score(accountId)).toBe(0);
    const { event, engagementScore } = await logEngagementEvent(rep, input(), NOW);
    expect(event).toMatchObject({ type: "DC_TOUR", accountId, createdById: rep.id });
    expect(event.occurredAt).toEqual(NOW);
    expect(engagementScore).toBe(25);
    expect(await score(accountId)).toBe(25);
  });

  it("links an optional contact, deal and product, and adds the demo weight", async () => {
    const { event, engagementScore } = await logEngagementEvent(
      marketing,
      input({
        type: "DEMO",
        title: `${TAG} DRaaS demo`,
        contactId,
        opportunityId,
        productCode: "DRAAS",
        date: "2026-11-20",
      }),
      NOW,
    );
    expect(event).toMatchObject({ contactId, opportunityId, productCode: "DRAAS" });
    expect(event.occurredAt).toEqual(new Date("2026-11-20T10:00:00.000Z"));
    expect(engagementScore).toBe(45);
  });

  it("writes an audit row for the new event", async () => {
    const rows = await db.auditLog.findMany({
      where: { actorId: rep.id, entity: "EngagementEvent", action: "CREATE" },
    });
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it("shows the logged events on the account timeline (E2-05)", async () => {
    const t = await listTimeline(rep, accountId, { types: [], limit: 20 });
    expect(t!.events.map((e) => e.title)).toEqual([`${TAG} Data-centre tour`, `${TAG} DRaaS demo`]);
  });

  it("caps the score at 100 and drops events older than 90 days on recompute", async () => {
    for (const title of ["a", "b", "c", "d"]) {
      await logEngagementEvent(rep, input({ title: `${TAG} tour ${title}` }), NOW);
    }
    expect(await score(accountId)).toBe(100);
    // 100 days later nothing is left in the window.
    const later = new Date(NOW.getTime() + 100 * 86_400_000);
    expect(await recomputeAccountEngagementScore(accountId, { now: later })).toBe(0);
    expect(await score(accountId)).toBe(0);
    expect(await recomputeAccountEngagementScore(accountId, { now: NOW })).toBe(100);
  });

  it("rejects a bad form without writing anything", async () => {
    const before = await db.engagementEvent.count({ where: { accountId } });
    const e = await caught(logEngagementEvent(rep, input({ type: "SMS", title: "" }), NOW));
    expect(e.code).toBe("VALIDATION");
    expect(e.fields).toMatchObject({ type: expect.any(String), title: expect.any(String) });
    const future = await caught(logEngagementEvent(rep, input({ date: "2026-12-05" }), NOW));
    expect(future.fields).toHaveProperty("date");
    expect(await db.engagementEvent.count({ where: { accountId } })).toBe(before);
  });

  it("rejects a contact or deal from another account", async () => {
    const other = await db.contact.create({
      data: { accountId: otherAccountId, firstName: "X", lastName: "Y" },
    });
    const e = await caught(logEngagementEvent(rep, input({ contactId: other.id }), NOW));
    expect(e.fields).toHaveProperty("contactId");
    const o = await caught(logEngagementEvent(rep, input({ opportunityId: "nope" }), NOW));
    expect(o.fields).toHaveProperty("opportunityId");
  });

  it("does not let a rep log on another team's account", async () => {
    const e = await caught(logEngagementEvent(otherRep, input({ title: `${TAG} sneaky` }), NOW));
    expect(e.code).toBe("VALIDATION");
    expect(e.fields).toHaveProperty("accountId");
  });

  it("does not let legal log engagement (permission matrix)", async () => {
    const e = await caught(logEngagementEvent(legal, input(), NOW));
    expect(e.code).toBe("FORBIDDEN");
  });
});

describe("listEngagementEvents", () => {
  it("lists the user's visible events newest first, with account, contact and points", async () => {
    const r = await listEngagementEvents(rep, parseEngagementListParams({ q: TAG }));
    expect(r.total).toBe(6);
    expect(r.rows[0]).toMatchObject({ accountName: `${TAG} Copperbelt Mining`, points: 25 });
    const demo = r.rows.find((row) => row.type === "DEMO")!;
    expect(demo).toMatchObject({
      contact: "Mwila Banda",
      opportunity: `${TAG} Colocation`,
      createdBy: "User mkt",
    });
  });

  it("filters by type", async () => {
    const r = await listEngagementEvents(rep, parseEngagementListParams({ q: TAG, types: "DEMO" }));
    expect(r.rows.map((row) => row.type)).toEqual(["DEMO"]);
  });

  it("hides other teams' accounts from a rep", async () => {
    const r = await listEngagementEvents(otherRep, parseEngagementListParams({ q: TAG }));
    expect(r.total).toBe(0);
  });

  it("offers only visible accounts, with their contacts and open deals", async () => {
    const choices = await listAccountChoices(rep);
    const mine = choices.find((c) => c.id === accountId)!;
    expect(mine.contacts).toEqual([{ id: contactId, name: "Mwila Banda" }]);
    expect(mine.opportunities).toEqual([{ id: opportunityId, name: `${TAG} Colocation` }]);
    expect(choices.some((c) => c.id === otherAccountId)).toBe(false);
  });
});
