"use server";

// sectors module - each organisation's own list of sectors (E12-15).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { saveSectors } from "./mutations";
import type { SectorSetting } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Settings, Sectors: saves the whole list. Every screen that shows a sector is refreshed. */
export async function saveSectorsAction(input: unknown): Promise<ActionResult<SectorSetting[]>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await saveSectors(user, input);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
