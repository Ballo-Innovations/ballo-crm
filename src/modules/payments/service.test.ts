import { describe, expect, it } from "vitest";

import {
  afterPayment,
  collectedLabel,
  collectionNarration,
  collectionReference,
  dueState,
  isWholeMainUnits,
  nextCollection,
  nextDueAfter,
  paymentFiguresWithData,
  paymentTotals,
  paymentsCsv,
  quietPaymentsLine,
  receiptNumber,
  scheduleWords,
  statementOf,
  type PaymentTotals,
} from "./service";

// E21-15: recurring payments and pledges, mobile money collection with receipts.
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("nextDueAfter", () => {
  it("moves on one period, keeping the day of the month", () => {
    expect(nextDueAfter(at("2026-03-05"), "WEEKLY")).toEqual(at("2026-03-12"));
    expect(nextDueAfter(at("2026-03-05"), "MONTHLY")).toEqual(at("2026-04-05"));
    expect(nextDueAfter(at("2026-03-05"), "QUARTERLY")).toEqual(at("2026-06-05"));
    expect(nextDueAfter(at("2026-03-05"), "YEARLY")).toEqual(at("2027-03-05"));
  });

  it("has nothing after a one-off", () => {
    expect(nextDueAfter(at("2026-03-05"), "ONCE")).toBeNull();
  });
});

describe("afterPayment", () => {
  it("counts from the date it was due, so paying late does not shift the schedule", () => {
    expect(
      afterPayment(
        { frequency: "MONTHLY", nextDueAt: at("2026-03-01"), status: "ACTIVE" },
        at("2026-03-20"),
      ),
    ).toEqual({ nextDueAt: at("2026-04-01"), status: "ACTIVE" });
  });

  it("counts from the payment when there was no due date", () => {
    expect(
      afterPayment({ frequency: "WEEKLY", nextDueAt: null, status: "ACTIVE" }, at("2026-03-20")),
    ).toEqual({ nextDueAt: at("2026-03-27"), status: "ACTIVE" });
  });

  it("ends a one-off, and leaves a paused one paused", () => {
    expect(
      afterPayment(
        { frequency: "ONCE", nextDueAt: at("2026-03-01"), status: "ACTIVE" },
        at("2026-03-02"),
      ),
    ).toEqual({ nextDueAt: null, status: "ENDED" });
    expect(
      afterPayment(
        { frequency: "MONTHLY", nextDueAt: at("2026-03-01"), status: "PAUSED" },
        at("2026-03-02"),
      ).status,
    ).toBe("PAUSED");
  });
});

describe("dueState", () => {
  const pledge = { status: "ACTIVE" as const, nextDueAt: at("2026-03-10") };
  it("is upcoming before the date, due from it, overdue more than three days after", () => {
    expect(dueState(pledge, at("2026-03-09"))).toBe("upcoming");
    expect(dueState(pledge, at("2026-03-10"))).toBe("due");
    expect(dueState(pledge, at("2026-03-13"))).toBe("due");
    expect(dueState(pledge, at("2026-03-14"))).toBe("overdue");
  });

  it("has nothing to collect when paused, ended or without a date", () => {
    expect(dueState({ ...pledge, status: "PAUSED" }, at("2026-04-01"))).toBe("none");
    expect(dueState({ ...pledge, status: "ENDED" }, at("2026-04-01"))).toBe("none");
    expect(dueState({ status: "ACTIVE", nextDueAt: null }, at("2026-04-01"))).toBe("none");
  });
});

