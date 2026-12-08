import "server-only";

import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import QRCode from "qrcode";
import { createElement } from "react";

// publicpages module - a form's printable poster (A4, @react-pdf/renderer): the form's title,
// what it is for, a large QR code and the address for anyone who would rather type it.

const INK = "#141412";
const MUTE = "#6f6b62";

const styles = StyleSheet.create({
  page: {
    padding: 56,
    fontFamily: "Helvetica",
    color: INK,
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
  },
  brand: { fontSize: 12, color: MUTE, letterSpacing: 2, marginBottom: 28 },
  title: { fontSize: 34, fontFamily: "Helvetica-Bold", marginBottom: 12, lineHeight: 1.15 },
  intro: { fontSize: 14, color: MUTE, marginBottom: 32, maxWidth: 420, lineHeight: 1.45 },
  qrBox: { borderWidth: 2, borderColor: INK, borderRadius: 18, padding: 18, marginBottom: 22 },
  qr: { width: 300, height: 300 },
  scan: { fontSize: 18, fontFamily: "Helvetica-Bold", marginBottom: 8 },
  url: { fontSize: 11, color: MUTE },
});

export type PosterInput = {
  organisation: string;
  title: string;
  intro: string | null;
  url: string;
};

/** The QR code as a PNG data URL, large enough to print sharply. */
export function qrPng(url: string, width = 900): Promise<string> {
  return QRCode.toDataURL(url, { width, margin: 1, errorCorrectionLevel: "M" });
}

/** The poster as PDF bytes. */
export async function renderFormPoster(p: PosterInput): Promise<Buffer> {
  const png = await qrPng(p.url);
  const doc = createElement(
    Document,
    { title: p.title, author: p.organisation },
    createElement(
      Page,
      { size: "A4", style: styles.page },
      createElement(Text, { style: styles.brand }, p.organisation.toUpperCase()),
      createElement(Text, { style: styles.title }, p.title),
      p.intro ? createElement(Text, { style: styles.intro }, p.intro) : null,
      createElement(
        View,
        { style: styles.qrBox },
        createElement(Image, { src: png, style: styles.qr }),
      ),
      createElement(Text, { style: styles.scan }, "Scan with your phone camera"),
      createElement(Text, { style: styles.url }, p.url),
    ),
  );
  return renderToBuffer(doc);
}
