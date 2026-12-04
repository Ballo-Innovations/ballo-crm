import "server-only";

import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { createElement } from "react";

import { formatFor, type OrganisationLocale } from "@/lib/format";

import type { QuoteLineView } from "./types";

// quotes module - the quote PDF (E15-04, @react-pdf/renderer). Plain Helvetica, black on white,
// like the contract PDF and the app.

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
  term: { width: 52, textAlign: "right" },
  money: { width: 84, textAlign: "right" },
  small: { fontSize: 8.5, color: MUTE },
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

export async function renderQuotePdf(input: {
  label: string;
  sellerName: string;
  accountName: string;
  validUntil: Date;
  createdAt: Date;
  notes: string | null;
  listTotal: number;
  discountTotal: number;
  setupTotal: number;
  total: number;
  lines: QuoteLineView[];
  /** The seller's currency and time zone (E12-16). */
  locale: OrganisationLocale;
}): Promise<Uint8Array> {
  // createElement rather than JSX keeps this file plain TypeScript for the test runner.
  const h = createElement;
  const fmt = formatFor(input.locale);
  const money = fmt.money;
  const lines = input.lines.map((l) =>
    h(
      View,
      { key: l.id, style: styles.row, wrap: false },
      h(
        View,
        { style: styles.item },
        h(Text, null, l.description),
        ...[
          ...l.applied.map((r) => `${r.label}: -${money(r.amount)}`),
          l.manualDiscount ? `Discount: -${money(l.manualDiscount)}` : "",
          l.setupFee ? `One-off setup: ${money(l.setupFee)}` : "",
        ]
          .filter(Boolean)
          .map((t, i) => h(Text, { key: i, style: styles.small }, t)),
      ),
      h(Text, { style: styles.qty }, String(l.quantity)),
      h(Text, { style: styles.term }, `${l.termMonths} mo`),
      h(Text, { style: styles.money }, money(l.listTotal)),
      h(Text, { style: styles.money }, money(l.total)),
    ),
  );
  const totalRow = (label: string, value: string) =>
    h(View, { style: styles.totalRow }, h(Text, null, label), h(Text, null, value));
  const doc = h(
    Document,
    { title: `Quote ${input.label}`, author: input.sellerName, creator: "BalloCRM" },
    h(
      Page,
      { size: "A4", style: styles.page },
      h(Text, { style: styles.brand }, input.sellerName.toUpperCase()),
      h(Text, { style: styles.h1 }, `Quote ${input.label}`),
      h(
        Text,
        { style: styles.meta },
        `For ${input.accountName} · Issued ${fmt.date(input.createdAt)} · Valid until ${fmt.day(input.validUntil)}`,
      ),
      h(
        View,
        { style: styles.head },
        h(Text, { style: styles.item }, "Item"),
        h(Text, { style: styles.qty }, "Qty"),
        h(Text, { style: styles.term }, "Term"),
        h(Text, { style: styles.money }, "List"),
        h(Text, { style: styles.money }, "Total"),
      ),
      ...lines,
      h(
        View,
        { style: styles.totals, wrap: false },
        totalRow("List price", money(input.listTotal)),
        input.discountTotal ? totalRow("Discounts", `-${money(input.discountTotal)}`) : null,
        input.setupTotal ? totalRow("One-off setup", money(input.setupTotal)) : null,
        h(View, { style: styles.grand }, h(Text, null, "Total"), h(Text, null, money(input.total))),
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
        h(Text, null, `Quote ${input.label} · All amounts in Zambian kwacha`),
        h(Text, {
          render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
            `Page ${pageNumber} of ${totalPages}`,
        }),
      ),
    ),
  );
  return new Uint8Array(await renderToBuffer(doc));
}
