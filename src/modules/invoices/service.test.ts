import { describe, expect, it } from "vitest";

import {
  canVoid,
  dayAfter,
  daysOverdue,
  invoiceNumber,
  invoiceState,
  invoiceTotals,
  invoiceFigureLabels,
  invoiceFiguresWithData,
  invoiceTotalsFor,
  invoicesCsv,
  isEditable,
  isOverdue,
  linesFromContract,
  linesFromQuote,
  nextInvoiceDue,
  parseTaxRate,
  quietInvoicesLine,
  reminderDue,
  statusAfterPayments,
  taxRateLabel,
  type InvoiceTotals,
} from "./service";

// E21-16: invoices raised from quotes and contracts, with payment status and reminders.
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("invoiceTotals", () => {
  it("prices each line, then tax on the subtotal, rounded to the minor unit", () => {
    const t = invoiceTotals(
      [
        { description: "Fibre 50Mbps", quantity: 2, unitPrice: 25_000 },
        { description: "Router", quantity: 1, unitPrice: 9_999 },
      ],
      1600,
    );
    expect(t.lines.map((l) => l.amount)).toEqual([50_000, 9_999]);
    expect(t.subtotal).toBe(59_999);
    expect(t.tax).toBe(9_600); // 9599.84 rounds up
    expect(t.total).toBe(69_599);
  });

  it("adds no tax at a zero rate", () => {
    expect(invoiceTotals([{ description: "Fees", quantity: 1, unitPrice: 500 }], 0)).toMatchObject({
      subtotal: 500,
      tax: 0,
      total: 500,
    });
  });
});

describe("tax rates", () => {
  it("reads a typed percentage as hundredths of a percent", () => {
    expect(parseTaxRate("16")).toBe(1600);
    expect(parseTaxRate("16.5%")).toBe(1650);
    expect(parseTaxRate("")).toBe(0);
    expect(parseTaxRate(undefined)).toBe(0);
    expect(parseTaxRate("100")).toBe(10_000);
  });

  it("refuses what is not a rate from 0 to 100", () => {
    for (const bad of ["101", "-1", "abc", "16.555", "1e2"]) expect(parseTaxRate(bad)).toBeNull();
  });

  it("labels a rate without trailing zeros", () => {
    expect(taxRateLabel(1600)).toBe("16%");
    expect(taxRateLabel(1650)).toBe("16.5%");
  });
});

describe("lines from a quote or a contract", () => {
  it("bills each quote line once at its total, with quantity and term in words", () => {
    expect(
      linesFromQuote([
        { description: "Fibre 50Mbps", quantity: 3, termMonths: 12, total: 900_000 },
        { description: "Install", quantity: 1, termMonths: 1, total: 50_000 },
      ]),
    ).toEqual([
      { description: "Fibre 50Mbps x 3, 12 months", quantity: 1, unitPrice: 900_000 },
      { description: "Install, 1 month", quantity: 1, unitPrice: 50_000 },
    ]);
  });

  it("bills a contract as one line at its annual value", () => {
    expect(linesFromContract({ title: "Managed WAN", annualValue: 1_200_000 })).toEqual([
      { description: "Managed WAN, annual value", quantity: 1, unitPrice: 1_200_000 },
    ]);
  });
});

