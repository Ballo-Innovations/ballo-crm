"use server";

// onboarding module - a new organisation's first-run setup (ADR-005).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { HOME_PATH } from "@/lib/auth-routes";
import { AppError } from "@/lib/errors";
import { isPackKey, matchPack } from "@/modules/industry/service";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { draftLeadProfileFor } from "@/modules/lead-profile/mutations";

import { chatTurn, finishChat } from "./chat-mutations";
import type { ChatState } from "./chat-service";
import { completeOnboarding, draftSetup, skipOnboarding } from "./mutations";
import type { OnboardingDraft } from "./types";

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

/** Step 1: Brutus drafts the setup and the lead profile (E13-45) from the description. */
export async function draftSetupAction(input: {
  industry: string;
  currency?: string;
  timeZone?: string;
  pack?: string;
}) {
  return run<OnboardingDraft>(async (user) => {
    const setup = await draftSetup(user, input);
    // draftSetup has checked the role and the description.
    const leadProfile = await draftLeadProfileFor(user, input.industry.trim());
    const pack =
      setup.setup.profile?.pack ??
      (input.pack && isPackKey(input.pack) ? input.pack : matchPack(input.industry));
    return { ...setup, leadProfile, pack };
  });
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

/** The setup chat: one message from the admin, Brutus's reply and the new state. */
export async function chatTurnAction(input: { text: string }) {
  return run<ChatState>((user) => chatTurn(user, input));
}

/** The setup chat's "Enter": saves everything, then the browser goes to the app. */
export async function finishChatAction() {
  const result = await run(async (user) => {
    await finishChat(user);
    return null;
  });
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  redirect(HOME_PATH);
}
