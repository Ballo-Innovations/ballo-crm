import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { appUrl } from "@/modules/contracts/links";
import { qrPng } from "@/modules/publicpages/poster";
import { pageForPoster } from "@/modules/publicpages/queries";

export const dynamic = "force-dynamic";

/** GET /leads/forms/{id}/qr: the form's QR code as a large PNG, for print or slides. ADMIN. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const page = await pageForPoster(user, (await params).id);
    if (!page) throw new AppError("NOT_FOUND", "That form isn't available.");
    const dataUrl = await qrPng(`${appUrl()}/f/${page.orgSlug}/${page.slug}`, 1200);
    const bytes = Buffer.from(dataUrl.split(",")[1] ?? "", "base64");
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/png",
        "Content-Disposition": `attachment; filename="${page.slug}-qr.png"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
