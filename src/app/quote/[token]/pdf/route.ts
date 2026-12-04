import { NextResponse } from "next/server";

import { openPublicQuote } from "@/modules/quotes/mutations";
import { renderQuotePdf } from "@/modules/quotes/pdf";

export const dynamic = "force-dynamic";

/** GET /quote/{token}/pdf: the buyer's copy of the quote (E15-04). The token is the key. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const view = await openPublicQuote((await params).token);
  if (view.state === "unavailable") {
    return new NextResponse("This quote isn't available.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const bytes = await renderQuotePdf({
    label: view.label,
    sellerName: view.sellerName,
    accountName: view.accountName,
    validUntil: new Date(view.validUntil),
    createdAt: new Date(view.issuedAt),
    notes: view.notes || null,
    listTotal: view.listTotal,
    discountTotal: view.discountTotal,
    setupTotal: view.setupTotal,
    total: view.total,
    lines: view.lines,
    locale: { currency: view.currency, timeZone: view.timeZone },
  });
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="Quote ${view.label}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