describe("numbers and references", () => {
  it("numbers receipts per year, four digits", () => {
    expect(receiptNumber(2026, 7)).toBe("RCT-2026-0007");
    expect(receiptNumber(2026, 12345)).toBe("RCT-2026-12345");
  });

  it("makes a reference that is safe in a URL and tells a collection from a plan payment", () => {
    const ref = collectionReference(at("2026-03-10"), "ab12cd34");
    expect(ref).toMatch(/^BCRM-C-[0-9A-Z]+-AB12CD34$/);
    expect(ref.length).toBeLessThanOrEqual(40);
  });

  it("keeps what the payer reads on the phone short", () => {
    expect(collectionNarration(" Grace Chapel ", "Building fund")).toBe(
      "Grace Chapel: Building fund",
    );
    const long = collectionNarration("Grace Chapel International Ministries", "x".repeat(80));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("...")).toBe(true);
  });

  it("takes whole kwacha only", () => {
    expect(isWholeMainUnits(25_000)).toBe(true);
    expect(isWholeMainUnits(25_050)).toBe(false);
    expect(isWholeMainUnits(0)).toBe(false);
  });
});

describe("paymentTotals", () => {
  const now = new Date("2026-03-15T09:00:00.000Z");
  const totals = paymentTotals(
    {
      payments: [
        { status: "PAID", amount: 50_000, paidAt: at("2026-03-02") },
        { status: "PAID", amount: 20_000, paidAt: at("2026-02-27") },
        { status: "PAID", amount: 99_000, paidAt: at("2026-01-31") },
        { status: "PENDING", amount: 30_000, paidAt: null },
        { status: "FAILED", amount: 70_000, paidAt: null },
      ],
      pledges: [
        { status: "ACTIVE", amount: 10_000, nextDueAt: at("2026-03-20") },
        { status: "ACTIVE", amount: 15_000, nextDueAt: at("2026-03-14") },
        { status: "ACTIVE", amount: 40_000, nextDueAt: at("2026-03-01") },
        { status: "ACTIVE", amount: 60_000, nextDueAt: at("2026-04-02") },
        { status: "PAUSED", amount: 80_000, nextDueAt: at("2026-03-01") },
      ],
    },
    now,
  );

  it("sums what was paid this month and last", () => {
    expect(totals.collectedThisMonth).toBe(50_000);
    expect(totals.collectedLastMonth).toBe(20_000);
  });

  it("splits active pledges into still due this month and overdue", () => {
    expect(totals.dueThisMonth).toEqual({ count: 2, amount: 25_000 });
    expect(totals.overdue).toEqual({ count: 1, amount: 40_000 });
  });

  it("counts requests waiting on a phone", () => {
    expect(totals.pending).toEqual({ count: 1, amount: 30_000 });
  });
});

describe("a quiet month", () => {
  // Page review: three of the four figures read K0 or "from 0", which looks broken. A figure
  // with nothing to show is left out and said in words instead.
  const money = (minor: number) => `K${minor / 100}`;
  const none = { count: 0, amount: 0 };
  const quiet: PaymentTotals = {
    collectedThisMonth: 0,
    collectedLastMonth: 0,
    dueThisMonth: none,
    overdue: none,
    pending: none,
  };
  const busy: PaymentTotals = {
    collectedThisMonth: 450_000,
    collectedLastMonth: 0,
    dueThisMonth: { count: 2, amount: 90_000 },
    overdue: { count: 1, amount: 45_000 },
    pending: { count: 1, amount: 10_000 },
  };

  it("keeps only the figures that have something to show, in their order", () => {
    expect(paymentFiguresWithData(quiet)).toEqual([]);
    expect(paymentFiguresWithData({ ...quiet, collectedThisMonth: 450_000 })).toEqual([
      "collected",
    ]);
    expect(paymentFiguresWithData({ ...quiet, collectedLastMonth: 500_000 })).toEqual([]);
    expect(paymentFiguresWithData(busy)).toEqual(["collected", "due", "overdue", "pending"]);
  });

  it("says what the empty figures would have shown as zeros, in one sentence", () => {
    expect(quietPaymentsLine({ ...quiet, collectedThisMonth: 450_000 }, money)).toBe(
      "Nothing else due this month, nothing overdue and nothing waiting for approval on a phone.",
    );
    expect(quietPaymentsLine(quiet, money)).toBe(
      "Nothing collected or due this month, nothing overdue and nothing waiting for approval on a phone.",
    );
    expect(quietPaymentsLine({ ...quiet, collectedLastMonth: 500_000 }, money)).toBe(
      "Nothing collected or due this month (K5000 collected last month), nothing overdue and nothing waiting for approval on a phone.",
    );
    expect(
      quietPaymentsLine({ ...busy, collectedThisMonth: 0, collectedLastMonth: 500_000 }, money),
    ).toBe("Nothing collected yet this month (K5000 last month).");
    expect(quietPaymentsLine({ ...busy, pending: none }, money)).toBe(
      "Nothing waiting for approval on a phone.",
    );
  });

  it("has nothing to say when every figure has something to show", () => {
    expect(quietPaymentsLine(busy, money)).toBeNull();
  });

  it("names last month's takings, or says there were none", () => {
    expect(collectedLabel(120_000, money)).toBe("Collected this month (K1200 last month)");
    expect(collectedLabel(0, money)).toBe("Collected this month (nothing last month)");
  });

  it("finds the next payment still to fall due, the earliest first", () => {
    const now = new Date("2026-03-15T09:00:00.000Z");
    const pledges = [
      { id: "paused", status: "PAUSED" as const, nextDueAt: at("2026-03-16") },
      { id: "late", status: "ACTIVE" as const, nextDueAt: at("2026-03-01") },
      { id: "due", status: "ACTIVE" as const, nextDueAt: at("2026-03-14") },
      { id: "april", status: "ACTIVE" as const, nextDueAt: at("2026-04-02") },
      { id: "soon", status: "ACTIVE" as const, nextDueAt: at("2026-03-20") },
      { id: "undated", status: "ACTIVE" as const, nextDueAt: null },
    ];
    expect(nextCollection(pledges, now)?.id).toBe("soon");
    expect(nextCollection(pledges.slice(0, 4), now)?.id).toBe("april");
    expect(nextCollection(pledges.slice(0, 3), now)).toBeNull();
    expect(nextCollection([], now)).toBeNull();
  });
});

