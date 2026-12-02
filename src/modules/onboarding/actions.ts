"use server";

// onboarding module - a new organisation's first-run setup (ADR-005).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { HOME_PATH } from "@/lib/auth-routes";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { completeOnboarding, draftSetup, skipOnboarding } from "./mutations";
import type { SetupDraft } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function draftSetupAction(input: { industry: string }) {
  return run<SetupDraft>((user) => draftSetup(user, input));
}

/** Saves the confirmed setup; on success the browser goes to the app. */
export async function completeOnboardingAction(setup: unknown) {
  const result = await run(async (user) => {
    await completeOnboarding(user, setup);
    return null;
  });
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  redirect(HOME_PATH);
}

export async function skipOnboardingAction() {
  const result = await run(async (user) => {
    await skipOnboarding(user);
    return null;
  });
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  redirect(HOME_PATH);
}
