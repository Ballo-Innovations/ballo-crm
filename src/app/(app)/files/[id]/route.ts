import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { readFile } from "@/modules/files/queries";
import { attachmentHeader } from "@/modules/files/service";

export const dynamic = "force-dynamic";

/**
 * GET /files/{id}: a file on a lead, deal or account (E15-06). Only for someone who can open
 * that record; there is no public link. Always a download, served as its allowed type.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const file = await readFile(user, (await params).id);
    return new NextResponse(Buffer.from(file.body), {
      headers: {
        "Content-Type": file.mime,
        "Content-Disposition": attachmentHeader(file.name),
        "Content-Length": String(file.body.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
