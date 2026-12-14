import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createAccount } from "@/modules/accounts/mutations";
import { createInvoice, sendInvoice } from "@/modules/invoices/mutations";
import { createPledge, recordPayment } from "@/modules/payments/mutations";
import { hashToken } from "@/modules/quotes/token";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createPortalLink,
  openPortal,
  portalInvoiceId,
  revokePortalLink,
  updatePortalDetails,
} from "./mutations";
import { listPortalLinks } from "./queries";

// E21-17: the customer portal. A link shows one account's invoices, payments and pledges to
// whoever holds its token, until it expires or is withdrawn; the person it is for can correct
// their own details. Nothing of another account or organisation is reachable through it.
const TAG = `pt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const NOW = new Date("2026-03-10T09:00:00.000Z");
const DAY = 86_400_000;
const TOKEN = `${TAG}-token-aaaaaaaaaaaaaaaaaaaa`;
const deps = (token = TOKEN) => ({ now: NOW, token, appUrl: "https://crm.test" });

let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let farRep: SessionUser;
let viewer: SessionUser;
let otherAdmin: SessionUser;
let customer = "";
let neighbour = "";
let ruth = "";
let sentInvoice = "";
let draftInvoice = "";
let neighbourInvoice = "";

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  farRep = await org.user("far", "REP", `${TAG}-b`);
  viewer = await org.user("viewer", "READONLY");
  otherAdmin = await other.user("admin", "ADMIN");
  const account = { sector: "RETAIL", tier: "TIER2", lifecycle: "ACTIVE" };
  customer = (await createAccount(rep, { ...account, name: `${TAG} Kafue Traders` })).id;
  neighbour = (await createAccount(rep, { ...account, name: `${TAG} Chongwe Farms` })).id;
  ruth = (
    await org.db.contact.create({
      data: {
        accountId: customer,
        firstName: "Ruth",
        lastName: "Banda",
        email: `${TAG}@kafue.example`,
        phone: "260971234567",
      },
    })
  ).id;
  const invoice = (accountId: string) =>
    createInvoice(
      rep,
      {
        accountId,
        dueDate: "2026-04-09",
        taxRate: "0",
        lines: [{ description: "Fibre, March", quantity: 1, unitPrice: "500" }],
      },
      NOW,
    );
  sentInvoice = (await invoice(customer)).id;
  await sendInvoice(rep, sentInvoice, NOW);
  await recordPayment(
    rep,
    { invoiceId: sentInvoice, amount: "200", method: "CASH", paidOn: "2026-03-10" },
    { now: NOW },
  );
  draftInvoice = (await invoice(customer)).id;
  neighbourInvoice = (await invoice(neighbour)).id;
  await sendInvoice(rep, neighbourInvoice, NOW);
  await createPledge(rep, {
    accountId: customer,
    purpose: "Monthly support",
    amount: "150",
    frequency: "MONTHLY",
    startDate: "2026-03-20",
    phone: null,
  });
}, 120_000);

beforeEach(async () => {
  await org.db.portalLink.deleteMany({});
});

afterAll(async () => {
  await org?.remove();
  await other?.remove();
  await db.$disconnect();
});

describe("making and withdrawing a link", () => {
  it("returns the address once and stores only the token's hash", async () => {
    const made = await createPortalLink(
      rep,
      { accountId: customer, contactId: ruth, days: 30 },
      deps(),
    );
    expect(made.url).toBe(`https://crm.test/portal/${TOKEN}`);
    expect(made.expiresAt).toEqual(new Date(NOW.getTime() + 30 * DAY));
    const row = await org.db.portalLink.findUniqueOrThrow({ where: { id: made.id } });
    expect(row.tokenHash).toBe(hashToken(TOKEN));
    expect(JSON.stringify(row)).not.toContain(TOKEN);
    expect(row.emailAtIssue).toBe(`${TAG}@kafue.example`);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "PortalLink", entityId: made.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
    expect(JSON.stringify(audit)).not.toContain(TOKEN);

    const view = await listPortalLinks(rep, customer, NOW);
    expect(view?.links).toHaveLength(1);
    expect(view?.links[0]).toMatchObject({ state: "active", lastSeenAt: null });
    expect(view?.links[0].contact?.name).toBe("Ruth Banda");
    expect(view?.contacts.map((c) => c.name)).toEqual(["Ruth Banda"]);
    expect(view?.canManage).toBe(true);
  });

  it("is for whoever may edit the account, with a person from that account", async () => {
    const input = { accountId: customer, contactId: ruth, days: 30 };
    expect((await caught(createPortalLink(viewer, input, deps()))).code).toBe("FORBIDDEN");
    expect((await caught(createPortalLink(farRep, input, deps()))).code).toBe("NOT_FOUND");
    expect((await caught(createPortalLink(otherAdmin, input, deps()))).code).toBe("NOT_FOUND");
    const wrongPerson = await caught(
      createPortalLink(rep, { accountId: neighbour, contactId: ruth, days: 30 }, deps()),
    );
    expect(wrongPerson.fields).toHaveProperty("contactId");
    const badDays = await caught(createPortalLink(rep, { ...input, days: 365 }, deps()));
    expect(badDays.fields).toHaveProperty("days");
    expect(await listPortalLinks(farRep, customer, NOW)).toBeNull();
    expect((await listPortalLinks(viewer, customer, NOW))?.canManage).toBe(false);
  });

  it("stops working when withdrawn or expired, and reads the same as a link that never was", async () => {
    const made = await createPortalLink(
      rep,
      { accountId: customer, contactId: ruth, days: 7 },
      deps(),
    );
    expect((await openPortal(TOKEN, { now: NOW })).state).toBe("open");
    expect((await openPortal(TOKEN, { now: new Date(NOW.getTime() + 7 * DAY) })).state).toBe(
      "unavailable",
    );
    expect((await openPortal("no-such-token-aaaaaaaaaaaaaaaa", { now: NOW })).state).toBe(
      "unavailable",
    );
    expect((await openPortal("short", { now: NOW })).state).toBe("unavailable");

    expect((await caught(revokePortalLink(farRep, made.id, NOW))).code).toBe("NOT_FOUND");
    expect((await caught(revokePortalLink(otherAdmin, made.id, NOW))).code).toBe("NOT_FOUND");
    await revokePortalLink(rep, made.id, NOW);
    await revokePortalLink(rep, made.id, NOW);
    expect((await openPortal(TOKEN, { now: NOW })).state).toBe("unavailable");
    expect((await listPortalLinks(rep, customer, NOW))?.links[0].state).toBe("revoked");
    expect(await portalInvoiceId(TOKEN, sentInvoice, NOW)).toBeNull();
    expect(
      (await caught(updatePortalDetails(TOKEN, { firstName: "Ruth" }, { now: NOW }))).code,
    ).toBe("NOT_FOUND");
  });
});

