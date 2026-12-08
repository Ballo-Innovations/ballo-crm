import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { appUrl } from "@/modules/contracts/links";
import { renderFormPoster } from "@/modules/publicpages/poster";
import { pageForPoster } from "@/modules/publicpages/queries";

export const dynamic = "force-dynamic";

/** GET /leads/forms/{id}/poster: the form's A4 poster with its QR code, as a PDF. ADMIN. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const page = await pageForPoster(user, (await params).id);
    if (!page) throw new AppError("NOT_FOUND", "That form isn't available.");
    const bytes = await renderFormPoster({
      organisation: page.organisation,
      title: page.title,
      intro: page.intro,
      url: `${appUrl()}/f/${page.orgSlug}/${page.slug}`,
    });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${page.slug}-poster.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
