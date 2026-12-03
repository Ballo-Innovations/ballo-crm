import { NextResponse } from "next/server";

import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { signedFileForToken } from "@/modules/contracts/queries";
import { objectStore } from "@/modules/contracts/storage";

export const dynamic = "force-dynamic";

/**
 * GET /sign/{token}/pdf: a signer's copy of the signed contract, once everyone has signed. The
 * link from the "signed copy" email; the signer's own token is the authority, as on the page.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const file = await signedFileForToken((await params).token);
    if (!file) throw new AppError("NOT_FOUND", "The signed copy isn't available for this link.");
    const bytes = await objectStore.get(file.key);
    const name = `${file.title.replace(/[^\w .-]+/g, "").trim() || "contract"} (signed).pdf`;
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
