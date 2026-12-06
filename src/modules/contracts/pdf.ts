import "server-only";

import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createElement } from "react";

import { DEFAULT_TIME_ZONE, formatDateTime } from "@/lib/dates";

import { markdownBlocks } from "./service";

// contracts module - the contract PDF (E7-03, @react-pdf/renderer) and the signature stamp
// (E7-05, pdf-lib). Plain Helvetica, black on white, like the app.

const styles = StyleSheet.create({
  page: {
    paddingTop: 56,
    paddingBottom: 64,
    paddingHorizontal: 56,
    fontSize: 10.5,
    lineHeight: 1.5,
    fontFamily: "Helvetica",
    color: "#141412",
  },
  brand: { fontSize: 9, color: "#6f6b62", marginBottom: 18, letterSpacing: 1 },
  h1: { fontSize: 20, fontFamily: "Helvetica-Bold", marginBottom: 12 },
  h2: { fontSize: 12.5, fontFamily: "Helvetica-Bold", marginTop: 14, marginBottom: 4 },
  p: { marginBottom: 6 },
  li: { flexDirection: "row", marginBottom: 3, paddingLeft: 6 },
  bullet: { width: 12 },
  hr: { borderBottomWidth: 1, borderBottomColor: "#e7e4dc", marginVertical: 10 },
  footer: {
    position: "absolute",
    bottom: 28,
    left: 56,
    right: 56,
    fontSize: 8,
    color: "#6f6b62",
    flexDirection: "row",
    justifyContent: "space-between",
  },
});

/** Renders the merged contract text (markdown) to a PDF. */
export async function renderContractPdf(input: {
  title: string;
  text: string;
  reference: string;
  /** The organisation issuing it, printed at the top (E20-10). */
  issuer: string;
}): Promise<Uint8Array> {
  const blocks = markdownBlocks(input.text);
  // createElement rather than JSX keeps this file plain TypeScript for the test runner.
  const h = createElement;
  const body = blocks.map((b, i) =>
    b.kind === "hr"
      ? h(View, { key: i, style: styles.hr })
      : b.kind === "li"
        ? h(
            View,
            { key: i, style: styles.li, wrap: false },
            h(Text, { style: styles.bullet }, "-"),
            h(Text, { style: { flex: 1 } }, b.text),
          )
        : h(Text, { key: i, style: styles[b.kind] }, b.text),
  );
  const doc = h(
    Document,
    { title: input.title, author: input.issuer, creator: "BalloCRM" },
    h(
      Page,
      { size: "A4", style: styles.page },
      h(Text, { style: styles.brand }, input.issuer.toUpperCase()),
      ...body,
      h(
        View,
        { style: styles.footer, fixed: true },
        h(Text, null, input.reference),
        h(Text, {
          render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
            `Page ${pageNumber} of ${totalPages}`,
        }),
      ),
    ),
  );
  return new Uint8Array(await renderToBuffer(doc));
}

const SLOT_HEIGHT = 150;
const MARGIN = 56;

/**
 * Stamps one signature into the PDF: on a "Signatures" page at the end (added by the first
 * signer), in the signer's slot by order, with the image, name, email, time and IP.
 */
export async function stampSignature(
  pdf: Uint8Array,
  input: {
    png: Uint8Array;
    name: string;
    email: string;
    signedAt: Date;
    /** The organisation's time zone (E12-16): the time is printed in it, with its name. */
    timeZone?: string;
    ip: string | null;
    order: number;
    firstSignature: boolean;
  },
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.08, 0.08, 0.07);
  const mute = rgb(0.43, 0.42, 0.38);

  let page = doc.getPage(doc.getPageCount() - 1);
  if (input.firstSignature) {
    page = doc.addPage([595.28, 841.89]);
    page.drawText("Signatures", {
      x: MARGIN,
      y: page.getHeight() - MARGIN - 20,
      size: 20,
      font: bold,
      color: ink,
    });
    page.drawText(
      "Signed electronically through BalloCRM. Each signature below records who signed, when and from where.",
      {
        x: MARGIN,
        y: page.getHeight() - MARGIN - 42,
        size: 9,
        font: regular,
        color: mute,
      },
    );
  }
  const top = page.getHeight() - MARGIN - 70 - (input.order - 1) * SLOT_HEIGHT;
  const image = await doc.embedPng(input.png);
  const scaled = image.scaleToFit(220, 80);
  page.drawImage(image, {
    x: MARGIN,
    y: top - scaled.height,
    width: scaled.width,
    height: scaled.height,
  });
  page.drawLine({
    start: { x: MARGIN, y: top - 86 },
    end: { x: MARGIN + 260, y: top - 86 },
    thickness: 0.8,
    color: mute,
  });
  page.drawText(input.name, { x: MARGIN, y: top - 102, size: 11, font: bold, color: ink });
  const meta = [
    input.email,
    `${formatDateTime(input.signedAt, { timeZone: input.timeZone ?? DEFAULT_TIME_ZONE, homeZone: input.timeZone ?? DEFAULT_TIME_ZONE })} (${input.timeZone ?? DEFAULT_TIME_ZONE})`,
    input.ip ? `IP ${input.ip}` : null,
  ]
    .filter(Boolean)
    .join("  ·  ");
  page.drawText(meta.replace(/·/g, "-"), {
    x: MARGIN,
    y: top - 116,
    size: 9,
    font: regular,
    color: mute,
  });
  return doc.save();
}
