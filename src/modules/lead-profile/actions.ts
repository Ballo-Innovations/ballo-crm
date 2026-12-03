"use server";

// lead-profile module - server actions: the session user -> the checked, validated, audited
// write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { saveLeadProfile } from "./mutations";
import { profileReady } from "./service";
import type { LeadProfile } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Settings, Lead profile: saves a person's own entries (origin MANUAL). */
export async function saveLeadProfileAction(
  input: unknown,
): Promise<ActionResult<{ profile: LeadProfile; ready: boolean }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const profile = await saveLeadProfile(user, input, "MANUAL");
    revalidatePath("/settings");
    return { ok: true, data: { profile, ready: profileReady(profile) } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