describe("what the customer sees", () => {
  it("shows the account's sent invoices, paid payments and active pledges, and nothing else", async () => {
    await createPortalLink(rep, { accountId: customer, contactId: ruth, days: 30 }, deps());
    const view = await openPortal(TOKEN, { now: NOW });
    if (view.state !== "open") throw new Error("expected the portal to open");
    expect(view).toMatchObject({
      accountName: `${TAG} Kafue Traders`,
      greeting: "Ruth",
      currency: "ZMW",
    });
    expect(view.contact).toMatchObject({ firstName: "Ruth", email: `${TAG}@kafue.example` });
    // The draft is not shown, and neither is the other account's invoice.
    expect(view.invoices.map((i) => i.id)).toEqual([sentInvoice]);
    expect(view.invoices[0]).toMatchObject({
      state: "PART_PAID",
      total: 50_000,
      amountPaid: 20_000,
    });
    expect(view.payments.map((p) => p.amount)).toEqual([20_000]);
    expect(view.payments[0].receiptNumber).toMatch(/^RCT-2026-\d{4}$/);
    expect(view.pledges.map((p) => p.purpose)).toEqual(["Monthly support"]);
    expect(view.contracts).toEqual([]);
    expect(JSON.stringify(view)).not.toContain("Chongwe");
    // Opening it is recorded for staff.
    expect((await listPortalLinks(rep, customer, NOW))?.links[0].lastSeenAt).toEqual(NOW);
  });

  it("serves only that account's sent or paid invoices as a PDF", async () => {
    await createPortalLink(rep, { accountId: customer, contactId: ruth, days: 30 }, deps());
    expect(await portalInvoiceId(TOKEN, sentInvoice, NOW)).toEqual({
      organisationId: org.id,
      invoiceId: sentInvoice,
    });
    expect(await portalInvoiceId(TOKEN, draftInvoice, NOW)).toBeNull();
    expect(await portalInvoiceId(TOKEN, neighbourInvoice, NOW)).toBeNull();
    expect(await portalInvoiceId(TOKEN, "nope", NOW)).toBeNull();
  });

  it("greets the account when the link is not for one person, and offers no details to change", async () => {
    await createPortalLink(rep, { accountId: customer, contactId: null, days: 30 }, deps());
    const view = await openPortal(TOKEN, { now: NOW });
    if (view.state !== "open") throw new Error("expected the portal to open");
    expect(view.contact).toBeNull();
    expect(view.greeting).toBe(`${TAG} Kafue Traders`);
    expect(
      (await caught(updatePortalDetails(TOKEN, { firstName: "Ruth" }, { now: NOW }))).code,
    ).toBe("CONFLICT");
  });
});

