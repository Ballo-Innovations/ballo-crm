import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { uploadFile } from "@/modules/files/mutations";
import { MAX_FILE_BYTES } from "@/modules/files/service";

export const dynamic = "force-dynamic";

/**
 * POST /files/upload: stores one file on a lead, deal or account (E15-06). A multipart form
 * with `type`, `id` and `file`. A refused file answers 400 with the reason in words.
 */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    // Refuse an oversized body before reading it, when the browser says how big it is.
    const length = Number(req.headers.get("content-length") ?? 0);
    if (length > MAX_FILE_BYTES + 64 * 1024) {
      throw new AppError("VALIDATION", "The file is too large; files can be up to 10 MB.");
    }
    const form = await req.formData().catch(() => {
      throw new AppError("VALIDATION", "Pick a file to upload.");
    });
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION", "Pick a file to upload.");
    const saved = await uploadFile(
      user,
      { type: form.get("type"), id: form.get("id") },
      {
        name: file.name,
        type: file.type,
        size: file.size,
        bytes: new Uint8Array(await file.arrayBuffer()),
      },
    );
    return NextResponse.json({ data: saved }, { status: 201 });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
