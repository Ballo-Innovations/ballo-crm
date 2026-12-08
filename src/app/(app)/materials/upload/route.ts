import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { MAX_FILE_BYTES } from "@/modules/files/service";
import { uploadMaterial } from "@/modules/materials/mutations";

export const dynamic = "force-dynamic";

/**
 * POST /materials/upload: adds proof material (E15-09). A multipart form with title, kind,
 * sector, productCodes and roles (comma-separated) and file. ADMIN, MANAGER and MARKETING.
 */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 64 * 1024) {
      throw new AppError("VALIDATION", "The file is too large; files can be up to 10 MB.");
    }
    const form = await req.formData().catch(() => {
      throw new AppError("VALIDATION", "Pick a file to upload.");
    });
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new AppError("VALIDATION", "Pick a file to upload.", {
        file: "Pick a file to upload.",
      });
    }
    const text = (k: string) => String(form.get(k) ?? "");
    const saved = await uploadMaterial(
      user,
      {
        title: text("title"),
        kind: text("kind"),
        sector: text("sector"),
        productCodes: text("productCodes")
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean),
        roles: text("roles")
          .split(",")
          .map((r) => r.trim())
          .filter(Boolean),
      },
      { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) },
    );
    return NextResponse.json({ data: saved }, { status: 201 });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
