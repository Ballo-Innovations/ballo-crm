import { describe, expect, it } from "vitest";

import { parseCsv } from "@/modules/csv/service";

import {
  dmy,
  invoicesFile,
  lineTaxes,
  parseFormat,
  paymentsFile,
  quickBooksInvoicesCsv,
  quickBooksPaymentsCsv,
  sageAccountRef,
  sageInvoicesCsv,
  sagePaymentsCsv,
  taxRateLabel,
  type ExportInvoice,
  type ExportPayment,
} from "./service";

// E21-21: invoices and payments as QuickBooks and Sage import files.

const invoice: ExportInvoice = {
  number: "INV-2031-0007",
  customer: "Kafue Retail, Ltd",
  issueDate: new Date("2031-03-05T00:00:00Z"),
  dueDate: new Date("2031-04-04T00:00:00Z"),
  currency: "ZMW",
  taxRateBps: 1600,
  tax: 4_960_01,
  notes: "Thank you.\nPay within 30 days.",
  lines: [
    { description: "Fibre 100 Mbps", quantity: 3, unitPrice: 9_000_00, amount: 27_000_00 },
    { description: "Router", quantity: 1, unitPrice: 4_000_00, amount: 4_000_00 },
  ],
};

const payment: ExportPayment = {
  date: new Date("2031-03-20T09:30:00Z"),
  customer: "Kafue Retail, Ltd",
  amount: 35_960_01,
  currency: "ZMW",
  method: "Mobile money",
  reference: "pay_abc123",
  receiptNumber: "RCT-2031-0003",
  invoiceNumber: "INV-2031-0007",
  purpose: "Invoice INV-2031-0007",
};

describe("helpers", () => {
  it("parseFormat knows the two packages and nothing else", () => {
    expect(parseFormat("quickbooks")).toBe("quickbooks");
    expect(parseFormat("sage")).toBe("sage");
    expect(parseFormat("xero")).toBeNull();
    expect(parseFormat(undefined)).toBeNull();
  });

  it("dates are day/month/year in UTC", () => {
    expect(dmy(new Date("2031-03-05T00:00:00Z"))).toBe("05/03/2031");
    expect(dmy(new Date("2031-12-31T23:59:59Z"))).toBe("31/12/2031");
  });

  it("line taxes follow the amounts and always add up to the invoice's tax", () => {
    expect(lineTaxes([27_000_00, 4_000_00], 4_960_00)).toEqual([4_320_00, 640_00]);
    const odd = lineTaxes([333, 333, 334], 100);
    expect(odd.reduce((s, t) => s + t, 0)).toBe(100);
    expect(lineTaxes([100, 200], 0)).toEqual([0, 0]);
    expect(lineTaxes([0, 0], 50)).toEqual([0, 0]);
    expect(lineTaxes([], 50)).toEqual([]);
  });

  it("tax rates read as percentages", () => {
    expect(taxRateLabel(1600)).toBe("16%");
    expect(taxRateLabel(1650)).toBe("16.5%");
  });

  it("a Sage account reference is up to eight capitals and digits", () => {
    expect(sageAccountRef("Kafue Retail, Ltd")).toBe("KAFUERET");
    expect(sageAccountRef("Zé & Co 24")).toBe("ZECO24");
    expect(sageAccountRef("***")).toBe("CUSTOMER");
  });
});

