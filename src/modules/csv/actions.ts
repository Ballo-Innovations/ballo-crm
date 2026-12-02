"use server";

// csv module - server actions: the session user -> the checked, validated, audited import.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { importLeads, previewLeadImport } from "./mutations";
import type { LeadImportPreview, LeadImportResult } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

export async function previewLeadImportAction(
  csv: string,
): Promise<ActionResult<LeadImportPreview>> {
  try {
    return { ok: true, data: await previewLeadImport(await getSessionUser(), { csv }) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function importLeadsAction(csv: string): Promise<ActionResult<LeadImportResult>> {
  try {
    const data = await importLeads(await getSessionUser(), { csv });
    revalidatePath("/leads");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
