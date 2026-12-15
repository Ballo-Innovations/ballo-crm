import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { saveConversation } from "@/modules/conversations/mutations";
import { MAX_RECORDING_BYTES } from "@/modules/conversations/service";

export const dynamic = "force-dynamic";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

/**
 * POST /recordings/upload: keeps a call or meeting (E16-05). A multipart form with the record
 * (`type`, `id`), what it was (`kind`, `title`), and a recording (`file`, with `consent`),
 * pasted notes (`notes`), or both. A refused recording answers 400 with the reason in words.
 */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    // Refuse an oversized body before reading it, when the browser says how big it is.
    const length = Number(req.headers.get("content-length") ?? 0);
    if (length > MAX_RECORDING_BYTES + 256 * 1024) {
      throw new AppError(
        "VALIDATION",
        "The recording is too large; recordings can be up to 10 MB.",
      );
    }
    const form = await req.formData().catch(() => {
      throw new AppError("VALIDATION", "Add a recording or paste what was said.");
    });
    const file = form.get("file");
    const saved = await saveConversation(
      user,
      {
        type: text(form, "type"),
        id: text(form, "id"),
        eventId: text(form, "eventId"),
        kind: text(form, "kind"),
        title: text(form, "title"),
        contactId: text(form, "contactId"),
        notes: text(form, "notes"),
        consent: text(form, "consent"),
      },
      file instanceof File && file.size > 0
        ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
        : null,
    );
    return NextResponse.json({ data: saved }, { status: 201 });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
