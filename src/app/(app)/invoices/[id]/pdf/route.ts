import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { errorResponse } from "@/lib/validation";
import { renderInvoicePdf } from "@/modules/invoices/pdf";
import { getInvoice } from "@/modules/invoices/queries";

export const dynamic = "force-dynamic";

/** GET /invoices/{id}/pdf: the invoice as a PDF (E21-16), for anyone who can see its account. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const invoice = await getInvoice(user, (await params).id);
    if (!invoice) throw new AppError("NOT_FOUND", "That invoice isn't available.");
    const bytes = await renderInvoicePdf({
      number: invoice.number,
      sellerName: invoice.sellerName,
      accountName: invoice.account.name,
      state: invoice.state,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      taxRateBps: invoice.taxRateBps,
      subtotal: invoice.subtotal,
      tax: invoice.tax,
      total: invoice.total,
      amountPaid: invoice.amountPaid,
      notes: invoice.notes,
      lines: invoice.lines,
      locale: await getOrganisationLocale(user.organisationId),
      currency: invoice.currency,
    });
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Invoice ${invoice.number}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
