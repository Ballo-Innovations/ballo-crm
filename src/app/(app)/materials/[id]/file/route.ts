import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { attachmentHeader } from "@/modules/files/service";
import { readMaterial } from "@/modules/materials/queries";
import { downloadName } from "@/modules/materials/service";

export const dynamic = "force-dynamic";

/** GET /materials/{id}/file: a library item for a signed-in member (E15-09). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const m = await readMaterial(user, (await params).id);
    return new NextResponse(Buffer.from(m.body), {
      headers: {
        "Content-Type": m.mime,
        "Content-Disposition": attachmentHeader(downloadName(m.title, m.mime)),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