describe("status", () => {
  const sent = { status: "SENT" as const, dueDate: at("2026-03-10"), amountPaid: 0 };

  it("is overdue from the day after its due date, only while sent", () => {
    expect(isOverdue(sent, new Date("2026-03-10T23:59:00.000Z"))).toBe(false);
    expect(isOverdue(sent, at("2026-03-11"))).toBe(true);
    expect(isOverdue({ ...sent, status: "PAID" }, at("2026-04-01"))).toBe(false);
    expect(isOverdue({ ...sent, status: "DRAFT" }, at("2026-04-01"))).toBe(false);
    expect(daysOverdue(sent, at("2026-03-15"))).toBe(5);
    expect(daysOverdue(sent, at("2026-03-10"))).toBe(0);
  });

  it("shows overdue and part paid as states of a sent invoice", () => {
    expect(invoiceState(sent, at("2026-03-09"))).toBe("SENT");
    expect(invoiceState({ ...sent, amountPaid: 10 }, at("2026-03-09"))).toBe("PART_PAID");
    expect(invoiceState({ ...sent, amountPaid: 10 }, at("2026-03-20"))).toBe("OVERDUE");
    expect(invoiceState({ ...sent, status: "VOID" }, at("2026-03-20"))).toBe("VOID");
  });

  it("is paid once the payments reach the total, and sent again if one is removed", () => {
    expect(statusAfterPayments({ status: "SENT", total: 100 }, 60)).toEqual({
      amountPaid: 60,
      status: "SENT",
    });
    expect(statusAfterPayments({ status: "SENT", total: 100 }, 100)).toEqual({
      amountPaid: 100,
      status: "PAID",
    });
    expect(statusAfterPayments({ status: "PAID", total: 100 }, 40)).toEqual({
      amountPaid: 40,
      status: "SENT",
    });
    expect(statusAfterPayments({ status: "VOID", total: 100 }, 100).status).toBe("VOID");
    expect(statusAfterPayments({ status: "DRAFT", total: 100 }, 100).status).toBe("DRAFT");
  });

  it("lets only a draft change, and a draft or sent invoice be voided", () => {
    expect(isEditable("DRAFT")).toBe(true);
    expect(isEditable("SENT")).toBe(false);
    expect(canVoid("SENT")).toBe(true);
    expect(canVoid("PAID")).toBe(false);
    expect(canVoid("VOID")).toBe(false);
  });
});

describe("reminderDue", () => {
  const inv = {
    status: "SENT" as const,
    dueDate: at("2026-03-10"),
    lastReminderAt: null as Date | null,
  };
  it("reminds once overdue, then at most once a week", () => {
    expect(reminderDue(inv, at("2026-03-10"))).toBe(false);
    expect(reminderDue(inv, at("2026-03-11"))).toBe(true);
    expect(reminderDue({ ...inv, lastReminderAt: at("2026-03-11") }, at("2026-03-17"))).toBe(false);
    expect(reminderDue({ ...inv, lastReminderAt: at("2026-03-11") }, at("2026-03-18"))).toBe(true);
    expect(reminderDue({ ...inv, status: "PAID" }, at("2026-03-18"))).toBe(false);
  });
});

