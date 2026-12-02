import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { listTimeline } from "@/modules/accounts/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { logActivity } from "./mutations";

// E1-06 against a real database.
const TAG = `ac${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let rep: SessionUser;
let teammate: SessionUser;
let accountId: string;
let otherAccountId: string;
let oppId: string;
let contactId: string;
let strangerId: string;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  teammate = await org.user("mate", "REP", `${TAG}-a`);
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  otherAccountId = (
    await org.db.account.create({
      data: { name: `${TAG} Other`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  oppId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Racks`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        closeDate: new Date("2027-01-31"),
        lastActivityAt: new Date("2026-01-01T00:00:00Z"),
      },
    })
  ).id;
  contactId = (
    await org.db.contact.create({ data: { accountId, firstName: "Ruth", lastName: "Phiri" } })
  ).id;
  strangerId = (
    await org.db.contact.create({
      data: { accountId: otherAccountId, firstName: "Sam", lastName: "Banda" },
    })
  ).id;
});

afterAll(() => org.remove());

describe("logActivity", () => {
  it("records the event on the deal and its account, by the user, and audits it", async () => {
    const e = await logActivity(rep, oppId, {
      type: "CALL",
      title: `${TAG} Agreed pricing`,
      contactId,
    });
    expect(e).toMatchObject({
      accountId,
      opportunityId: oppId,
      type: "CALL",
      contactId,
      createdById: rep.id,
    });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "EngagementEvent", entityId: e.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
  });

  it("appears in the account timeline too", async () => {
    const tl = await listTimeline(rep, accountId, { types: [], limit: 20 });
    expect(tl?.events.map((x) => x.title)).toContain(`${TAG} Agreed pricing`);
  });

  it("moves the deal's last activity forward, never back", async () => {
    const before = await org.db.opportunity.findUniqueOrThrow({ where: { id: oppId } });
    expect(before.lastActivityAt.getTime()).toBeGreaterThan(Date.parse("2026-11-01"));
    await logActivity(rep, oppId, {
      type: "NOTE",
      title: `${TAG} Old note`,
      occurredAt: "2026-02-01",
    });
    const after = await org.db.opportunity.findUniqueOrThrow({ where: { id: oppId } });
    expect(after.lastActivityAt).toEqual(before.lastActivityAt);
  });

  it("only takes a contact at the deal's account", async () => {
    const err = (await logActivity(rep, oppId, {
      type: "NOTE",
      title: "x",
      contactId: strangerId,
    }).catch((e: unknown) => e)) as AppError;
    expect(err.fields?.contactId).toBe("Pick someone at this account.");
  });

  it("lets only the deal's owner or a manager log on it", async () => {
    const err = (await logActivity(teammate, oppId, { type: "NOTE", title: "x" }).catch(
      (e: unknown) => e,
    )) as AppError;
    expect(err.code).toBe("FORBIDDEN");
  });
});
