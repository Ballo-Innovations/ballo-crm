// accountingexport module (E21-21) - invoices and payments as files an accounting package
// imports: QuickBooks Online's invoice CSV and Sage 50's audit trail CSV. Pure functions,
// unit-tested in `service.test.ts`. The column layouts are the packages' published import
// layouts as we understand them; an accountant should confirm them against their own package
// before relying on a first import.

import { plainAmount, toCsv } from "@/modules/csv/service";

export const ACCOUNTING_FORMATS = ["quickbooks", "sage"] as const;
export type AccountingFormat = (typeof ACCOUNTING_FORMATS)[number];

export const FORMAT_LABEL: Record<AccountingFormat, string> = {
  quickbooks: "QuickBooks",
  sage: "Sage",
};

/** The `format` query value, or null for the plain CSV. */
export function parseFormat(raw: unknown): AccountingFormat | null {
  return ACCOUNTING_FORMATS.find((f) => f === raw) ?? null;
}

export type ExportInvoice = {
  number: string;
  customer: string;
  issueDate: Date;
  dueDate: Date;
  currency: string;
  taxRateBps: number;
  tax: number;
  notes: string | null;
  lines: { description: string; quantity: number; unitPrice: number; amount: number }[];
};

export type ExportPayment = {
  date: Date;
  customer: string;
  amount: number;
  currency: string;
  method: string;
  reference: string;
  receiptNumber: string | null;
  invoiceNumber: string | null;
  purpose: string;
};

/** Day/month/year, the form both packages take for a Zambian or British company file. */
export function dmy(d: Date): string {
  const iso = d.toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/**
 * An invoice's tax shared over its lines in proportion to their amounts. The last line takes
 * what rounding left, so the lines always add up to the invoice's own tax.
 */
export function lineTaxes(amounts: readonly number[], tax: number): number[] {
  const subtotal = amounts.reduce((s, a) => s + a, 0);
  if (amounts.length === 0) return [];
  if (tax === 0 || subtotal === 0) return amounts.map(() => 0);
  const shares = amounts.map((a) => Math.round((a * tax) / subtotal));
  const drift = tax - shares.reduce((s, t) => s + t, 0);
  shares[shares.length - 1]! += drift;
  return shares;
}

/** 1600 -> "16%", 1650 -> "16.5%". */
export function taxRateLabel(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/**
 * Sage's account reference: up to eight capital letters and digits. Made from the customer's
 * name; two customers whose names begin alike get the same one, so the accountant should map
 * references to their own customer codes on the first import.
 */
export function sageAccountRef(name: string): string {
  const ref = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 8);
  return ref || "CUSTOMER";
}

const clip = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

// ---------- QuickBooks Online ----------

export const QUICKBOOKS_INVOICE_HEADER = [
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
] as const;

/** One row per invoice line, the invoice's own fields repeated on each (QuickBooks groups by InvoiceNo). */
export function quickBooksInvoicesCsv(invoices: readonly ExportInvoice[]): string {
  const rows = invoices.flatMap((inv) => {
    const taxes = lineTaxes(
      inv.lines.map((l) => l.amount),
      inv.tax,
    );
    return inv.lines.map((l, i) => [
      inv.number,
      inv.customer,
      dmy(inv.issueDate),
      dmy(inv.dueDate),
      clip(inv.notes ?? "", 4000),
      "Sales",
      clip(l.description, 4000),
      l.quantity,
      plainAmount(l.unitPrice, inv.currency),
      plainAmount(l.amount, inv.currency),
      inv.taxRateBps > 0 ? taxRateLabel(inv.taxRateBps) : "",
      plainAmount(taxes[i] ?? 0, inv.currency),
      inv.currency,
    ]);
  });
  return toCsv(QUICKBOOKS_INVOICE_HEADER, rows);
}

export const QUICKBOOKS_PAYMENT_HEADER = [
  "PaymentDate",
  "Customer",
  "InvoiceNo",
  "Amount",
  "PaymentMethod",
  "ReferenceNo",
  "Memo",
  "Currency",
] as const;

/** Received payments, one row each, against the invoice they paid where there is one. */
export function quickBooksPaymentsCsv(payments: readonly ExportPayment[]): string {
  return toCsv(
    QUICKBOOKS_PAYMENT_HEADER,
    payments.map((p) => [
      dmy(p.date),
      p.customer,
      p.invoiceNumber ?? "",
      plainAmount(p.amount, p.currency),
      p.method,
      p.receiptNumber ?? p.reference,
      clip(p.purpose, 4000),
      p.currency,
    ]),
  );
}

// ---------- Sage 50 audit trail ----------

/** Sage 50's default nominal codes: sales, and the bank current account. */
export const SAGE_SALES_NOMINAL = "4000";
export const SAGE_BANK_NOMINAL = "1200";
/** T1 standard rate, T0 zero rated, T9 outside the scope of tax (a receipt). */
export const SAGE_TAX = { standard: "T1", zero: "T0", none: "T9" } as const;

export const SAGE_HEADER = [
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
] as const;

/** Sales invoices (SI), one row per invoice line. */
export function sageInvoicesCsv(invoices: readonly ExportInvoice[]): string {
  const rows = invoices.flatMap((inv) => {
    const taxes = lineTaxes(
      inv.lines.map((l) => l.amount),
      inv.tax,
    );
    return inv.lines.map((l, i) => [
      "SI",
      sageAccountRef(inv.customer),
      SAGE_SALES_NOMINAL,
      "0",
      dmy(inv.issueDate),
      clip(inv.number, 30),
      clip(l.quantity > 1 ? `${l.description} x ${l.quantity}` : l.description, 60),
      plainAmount(l.amount, inv.currency),
      inv.taxRateBps > 0 ? SAGE_TAX.standard : SAGE_TAX.zero,
      plainAmount(taxes[i] ?? 0, inv.currency),
    ]);
  });
  return toCsv(SAGE_HEADER, rows);
}

/** Sales receipts (SR) into the bank account, one row per payment. */
export function sagePaymentsCsv(payments: readonly ExportPayment[]): string {
  return toCsv(
    SAGE_HEADER,
    payments.map((p) => [
      "SR",
      sageAccountRef(p.customer),
      SAGE_BANK_NOMINAL,
      "0",
      dmy(p.date),
      clip(p.invoiceNumber ?? p.receiptNumber ?? p.reference, 30),
      clip(p.purpose || "Payment received", 60),
      plainAmount(p.amount, p.currency),
      SAGE_TAX.none,
      plainAmount(0, p.currency),
    ]),
  );
}

export function invoicesFile(format: AccountingFormat, invoices: readonly ExportInvoice[]): string {
  return format === "quickbooks" ? quickBooksInvoicesCsv(invoices) : sageInvoicesCsv(invoices);
}

export function paymentsFile(format: AccountingFormat, payments: readonly ExportPayment[]): string {
  return format === "quickbooks" ? quickBooksPaymentsCsv(payments) : sagePaymentsCsv(payments);
}
