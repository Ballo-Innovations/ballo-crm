import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createAccount } from "@/modules/accounts/mutations";
import { deleteManualPayment, recordPayment } from "@/modules/payments/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createInvoice,
  deleteInvoice,
  runInvoiceReminders,
  sendInvoice,
  updateInvoice,
  voidInvoice,
} from "./mutations";
import {
  getInvoice,
  getInvoiceSources,
  getInvoicesView,
  listInvoicesForAccounting,
  listInvoicesForExport,
} from "./queries";

// E21-16: invoices by hand (the quote and contract sources are covered by the pure line
// builders), numbering, the draft to sent to paid path through payments, voiding, the overdue
// reminder and isolation.
const TAG = `inv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const NOW = new Date("2026-03-10T09:00:00.000Z");
const DAY = 86_400_000;

let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let farRep: SessionUser;
let viewer: SessionUser;
let otherAdmin: SessionUser;
let customer = "";
let otherCustomer = "";

const input = (over: Record<string, unknown> = {}) => ({
  accountId: customer,
  dueDate: "2026-04-09",
  taxRate: "16",
  notes: "Pay by mobile money or bank transfer.",
  lines: [
    { description: "Fibre 50Mbps, March", quantity: "2", unitPrice: "250" },
    { description: "Router", quantity: 1, unitPrice: "80.50" },
  ],
  ...over,
});
const row = (id: string) => org.db.invoice.findUniqueOrThrow({ where: { id } });
const list = { q: "", filter: "all" as const, page: 1 };

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  farRep = await org.user("far", "REP", `${TAG}-b`);
  viewer = await org.user("viewer", "READONLY");
  otherAdmin = await other.user("admin", "ADMIN");
  const account = { sector: "RETAIL", tier: "TIER2", lifecycle: "ACTIVE" };
  customer = (await createAccount(rep, { ...account, name: `${TAG} Kafue Traders` })).id;
  otherCustomer = (await createAccount(otherAdmin, { ...account, name: `${TAG} Bravo Ltd` })).id;
}, 120_000);

beforeEach(async () => {
  await org.db.customerPayment.deleteMany({});
  await org.db.invoice.deleteMany({});
  await org.db.notification.deleteMany({});
});

afterAll(async () => {
  await org?.remove();
  await other?.remove();
  await db.$disconnect();
});

describe("raising an invoice by hand", () => {
  it("is a numbered draft with its lines priced and tax on the subtotal", async () => {
    const invoice = await createInvoice(rep, input(), NOW);
    expect(invoice).toMatchObject({
      number: "INV-2026-0001",
      status: "DRAFT",
      accountId: customer,
      currency: "ZMW",
      taxRateBps: 1600,
      subtotal: 58_050,
      tax: 9_288,
      total: 67_338,
      amountPaid: 0,
    });
    const lines = await org.db.invoiceLine.findMany({
      where: { invoiceId: invoice.id },
      orderBy: { position: "asc" },
    });
    expect(lines.map((l) => [l.description, l.quantity, l.unitPrice, l.amount])).toEqual([
      ["Fibre 50Mbps, March", 2, 25_000, 50_000],
      ["Router", 1, 8_050, 8_050],
    ]);
    expect((await createInvoice(rep, input(), NOW)).number).toBe("INV-2026-0002");
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Invoice", entityId: invoice.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
  });

  it("says what is wrong: no lines, a past due date, a bad tax rate, two sources", async () => {
    const noLines = await caught(createInvoice(rep, input({ lines: [] }), NOW));
    expect(noLines.code).toBe("VALIDATION");
    expect(noLines.fields).toHaveProperty("lines");
    const past = await caught(createInvoice(rep, input({ dueDate: "2026-03-01" }), NOW));
    expect(past.fields).toHaveProperty("dueDate");
    const tax = await caught(createInvoice(rep, input({ taxRate: "160" }), NOW));
    expect(tax.fields).toHaveProperty("taxRate");
    const two = await caught(createInvoice(rep, input({ quoteId: "q_1" }), NOW));
    expect(two.code).toBe("VALIDATION");
    const free = await caught(
      createInvoice(
        rep,
        input({ lines: [{ description: "Gift", quantity: 1, unitPrice: "0" }] }),
        NOW,
      ),
    );
    expect(free.code).toBe("VALIDATION");
    expect(await org.db.invoice.count({})).toBe(0);
  });

  it("is for whoever may edit the account", async () => {
    expect((await caught(createInvoice(viewer, input(), NOW))).code).toBe("FORBIDDEN");
    expect((await caught(createInvoice(farRep, input(), NOW))).code).toBe("NOT_FOUND");
    expect((await caught(createInvoice(rep, input({ accountId: otherCustomer }), NOW))).code).toBe(
      "NOT_FOUND",
    );
  });

  it("refuses a quote that does not exist, and offers nothing to raise from when there is none", async () => {
    const missing = await caught(
      createInvoice(rep, { quoteId: "nope", dueDate: "2026-04-09", taxRate: "0" }, NOW),
    );
    expect(missing.code).toBe("NOT_FOUND");
    expect(await getInvoiceSources(rep)).toEqual({ quotes: [], contracts: [] });
  });
});

describe("draft, sent, paid", () => {
  it("changes while a draft, never once sent", async () => {
    const invoice = await createInvoice(rep, input(), NOW);
    const changed = await updateInvoice(rep, invoice.id, {
      dueDate: "2026-04-20",
      taxRate: "0",
      notes: null,
      lines: [{ description: "Fibre 50Mbps, March", quantity: 1, unitPrice: "300" }],
    });
    expect(changed).toMatchObject({ subtotal: 30_000, tax: 0, total: 30_000 });
    expect(await org.db.invoiceLine.count({ where: { invoiceId: invoice.id } })).toBe(1);

    const sent = await sendInvoice(rep, invoice.id, NOW);
    expect(sent.status).toBe("SENT");
    expect((await row(invoice.id)).sentAt).toEqual(NOW);
    expect((await caught(updateInvoice(rep, invoice.id, input()))).code).toBe("CONFLICT");
    expect((await caught(sendInvoice(rep, invoice.id, NOW))).code).toBe("CONFLICT");
    expect((await caught(deleteInvoice(rep, invoice.id))).code).toBe("CONFLICT");
  });

  it("takes payments only once sent, part paid until the total is reached", async () => {
    const invoice = await createInvoice(rep, input({ taxRate: "0" }), NOW);
    const pay = (amount?: string) =>
      recordPayment(
        rep,
        {
          invoiceId: invoice.id,
          method: "BANK",
          paidOn: "2026-03-10",
          ...(amount ? { amount } : {}),
        },
        { now: NOW },
      );
    expect((await caught(pay("100"))).code).toBe("CONFLICT");
    await sendInvoice(rep, invoice.id, NOW);

    const part = await pay("200");
    expect(await row(invoice.id)).toMatchObject({ status: "SENT", amountPaid: 20_000 });
    expect((await getInvoice(rep, invoice.id, NOW))?.state).toBe("PART_PAID");
    const over = await caught(pay("999"));
    expect(over.code).toBe("VALIDATION");
    expect(over.fields).toHaveProperty("amount");

    // No amount means the balance.
    const rest = await pay();
    expect(await row(invoice.id)).toMatchObject({ status: "PAID", amountPaid: 58_050 });
    expect((await row(invoice.id)).paidAt).not.toBeNull();
    expect((await caught(pay("1"))).code).toBe("CONFLICT");
    const detail = await getInvoice(rep, invoice.id, NOW);
    expect(detail?.payments.map((p) => p.amount).sort((a, b) => a - b)).toEqual([20_000, 38_050]);
    expect(detail?.payments.every((p) => p.receiptNumber)).toBe(true);

    // Removing a payment recorded by mistake makes it owed again.
    await deleteManualPayment(rep, rest.id);
    expect(await row(invoice.id)).toMatchObject({
      status: "SENT",
      amountPaid: 20_000,
      paidAt: null,
    });
    expect(part.status).toBe("PAID");
  });

  it("voids a sent invoice that has taken nothing, and deletes only a draft", async () => {
    const paidOne = await createInvoice(rep, input(), NOW);
    await sendInvoice(rep, paidOne.id, NOW);
    await recordPayment(
      rep,
      { invoiceId: paidOne.id, amount: "10", method: "CASH", paidOn: "2026-03-10" },
      { now: NOW },
    );
    expect((await caught(voidInvoice(rep, paidOne.id, NOW))).code).toBe("CONFLICT");

    const unpaid = await createInvoice(rep, input(), NOW);
    await sendInvoice(rep, unpaid.id, NOW);
    expect((await voidInvoice(rep, unpaid.id, NOW)).status).toBe("VOID");
    expect((await caught(voidInvoice(rep, unpaid.id, NOW))).code).toBe("CONFLICT");

    const draft = await createInvoice(rep, input(), NOW);
    await deleteInvoice(rep, draft.id);
    expect(await org.db.invoice.count({ where: { id: draft.id } })).toBe(0);
    expect(await org.db.invoiceLine.count({ where: { invoiceId: draft.id } })).toBe(0);
  });
});

describe("the list, the totals and the overdue reminder", () => {
  it("filters by status, searches by number or name, and totals what is owed", async () => {
    const issued = new Date(NOW.getTime() - 40 * DAY);
    const late = await createInvoice(rep, input({ dueDate: "2026-02-20", taxRate: "0" }), issued);
    await sendInvoice(rep, late.id, issued);
    const fresh = await createInvoice(rep, input({ taxRate: "0" }), NOW);
    await sendInvoice(rep, fresh.id, NOW);
    await createInvoice(rep, input(), NOW);

    const all = await getInvoicesView(rep, list, NOW);
    expect(all.total).toBe(3);
    expect(all.totals).toMatchObject({
      outstanding: { count: 2, amount: 116_100 },
      overdue: { count: 1, amount: 58_050 },
      drafts: 1,
    });
    const overdue = await getInvoicesView(rep, { ...list, filter: "overdue" }, NOW);
    expect(overdue.rows.map((r) => r.id)).toEqual([late.id]);
    expect(overdue.rows[0]).toMatchObject({ state: "OVERDUE", daysOverdue: 18 });
    expect((await getInvoicesView(rep, { ...list, filter: "draft" }, NOW)).total).toBe(1);
    expect(
      (await getInvoicesView(rep, { ...list, q: fresh.number }, NOW)).rows.map((r) => r.id),
    ).toEqual([fresh.id]);
    expect((await getInvoicesView(rep, { ...list, q: "Kafue" }, NOW)).total).toBe(3);
    expect((await listInvoicesForExport(rep, { q: "", filter: "unpaid" }, NOW)).length).toBe(2);
    // E21-21: the accounting files hold what was billed, with its lines; never a draft, and
    // nothing of an account the person may not open.
    const billed = await listInvoicesForAccounting(rep, { q: "", filter: "all" }, NOW);
    expect(billed.map((i) => i.number).sort()).toEqual([fresh.number, late.number].sort());
    for (const inv of billed) {
      expect(inv.customer).toContain("Kafue");
      expect(inv.lines.length).toBeGreaterThan(0);
      expect(inv.lines.reduce((s, l) => s + l.amount, 0) + inv.tax).toBeGreaterThan(0);
    }
    expect(await listInvoicesForAccounting(farRep, { q: "", filter: "all" }, NOW)).toEqual([]);

    // Another team's rep sees none; a read-only user sees all but cannot raise one.
    expect((await getInvoicesView(farRep, list, NOW)).grandTotal).toBe(0);
    expect(await getInvoice(farRep, late.id)).toBeNull();
    const seen = await getInvoicesView(viewer, list, NOW);
    expect(seen.total).toBe(3);
    expect(seen.canAdd).toBe(false);
  });

  it("names the sent invoice due soonest, from what the person may see", async () => {
    // Page review: a quiet month says what comes in next instead of showing zeros.
    const issued = new Date(NOW.getTime() - 40 * DAY);
    const late = await createInvoice(rep, input({ dueDate: "2026-02-20", taxRate: "0" }), issued);
    await sendInvoice(rep, late.id, issued);
    const later = await createInvoice(rep, input({ dueDate: "2026-05-01", taxRate: "0" }), NOW);
    await sendInvoice(rep, later.id, NOW);
    const sooner = await createInvoice(rep, input({ taxRate: "0" }), NOW);
    await sendInvoice(rep, sooner.id, NOW);
    // A draft is not owed yet, however soon it falls due.
    await createInvoice(rep, input({ dueDate: "2026-03-20" }), NOW);

    expect((await getInvoicesView(rep, list, NOW)).next).toEqual({
      id: sooner.id,
      number: sooner.number,
      account: `${TAG} Kafue Traders`,
      owing: 58_050,
      dueDate: new Date("2026-04-09T00:00:00.000Z"),
    });
    // Part paid, it still owes the rest.
    await recordPayment(
      rep,
      { invoiceId: sooner.id, amount: "80.50", method: "CASH", paidOn: "2026-03-10" },
      { now: NOW },
    );
    expect((await getInvoicesView(rep, list, NOW)).next).toMatchObject({
      id: sooner.id,
      owing: 50_000,
    });
    expect((await getInvoicesView(farRep, list, NOW)).next).toBeNull();
    expect((await getInvoicesView(otherAdmin, list, NOW)).next).toBeNull();
  });

  it("tells the account's owner about an overdue invoice, at most once a week", async () => {
    const issued = new Date(NOW.getTime() - 40 * DAY);
    const late = await createInvoice(rep, input({ dueDate: "2026-02-20" }), issued);
    await sendInvoice(rep, late.id, issued);
    const notDue = await createInvoice(rep, input(), NOW);
    await sendInvoice(rep, notDue.id, NOW);

    expect(await runInvoiceReminders(org.id, NOW)).toBe(1);
    const notes = await org.db.notification.findMany({ where: { kind: "INVOICE_OVERDUE" } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ userId: rep.id, href: `/invoices?open=${late.id}` });
    expect(notes[0].title).toContain(late.number);

    expect(await runInvoiceReminders(org.id, new Date(NOW.getTime() + 2 * DAY))).toBe(0);
    expect(await runInvoiceReminders(org.id, new Date(NOW.getTime() + 7 * DAY))).toBe(1);
    // Nothing is said about another organisation's invoices.
    expect(await runInvoiceReminders(other.id, NOW)).toBe(0);
  });
});

describe("isolation", () => {
  it("keeps one organisation's invoices out of another's, and numbers each on its own", async () => {
    const mine = await createInvoice(rep, input(), NOW);
    const theirs = await createInvoice(otherAdmin, input({ accountId: otherCustomer }), NOW);
    expect(theirs.number).toBe("INV-2026-0001");
    expect(await getInvoice(otherAdmin, mine.id)).toBeNull();
    expect((await getInvoicesView(otherAdmin, list, NOW)).rows.map((r) => r.id)).toEqual([
      theirs.id,
    ]);
    // Each refusal is caught as it is made, so none is left unhandled while another runs.
    const refused = await Promise.all(
      [
        updateInvoice(otherAdmin, mine.id, input()),
        sendInvoice(otherAdmin, mine.id, NOW),
        voidInvoice(otherAdmin, mine.id, NOW),
        deleteInvoice(otherAdmin, mine.id),
      ].map(caught),
    );
    expect(refused.map((e) => e.code)).toEqual([
      "NOT_FOUND",
      "NOT_FOUND",
      "NOT_FOUND",
      "NOT_FOUND",
    ]);
    expect((await row(mine.id)).status).toBe("DRAFT");
    await other.db.invoice.deleteMany({});
  });
});
