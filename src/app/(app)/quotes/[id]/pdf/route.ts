import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { errorResponse } from "@/lib/validation";
import { renderQuotePdf } from "@/modules/quotes/pdf";
import { getQuoteForPdf, lineView } from "@/modules/quotes/queries";
import { quoteLabel } from "@/modules/quotes/service";

export const dynamic = "force-dynamic";

/** GET /quotes/{id}/pdf: the quote as a PDF (E15-04), for anyone who can see its deal. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const q = await getQuoteForPdf(user, (await params).id);
    if (!q) throw new AppError("NOT_FOUND", "That quote isn't available.");
    const label = quoteLabel(q.number, q.version);
    const bytes = await renderQuotePdf({
      label,
      sellerName: q.organisation.name,
      accountName: q.opportunity.account.name,
      validUntil: q.validUntil,
      createdAt: q.createdAt,
      notes: q.notes,
      listTotal: q.listTotal,
      discountTotal: q.discountTotal,
      setupTotal: q.setupTotal,
      total: q.total,
      lines: q.lines.map(lineView),
      locale: await getOrganisationLocale(user.organisationId),
    });
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Quote ${label}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
