import "server-only";

import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { createElement } from "react";

import { formatFor, type OrganisationLocale } from "@/lib/format";

import { INVOICE_STATE_LABEL, taxRateLabel, type InvoiceState } from "./service";

// invoices module - the invoice PDF (E21-16, @react-pdf/renderer). Plain Helvetica, black on
// white, like the quote and contract PDFs.

const INK = "#141412";
const MUTE = "#6f6b62";
const RULE = "#e7e4dc";

const styles = StyleSheet.create({
  page: {
    paddingTop: 56,
    paddingBottom: 64,
    paddingHorizontal: 56,
    fontSize: 10,
    lineHeight: 1.45,
    fontFamily: "Helvetica",
    color: INK,
  },
  brand: { fontSize: 9, color: MUTE, marginBottom: 18, letterSpacing: 1 },
  h1: { fontSize: 20, fontFamily: "Helvetica-Bold", marginBottom: 4 },
  meta: { color: MUTE, marginBottom: 16 },
  head: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: INK,
    paddingBottom: 4,
    fontFamily: "Helvetica-Bold",
    fontSize: 9,
  },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: RULE, paddingVertical: 6 },
  item: { flex: 1, paddingRight: 8 },
  qty: { width: 40, textAlign: "right" },
  money: { width: 92, textAlign: "right" },
  totals: { marginTop: 12, alignSelf: "flex-end", width: 240 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  grand: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: INK,
    marginTop: 4,
    paddingTop: 6,
    fontFamily: "Helvetica-Bold",
    fontSize: 12,
  },
  notes: { marginTop: 22 },
  h2: { fontSize: 11, fontFamily: "Helvetica-Bold", marginBottom: 4 },
  footer: {
    position: "absolute",
    bottom: 28,
    left: 56,
    right: 56,
    fontSize: 8,
    color: MUTE,
    flexDirection: "row",
    justifyContent: "space-between",
  },
});

export async function renderInvoicePdf(input: {
  number: string;
  sellerName: string;
  accountName: string;
  state: InvoiceState;
  issueDate: Date;
  dueDate: Date;
  taxRateBps: number;
  subtotal: number;
  tax: number;
  total: number;
  amountPaid: number;
  notes: string | null;
  lines: { id: string; description: string; quantity: number; unitPrice: number; amount: number }[];
  /** The seller's time zone; amounts are in the invoice's own currency. */
  locale: OrganisationLocale;
  currency: string;
}): Promise<Uint8Array> {
  // createElement rather than JSX keeps this file plain TypeScript for the test runner.
  const h = createElement;
  const fmt = formatFor({ ...input.locale, currency: input.currency });
  const money = fmt.money;
  const totalRow = (label: string, value: string) =>
    h(View, { style: styles.totalRow }, h(Text, null, label), h(Text, null, value));
  const owing = input.total - input.amountPaid;
  const doc = h(
    Document,
    { title: `Invoice ${input.number}`, author: input.sellerName, creator: "BalloCRM" },
    h(
      Page,
      { size: "A4", style: styles.page },
      h(Text, { style: styles.brand }, input.sellerName.toUpperCase()),
      h(Text, { style: styles.h1 }, `Invoice ${input.number}`),
      h(
        Text,
        { style: styles.meta },
        `For ${input.accountName} · Issued ${fmt.day(input.issueDate)} · Due ${fmt.day(input.dueDate)} · ${INVOICE_STATE_LABEL[input.state]}`,
      ),
      h(
        View,
        { style: styles.head },
        h(Text, { style: styles.item }, "Item"),
        h(Text, { style: styles.qty }, "Qty"),
        h(Text, { style: styles.money }, "Unit price"),
        h(Text, { style: styles.money }, "Amount"),
      ),
      ...input.lines.map((l) =>
        h(
          View,
          { key: l.id, style: styles.row, wrap: false },
          h(Text, { style: styles.item }, l.description),
          h(Text, { style: styles.qty }, String(l.quantity)),
          h(Text, { style: styles.money }, money(l.unitPrice)),
          h(Text, { style: styles.money }, money(l.amount)),
        ),
      ),
      h(
        View,
        { style: styles.totals, wrap: false },
        totalRow("Subtotal", money(input.subtotal)),
        input.taxRateBps
          ? totalRow(`Tax (${taxRateLabel(input.taxRateBps)})`, money(input.tax))
          : null,
        h(View, { style: styles.grand }, h(Text, null, "Total"), h(Text, null, money(input.total))),
        input.amountPaid ? totalRow("Paid", `-${money(input.amountPaid)}`) : null,
        input.amountPaid ? totalRow("Still owing", money(Math.max(0, owing))) : null,
      ),
      input.notes
        ? h(
            View,
            { style: styles.notes },
            h(Text, { style: styles.h2 }, "Notes"),
            h(Text, null, input.notes),
          )
        : null,
      h(
        View,
        { style: styles.footer, fixed: true },
        h(Text, null, `Invoice ${input.number} · All amounts in ${input.currency}`),
        h(Text, {
          render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
            `Page ${pageNumber} of ${totalPages}`,
        }),
      ),
    ),
  );
  return new Uint8Array(await renderToBuffer(doc));
}