describe("the person corrects their own details", () => {
  it("saves a new name, email and phone, audited without the values", async () => {
    const made = await createPortalLink(
      rep,
      { accountId: customer, contactId: ruth, days: 30 },
      deps(),
    );
    const res = await updatePortalDetails(
      TOKEN,
      {
        firstName: "Ruth",
        lastName: "Phiri",
        email: "Ruth.Phiri@Example.Test",
        phone: "0966 111 222",
      },
      { now: NOW },
    );
    expect(res.changed.sort()).toEqual(["email", "lastName", "phone"]);
    const person = await org.db.contact.findUniqueOrThrow({ where: { id: ruth } });
    expect(person).toMatchObject({
      firstName: "Ruth",
      lastName: "Phiri",
      email: "ruth.phiri@example.test",
      phone: "260966111222",
    });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Contact", entityId: ruth, action: "UPDATE" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.actorId).toBeNull();
    expect(audit?.after).toMatchObject({ via: "portal", linkId: made.id });
    expect(JSON.stringify(audit)).not.toContain("ruth.phiri@example.test");
    // The same details again change nothing and write no audit row.
    const before = await org.db.auditLog.count({ where: { entity: "Contact", entityId: ruth } });
    expect(
      (
        await updatePortalDetails(
          TOKEN,
          {
            firstName: "Ruth",
            lastName: "Phiri",
            email: "ruth.phiri@example.test",
            phone: "260966111222",
          },
          { now: NOW },
        )
      ).changed,
    ).toEqual([]);
    expect(await org.db.auditLog.count({ where: { entity: "Contact", entityId: ruth } })).toBe(
      before,
    );
    // The email the link was made for is unchanged, so signing links still match the original.
    expect(
      (await org.db.portalLink.findUniqueOrThrow({ where: { id: made.id } })).emailAtIssue,
    ).toBe(`${TAG}@kafue.example`);
  });

  it("says what is wrong with a blank name, a bad email or a bad phone", async () => {
    await createPortalLink(rep, { accountId: customer, contactId: ruth, days: 30 }, deps());
    const err = await caught(
      updatePortalDetails(
        TOKEN,
        { firstName: " ", email: "not-an-email", phone: "12" },
        { now: NOW },
      ),
    );
    expect(err.code).toBe("VALIDATION");
    expect(Object.keys(err.fields ?? {}).sort()).toEqual(["email", "firstName", "phone"]);
  });
});
