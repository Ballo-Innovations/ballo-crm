import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createAccount } from "@/modules/accounts/mutations";
import { eraseAccount, exportAccount } from "@/modules/cims/mutations";
import { createPledge, recordPayment } from "@/modules/payments/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { completeDataRequest, logDataRequest, refuseDataRequest } from "./mutations";
import { listDataRequests } from "./queries";

// E21-22: data protection requests are logged with a due date, closed done or refused by an
// admin, and an erase request about a record erases it. Isolation between organisations.
const TAG = `dr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const NOW = new Date("2026-03-10T09:00:00.000Z");
const noFiles = { store: { remove: async () => undefined } };
const erase = (actor: SessionUser, accountId: string) => eraseAccount(actor, accountId, noFiles);

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let otherAdmin: SessionUser;
let household = "";

const request = (over: Record<string, unknown> = {}) => ({
  kind: "EXPORT",
  subject: "Ruth Banda",
  receivedOn: "2026-03-01",
  ...over,
});

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  otherAdmin = await other.user("admin", "ADMIN");
  household = (
    await createAccount(admin, {
      name: `${TAG} Banda household`,
      sector: "RETAIL",
      tier: "TIER2",
      lifecycle: "ACTIVE",
    })
  ).id;
  await org.db.contact.create({
    data: {
      accountId: household,
      firstName: "Ruth",
      lastName: "Banda",
      email: `${TAG}@banda.example`,
      phone: "260971234567",
    },
  });
}, 120_000);

beforeEach(async () => {
  await org.db.dataRequest.deleteMany({});
});

afterAll(async () => {
  await org?.remove();
  await other?.remove();
  await db.$disconnect();
});

describe("logging a request", () => {
  it("is due 30 days after it arrived, and the audit row does not say who asked", async () => {
    const logged = await logDataRequest(admin, request({ accountId: household }), NOW);
    expect(logged).toMatchObject({ kind: "EXPORT", status: "OPEN", accountId: household });
    expect(logged.dueAt).toEqual(new Date("2026-03-31T00:00:00.000Z"));
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "DataRequest", entityId: logged.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(admin.id);
    expect(JSON.stringify(audit?.after)).not.toContain("Ruth");

    const [row] = await listDataRequests(admin, NOW);
    expect(row).toMatchObject({ subject: "Ruth Banda", state: "open", due: "Due in 21 days" });
    expect(row.account?.id).toBe(household);
  });

  it("says what is wrong: nobody named, a future date, a record that is not there", async () => {
    const blank = await caught(logDataRequest(admin, request({ subject: " " }), NOW));
    expect(blank.fields).toHaveProperty("subject");
    const future = await caught(logDataRequest(admin, request({ receivedOn: "2026-03-12" }), NOW));
    expect(future.fields).toHaveProperty("receivedOn");
    const missing = await caught(logDataRequest(admin, request({ accountId: "nope" }), NOW));
    expect(missing.fields).toHaveProperty("accountId");
    expect(await org.db.dataRequest.count({})).toBe(0);
  });

  it("is for admins only, to log, to read and to close", async () => {
    expect((await caught(logDataRequest(rep, request(), NOW))).code).toBe("FORBIDDEN");
    expect((await caught(listDataRequests(rep, NOW))).code).toBe("FORBIDDEN");
    const logged = await logDataRequest(admin, request(), NOW);
    expect(
      (await caught(completeDataRequest(rep, { id: logged.id }, { erase, now: NOW }))).code,
    ).toBe("FORBIDDEN");
    expect((await caught(refuseDataRequest(rep, { id: logged.id, outcome: "No" }, NOW))).code).toBe(
      "FORBIDDEN",
    );
  });
});

describe("closing a request", () => {
  it("closes a copy request as done once, with what was done", async () => {
    const logged = await logDataRequest(admin, request(), NOW);
    const done = await completeDataRequest(
      admin,
      { id: logged.id, outcome: "Export emailed" },
      { erase, now: NOW },
    );
    expect(done).toMatchObject({
      status: "DONE",
      outcome: "Export emailed",
      subject: "Ruth Banda",
    });
    expect(done.completedAt).toEqual(NOW);
    expect(
      (await caught(completeDataRequest(admin, { id: logged.id }, { erase, now: NOW }))).code,
    ).toBe("CONFLICT");
  });

  it("refuses with a reason, and erases nothing", async () => {
    const logged = await logDataRequest(
      admin,
      request({ kind: "ERASE", accountId: household }),
      NOW,
    );
    const noReason = await caught(refuseDataRequest(admin, { id: logged.id, outcome: " " }, NOW));
    expect(noReason.code).toBe("VALIDATION");
    const refused = await refuseDataRequest(
      admin,
      { id: logged.id, outcome: "Could not confirm who asked" },
      NOW,
    );
    expect(refused.status).toBe("REFUSED");
    const person = await org.db.contact.findFirstOrThrow({ where: { accountId: household } });
    expect(person.firstName).toBe("Ruth");
  });

  it("erases the record of an erase request, forgets who asked, and keeps the payments", async () => {
    const pledge = await createPledge(admin, {
      accountId: household,
      purpose: "Building fund",
      amount: "500",
      frequency: "MONTHLY",
      startDate: "2026-03-10",
      phone: "0971234567",
    });
    await recordPayment(
      admin,
      { pledgeId: pledge.id, method: "CASH", paidOn: "2026-03-09" },
      { now: NOW },
    );
    const bundle = await exportAccount(admin, household);
    expect(bundle.pledges).toHaveLength(1);
    expect(bundle.payments).toHaveLength(1);
    expect(bundle.invoices).toEqual([]);

    const logged = await logDataRequest(
      admin,
      request({ kind: "ERASE", accountId: household }),
      NOW,
    );
    const done = await completeDataRequest(admin, { id: logged.id }, { erase, now: NOW });
    expect(done).toMatchObject({ status: "DONE", subject: "Erased person" });

    const person = await org.db.contact.findFirstOrThrow({ where: { accountId: household } });
    expect(person).toMatchObject({ email: null, phone: null });
    expect(person.firstName).not.toBe("Ruth");
    expect((await org.db.pledge.findUniqueOrThrow({ where: { id: pledge.id } })).phone).toBeNull();
    expect(await org.db.customerPayment.count({ where: { accountId: household } })).toBe(1);
    expect(JSON.stringify(await listDataRequests(admin, NOW))).not.toContain("Ruth");
  });
});

describe("isolation", () => {
  it("keeps one organisation's requests out of another's", async () => {
    const logged = await logDataRequest(admin, request(), NOW);
    expect(await listDataRequests(otherAdmin, NOW)).toEqual([]);
    expect(
      (await caught(completeDataRequest(otherAdmin, { id: logged.id }, { erase, now: NOW }))).code,
    ).toBe("NOT_FOUND");
    expect(
      (await caught(refuseDataRequest(otherAdmin, { id: logged.id, outcome: "No" }, NOW))).code,
    ).toBe("NOT_FOUND");
    // Another organisation's record cannot be named on a request.
    const cross = await caught(logDataRequest(otherAdmin, request({ accountId: household }), NOW));
    expect(cross.fields).toHaveProperty("accountId");
  });
});
