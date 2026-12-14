import { NextResponse } from "next/server";

import { getOrganisationLocale } from "@/lib/organisation";
import { renderInvoicePdf } from "@/modules/invoices/pdf";
import { getInvoiceForPortal } from "@/modules/invoices/queries";
import { portalInvoiceId } from "@/modules/portal/mutations";

export const dynamic = "force-dynamic";

/**
 * GET /portal/{token}/invoice/{id}/pdf (E21-17): one of the customer's own invoices as a PDF.
 * No session: the token is the key, and only a sent or paid invoice of the link's account is
 * served. Anything else reads as not found.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ token: string; id: string }> },
) {
  const { token, id } = await params;
  const found = await portalInvoiceId(token, id);
  const invoice = found ? await getInvoiceForPortal(found.organisationId, found.invoiceId) : null;
  if (!found || !invoice) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "That invoice isn't available." } },
      { status: 404 },
    );
  }
  const bytes = await renderInvoicePdf({
    ...invoice,
    locale: await getOrganisationLocale(found.organisationId),
  });
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="Invoice ${invoice.number}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
