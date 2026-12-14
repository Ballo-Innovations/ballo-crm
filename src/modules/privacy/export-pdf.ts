import "server-only";

import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { createElement } from "react";

import { formatFor, type OrganisationLocale } from "@/lib/format";

// privacy module - a person's data as a PDF they can read (E21-22, @react-pdf/renderer). The
// JSON export is the complete, machine-readable copy; this is the same data in plain words.
// Plain Helvetica, black on white, like the other PDFs.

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
  meta: { color: MUTE, marginBottom: 14 },
  h2: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
    marginTop: 16,
    marginBottom: 6,
    paddingBottom: 3,
    borderBottomWidth: 1,
    borderBottomColor: INK,
  },
  item: { borderBottomWidth: 1, borderBottomColor: RULE, paddingVertical: 5 },
  line: { flexDirection: "row" },
  key: { width: 130, color: MUTE },
  value: { flex: 1 },
  none: { color: MUTE },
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

/** The fields a reader does not need: internal ids, bookkeeping and nested rows. */
const SKIP = /(^id$|Id$|^organisationId$|^customFields$|^updatedAt$|^token$|Key$|^position$)/;

/** "consentMarketing" -> "Consent marketing". */
export function fieldLabel(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The fields of one exported row a person can read: plain values only, in the row's own order,
 * without ids and empty values. Amounts in minor units are shown in the main unit.
 */
export function readableFields(
  row: Record<string, unknown>,
  fmt: { day: (d: Date) => string; money: (minor: number) => string },
  moneyKeys: readonly string[] = [],
): [string, string][] {
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(row)) {
    if (SKIP.test(key) || value === null || value === undefined || value === "") continue;
    if (value instanceof Date) out.push([fieldLabel(key), fmt.day(value)]);
    else if (typeof value === "boolean") out.push([fieldLabel(key), value ? "Yes" : "No"]);
    else if (typeof value === "number") {
      out.push([fieldLabel(key), moneyKeys.includes(key) ? fmt.money(value) : String(value)]);
    } else if (typeof value === "string") out.push([fieldLabel(key), value]);
  }
  return out;
}

const MONEY = [
  "amount",
  "annualValue",
  "subtotal",
  "tax",
  "total",
  "amountPaid",
  "listTotal",
  "discountTotal",
];

export type DataExportSections = {
  account: Record<string, unknown>;
  contacts: Record<string, unknown>[];
  opportunities: Record<string, unknown>[];
  contracts: Record<string, unknown>[];
  leads: Record<string, unknown>[];
  files: Record<string, unknown>[];
  pledges: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  invoices: Record<string, unknown>[];
};

export async function renderDataExportPdf(input: {
  organisationName: string;
  accountName: string;
  exportedAt: Date;
  data: DataExportSections;
  locale: OrganisationLocale;
}): Promise<Uint8Array> {
  // createElement rather than JSX keeps this file plain TypeScript for the test runner.
  const h = createElement;
  const f = formatFor(input.locale);
  const fmt = { day: (d: Date) => f.day(d, { year: true }), money: f.money };

  const item = (row: Record<string, unknown>, key: number) => {
    const fields = readableFields(row, fmt, MONEY);
    if (!fields.length) return null;
    return h(
      View,
      { key, style: styles.item, wrap: false },
      ...fields.map(([k, v], i) =>
        h(
          View,
          { key: i, style: styles.line },
          h(Text, { style: styles.key }, k),
          h(Text, { style: styles.value }, v.length > 600 ? `${v.slice(0, 600)}...` : v),
        ),
      ),
    );
  };
  const section = (title: string, rows: Record<string, unknown>[]) => [
    h(Text, { key: `${title}-h`, style: styles.h2 }, `${title} (${rows.length})`),
    rows.length
      ? rows.map(item)
      : h(Text, { key: `${title}-none`, style: styles.none }, "Nothing held."),
  ];

  const d = input.data;
  const doc = h(
    Document,
    {
      title: `Data held about ${input.accountName}`,
      author: input.organisationName,
      creator: "BalloCRM",
    },
    h(
      Page,
      { size: "A4", style: styles.page },
      h(Text, { style: styles.brand }, input.organisationName.toUpperCase()),
      h(Text, { style: styles.h1 }, `Data held about ${input.accountName}`),
      h(
        Text,
        { style: styles.meta },
        `Prepared ${fmt.day(input.exportedAt)} by ${input.organisationName}, in answer to a data protection request.`,
      ),
      h(Text, { style: styles.h2 }, "The record"),
      item(d.account, 0),
      ...section("People", d.contacts),
      ...section("Deals", d.opportunities),
      ...section("Contracts", d.contracts),
      ...section("Pledges and recurring payments", d.pledges),
      ...section("Payments", d.payments),
      ...section("Invoices", d.invoices),
      ...section("Leads and enquiries", d.leads),
      ...section("Files", d.files),
      h(
        View,
        { style: styles.footer, fixed: true },
        h(Text, null, `Data held about ${input.accountName}`),
        h(Text, {
          render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
            `Page ${pageNumber} of ${totalPages}`,
        }),
      ),
    ),
  );
  return new Uint8Array(await renderToBuffer(doc));
}
