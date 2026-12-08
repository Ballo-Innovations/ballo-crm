"use server";

// leadimport module - server actions for Lead capture, Imports: the session user -> the checked,
// audited read of a dropped file, and the send of the people picked from it to Suggested.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { readImport, sendImport } from "./mutations";
import { listRecentImports } from "./queries";
import type { ImportRead, ImportSent, RecentImport } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Reads the file in the form's `file` field (CSV, PDF, JPG, PNG or WebP, up to 10 MB). */
export async function readImportAction(form: FormData): Promise<ActionResult<ImportRead>> {
  try {
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION", "Choose a file to import.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const data = await readImport(await getSessionUser(), {
      name: file.name,
      type: file.type,
      bytes,
    });
    revalidatePath("/leads");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Sends the picked people ({ importId, keys }) to Suggested. */
export async function sendImportAction(input: unknown): Promise<ActionResult<ImportSent>> {
  try {
    const data = await sendImport(await getSessionUser(), input);
    revalidatePath("/leads");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function listRecentImportsAction(): Promise<ActionResult<RecentImport[]>> {
  try {
    return { ok: true, data: await listRecentImports(await getSessionUser()) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
