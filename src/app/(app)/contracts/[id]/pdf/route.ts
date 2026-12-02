import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { contractFiles } from "@/modules/contracts/queries";
import { objectStore } from "@/modules/contracts/storage";

export const dynamic = "force-dynamic";

/**
 * GET /contracts/{id}/pdf: the contract's PDF from storage (TC-61). `?signed=1` returns the
 * stamped copy. Anyone who can see the contract's account may download it.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const c = await contractFiles(user, (await params).id);
    if (!c) throw new AppError("NOT_FOUND", "That contract isn't available.");
    const signed = new URL(req.url).searchParams.get("signed") === "1";
    const key = signed ? c.signedPdfKey : c.pdfKey;
    if (!key) {
      throw new AppError(
        "NOT_FOUND",
        signed ? "Nobody has signed it yet." : "Generate the PDF first.",
      );
    }
    const bytes = await objectStore.get(key);
    const name = `${c.title.replace(/[^\w .-]+/g, "").trim() || "contract"}${signed ? " (signed)" : ""}.pdf`;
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
