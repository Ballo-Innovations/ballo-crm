"use server";

// industry module - server actions (E20-07). Settings, Industry & wording.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";

import {
  applyIndustryDraft,
  applyIndustryPack,
  draftIndustryProfile,
  saveIndustrySettings,
} from "./mutations";

async function run<T>(
  work: (user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>) => Promise<T>,
) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    // Every page shows the words: the menu, headers and lists.
    revalidatePath("/", "layout");
    return { ok: true as const, data };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}

export async function saveIndustrySettingsAction(input: unknown) {
  return run((user) => saveIndustrySettings(user, input));
}

export async function applyIndustryPackAction(input: unknown) {
  return run((user) => applyIndustryPack(user, input));
}

/** Drafts only: nothing changes, so no page needs revalidating. */
export async function draftIndustryProfileAction(input: unknown) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true as const, data: await draftIndustryProfile(user, input) };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}

export async function applyIndustryDraftAction(input: unknown) {
  return run((user) => applyIndustryDraft(user, input));
}