describe("QuickBooks", () => {
  it("writes one row per invoice line with the invoice's fields on each", () => {
    const [head, ...rows] = parseCsv(quickBooksInvoicesCsv([invoice]));
    expect(head).toEqual([
      "InvoiceNo",
      "Customer",
      "InvoiceDate",
      "DueDate",
      "Memo",
      "Item(Product/Service)",
      "ItemDescription",
      "ItemQuantity",
      "ItemRate",
      "ItemAmount",
      "ItemTaxCode",
      "ItemTaxAmount",
      "Currency",
    ]);
    expect(rows).toEqual([
      [
        "INV-2031-0007",
        "Kafue Retail, Ltd",
        "05/03/2031",
        "04/04/2031",
        "Thank you. Pay within 30 days.",
        "Sales",
        "Fibre 100 Mbps",
        "3",
        "9000.00",
        "27000.00",
        "16%",
        "4320.01",
        "ZMW",
      ],
      [
        "INV-2031-0007",
        "Kafue Retail, Ltd",
        "05/03/2031",
        "04/04/2031",
        "Thank you. Pay within 30 days.",
        "Sales",
        "Router",
        "1",
        "4000.00",
        "4000.00",
        "16%",
        "640.00",
        "ZMW",
      ],
    ]);
  });

  it("an invoice without tax has no tax code", () => {
    const [, row] = parseCsv(quickBooksInvoicesCsv([{ ...invoice, taxRateBps: 0, tax: 0 }]));
    expect(row![10]).toBe("");
    expect(row![11]).toBe("0.00");
  });

  it("payments carry the invoice they paid and the receipt as the reference", () => {
    const [head, row] = parseCsv(quickBooksPaymentsCsv([payment]));
    expect(head![0]).toBe("PaymentDate");
    expect(row).toEqual([
      "20/03/2031",
      "Kafue Retail, Ltd",
      "INV-2031-0007",
      "35960.01",
      "Mobile money",
      "RCT-2031-0003",
      "Invoice INV-2031-0007",
      "ZMW",
    ]);
    const [, loose] = parseCsv(
      quickBooksPaymentsCsv([{ ...payment, invoiceNumber: null, receiptNumber: null }]),
    );
    expect(loose![2]).toBe("");
    expect(loose![5]).toBe("pay_abc123");
  });
});

describe("Sage", () => {
  it("writes sales invoices as SI rows to the sales nominal, with the tax code", () => {
    const [head, ...rows] = parseCsv(sageInvoicesCsv([invoice]));
    expect(head).toEqual([
      "Type",
      "Account Reference",
      "Nominal A/C Ref",
      "Department Code",
      "Date",
      "Reference",
      "Details",
      "Net Amount",
      "Tax Code",
      "Tax Amount",
    ]);
    expect(rows).toEqual([
      [
        "SI",
        "KAFUERET",
        "4000",
        "0",
        "05/03/2031",
        "INV-2031-0007",
        "Fibre 100 Mbps x 3",
        "27000.00",
        "T1",
        "4320.01",
      ],
      [
        "SI",
        "KAFUERET",
        "4000",
        "0",
        "05/03/2031",
        "INV-2031-0007",
        "Router",
        "4000.00",
        "T1",
        "640.00",
      ],
    ]);
    const [, untaxed] = parseCsv(sageInvoicesCsv([{ ...invoice, taxRateBps: 0, tax: 0 }]));
    expect(untaxed!.slice(8)).toEqual(["T0", "0.00"]);
  });

  it("writes payments as SR rows into the bank nominal, outside the scope of tax", () => {
    const [, row] = parseCsv(sagePaymentsCsv([payment]));
    expect(row).toEqual([
      "SR",
      "KAFUERET",
      "1200",
      "0",
      "20/03/2031",
      "INV-2031-0007",
      "Invoice INV-2031-0007",
      "35960.01",
      "T9",
      "0.00",
    ]);
    const [, loose] = parseCsv(
      sagePaymentsCsv([{ ...payment, invoiceNumber: null, receiptNumber: null, purpose: "" }]),
    );
    expect(loose![5]).toBe("pay_abc123");
    expect(loose![6]).toBe("Payment received");
  });
});

describe("one entry point per kind", () => {
  it("picks the layout by format", () => {
    expect(invoicesFile("quickbooks", [invoice])).toBe(quickBooksInvoicesCsv([invoice]));
    expect(invoicesFile("sage", [invoice])).toBe(sageInvoicesCsv([invoice]));
    expect(paymentsFile("quickbooks", [payment])).toBe(quickBooksPaymentsCsv([payment]));
    expect(paymentsFile("sage", [payment])).toBe(sagePaymentsCsv([payment]));
  });

  it("an empty list is the header alone", () => {
    expect(parseCsv(invoicesFile("sage", []))).toHaveLength(1);
    expect(parseCsv(paymentsFile("quickbooks", []))).toHaveLength(1);
  });
});