describe("numbers, dates, totals and CSV", () => {
  it("numbers invoices per year, four digits", () => {
    expect(invoiceNumber(2026, 7)).toBe("INV-2026-0007");
  });

  it("gives the default due date as a day", () => {
    expect(dayAfter(new Date("2026-03-10T15:00:00.000Z"), 30)).toBe("2026-04-09");
  });

  it("totals what is owed, overdue, paid this month and still a draft", () => {
    const t = invoiceTotalsFor(
      [
        { status: "SENT", dueDate: at("2026-03-30"), total: 1000, amountPaid: 200, paidAt: null },
        { status: "SENT", dueDate: at("2026-03-01"), total: 500, amountPaid: 0, paidAt: null },
        {
          status: "PAID",
          dueDate: at("2026-03-01"),
          total: 700,
          amountPaid: 700,
          paidAt: at("2026-03-03"),
        },
        {
          status: "PAID",
          dueDate: at("2026-02-01"),
          total: 900,
          amountPaid: 900,
          paidAt: at("2026-02-03"),
        },
        { status: "DRAFT", dueDate: at("2026-04-01"), total: 50, amountPaid: 0, paidAt: null },
        { status: "VOID", dueDate: at("2026-03-01"), total: 9999, amountPaid: 0, paidAt: null },
      ],
      at("2026-03-15"),
    );
    expect(t.outstanding).toEqual({ count: 2, amount: 1300 });
    expect(t.overdue).toEqual({ count: 1, amount: 500 });
    expect(t.paidThisMonth).toBe(700);
    expect(t.drafts).toBe(1);
  });

  it("keeps only the figures that have something to show, in their order", () => {
    // Page review: "K0" and "Overdue on 0" look broken; an empty figure is said in words.
    const none = { count: 0, amount: 0 };
    const quiet: InvoiceTotals = { outstanding: none, overdue: none, paidThisMonth: 0, drafts: 0 };
    expect(invoiceFiguresWithData(quiet)).toEqual([]);
    expect(
      invoiceFiguresWithData({ ...quiet, outstanding: { count: 1, amount: 86_420_000 } }),
    ).toEqual(["owed"]);
    expect(
      invoiceFiguresWithData({
        outstanding: { count: 2, amount: 900 },
        overdue: { count: 1, amount: 500 },
        paidThisMonth: 700,
        drafts: 3,
      }),
    ).toEqual(["owed", "overdue", "paid", "drafts"]);
  });

  it("names what the owed and overdue figures count, one or many (page review)", () => {
    // "Owed on 1 sent" left the reader to guess what was sent.
    const t: InvoiceTotals = {
      outstanding: { count: 1, amount: 900 },
      overdue: { count: 3, amount: 500 },
      paidThisMonth: 0,
      drafts: 0,
    };
    expect(invoiceFigureLabels(t)).toEqual({
      owed: "Owed on 1 sent invoice",
      overdue: "Overdue on 3 invoices",
    });
    expect(
      invoiceFigureLabels({
        ...t,
        outstanding: { count: 4, amount: 900 },
        overdue: { count: 1, amount: 100 },
      }),
    ).toEqual({ owed: "Owed on 4 sent invoices", overdue: "Overdue on 1 invoice" });
  });

  it("says what the empty figures would have shown as zeros, in one sentence", () => {
    const none = { count: 0, amount: 0 };
    const quiet: InvoiceTotals = { outstanding: none, overdue: none, paidThisMonth: 0, drafts: 0 };
    const owed = { count: 1, amount: 86_420_000 };
    expect(quietInvoicesLine({ ...quiet, outstanding: owed })).toBe(
      "Nothing overdue, nothing paid yet this month and no drafts waiting to be sent.",
    );
    // Nothing owed means nothing overdue: it is said once.
    expect(quietInvoicesLine(quiet)).toBe(
      "Nothing owed, nothing paid yet this month and no drafts waiting to be sent.",
    );
    expect(quietInvoicesLine({ ...quiet, paidThisMonth: 700, drafts: 2 })).toBe("Nothing owed.");
    expect(
      quietInvoicesLine({ outstanding: owed, overdue: owed, paidThisMonth: 0, drafts: 1 }),
    ).toBe("Nothing paid yet this month.");
    expect(
      quietInvoicesLine({ outstanding: owed, overdue: owed, paidThisMonth: 10, drafts: 1 }),
    ).toBeNull();
  });

  it("finds the sent invoice due soonest that is not overdue and still owes", () => {
    const now = at("2026-03-15");
    const base = { total: 1000, amountPaid: 0 };
    const rows = [
      { ...base, id: "draft", status: "DRAFT" as const, dueDate: at("2026-03-16") },
      { ...base, id: "late", status: "SENT" as const, dueDate: at("2026-03-10") },
      { ...base, id: "paid", status: "PAID" as const, dueDate: at("2026-03-17"), amountPaid: 1000 },
      { ...base, id: "april", status: "SENT" as const, dueDate: at("2026-04-02") },
      { ...base, id: "today", status: "SENT" as const, dueDate: at("2026-03-15"), amountPaid: 400 },
    ];
    expect(nextInvoiceDue(rows, now)?.id).toBe("today");
    expect(nextInvoiceDue(rows.slice(0, 4), now)?.id).toBe("april");
    expect(nextInvoiceDue(rows.slice(0, 3), now)).toBeNull();
  });

  it("writes one row per invoice with what is still owing", () => {
    const csv = invoicesCsv([
      {
        number: "INV-2026-0001",
        account: "Kafue Traders",
        state: "PART_PAID",
        issueDate: at("2026-03-01"),
        dueDate: at("2026-03-31"),
        subtotal: 50_000,
        tax: 8_000,
        total: 58_000,
        amountPaid: 20_000,
        currency: "ZMW",
      },
    ]);
    const [head, row] = csv.trim().split(/\r?\n/);
    expect(head).toBe("Invoice,For,Status,Issued,Due,Subtotal,Tax,Total,Paid,Owing,Currency");
    expect(row).toBe(
      "INV-2026-0001,Kafue Traders,Part paid,2026-03-01,2026-03-31,500.00,80.00,580.00,200.00,380.00,ZMW",
    );
  });
});