describe("statementOf and paymentsCsv", () => {
  const base = { purpose: "Tithe", method: "CASH", receiptNumber: null };
  it("lists an account's payments newest first with what is paid and waiting", () => {
    const s = statementOf([
      {
        ...base,
        id: "a",
        status: "PAID",
        amount: 100,
        paidAt: at("2026-03-01"),
        createdAt: at("2026-03-01"),
      },
      {
        ...base,
        id: "b",
        status: "PENDING",
        amount: 40,
        paidAt: null,
        createdAt: at("2026-03-09"),
      },
      {
        ...base,
        id: "c",
        status: "PAID",
        amount: 60,
        paidAt: at("2026-03-05"),
        createdAt: at("2026-03-04"),
      },
      {
        ...base,
        id: "d",
        status: "FAILED",
        amount: 999,
        paidAt: null,
        createdAt: at("2026-02-01"),
      },
    ]);
    expect(s.lines.map((l) => l.id)).toEqual(["b", "c", "a", "d"]);
    expect(s.paid).toBe(160);
    expect(s.pending).toBe(40);
  });

  it("writes one row per payment with the amount in the main unit", () => {
    const csv = paymentsCsv([
      {
        date: at("2026-03-05"),
        account: "Banda, household",
        purpose: "Building fund",
        method: "MOBILE_MONEY",
        status: "PAID",
        amount: 25_000,
        currency: "ZMW",
        receiptNumber: "RCT-2026-0001",
        reference: "BCRM-C-X-1",
      },
    ]);
    const [head, row] = csv.trim().split(/\r?\n/);
    expect(head).toBe("Date,From,For,Method,Status,Amount,Currency,Receipt,Reference");
    expect(row).toBe(
      '2026-03-05,"Banda, household",Building fund,Mobile money,Paid,250.00,ZMW,RCT-2026-0001,BCRM-C-X-1',
    );
  });
});

describe("scheduleWords", () => {
  it("says pledge where people give, recurring payment elsewhere", () => {
    expect(scheduleWords("church").one).toBe("pledge");
    expect(scheduleWords("ngo").tab).toBe("Pledges");
    expect(scheduleWords("school").one).toBe("recurring payment");
    expect(scheduleWords(null).tab).toBe("Recurring");
  });
});
