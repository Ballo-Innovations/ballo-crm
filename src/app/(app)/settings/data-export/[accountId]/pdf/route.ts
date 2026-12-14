import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { errorResponse } from "@/lib/validation";
import { exportAccount } from "@/modules/cims/mutations";
import { renderDataExportPdf } from "@/modules/privacy/export-pdf";

export const dynamic = "force-dynamic";

/**
 * GET /settings/data-export/{accountId}/pdf (E21-22): an account's data as a PDF a person can
 * read. ADMIN only (`exportAccount` checks), and audited as an EXPORT like the JSON one.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const { accountId } = await params;
    const data = await exportAccount(user, accountId);
    const owner = await tenantDb(user.organisationId).account.findFirst({
      where: { id: accountId },
      select: { organisation: { select: { name: true } } },
    });
    const accountName = String(data.account.name ?? "this record");
    const bytes = await renderDataExportPdf({
      organisationName: owner?.organisation.name ?? "BalloCRM",
      accountName,
      exportedAt: new Date(data.exportedAt),
      data,
      locale: await getOrganisationLocale(user.organisationId),
    });
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Data export ${accountName.replace(/[^\w -]+/g, "")}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
