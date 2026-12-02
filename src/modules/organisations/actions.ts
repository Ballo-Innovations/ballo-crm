"use server";

// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Server actions. Sign-up is public: it is rate-limited per caller instead of role-checked.

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";

import { signIn, updateSession } from "@/auth";
import { getSessionUser } from "@/lib/auth";
import { HOME_PATH } from "@/lib/auth-routes";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { clientKey, createRateLimiter } from "@/modules/integrations/email-inbound/service";

import { createOrganisation, signUp } from "./mutations";
import { listMyOrganisations } from "./queries";

export type SignUpState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  values?: { name: string; email: string; company: string };
};

/**
 * 20 sign-up attempts an hour per caller; per process, in memory (as the webhooks and the public
 * form). Generous on purpose: a whole office shares one address, and a mistyped form counts.
 */
const signupLimiter = createRateLimiter({ limit: 20, windowMs: 60 * 60_000 });

const ONBOARDING_PATH = "/onboarding";

/** Creates the person and their organisation, signs them in and sends them to onboarding. */
export async function signUpAction(_prev: SignUpState, form: FormData): Promise<SignUpState> {
  const field = (name: string) => String(form.get(name) ?? "");
  const values = { name: field("name"), email: field("email"), company: field("company") };
  const password = field("password");

  if (!signupLimiter.hit(clientKey(await headers())).ok) {
    return { values, error: "Too many sign-ups from here. Try again in a little while." };
  }
  try {
    await signUp({ ...values, password, plan: field("plan") || undefined });
  } catch (err) {
    const { body } = errorResponse(err);
    return { values, error: body.error.message, fieldErrors: body.error.fields };
  }

  try {
    await signIn("credentials", {
      email: values.email,
      password,
      redirectTo: ONBOARDING_PATH,
    });
    return {};
  } catch (error) {
    // A successful sign-in throws Next's redirect, which must propagate.
    if (error instanceof AuthError) {
      return { values, error: "Your account is ready. Sign in to continue." };
    }
    throw error;
  }
}

/**
 * Moves the session to another organisation the person belongs to. The membership is checked
 * again where the session is rewritten (src/auth.ts), so this cannot open one they are not in.
 */
export async function switchOrganisationAction(organisationId: string): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  const mine = await listMyOrganisations(user);
  if (!mine.some((o) => o.id === organisationId)) {
    throw new AppError("NOT_FOUND", "That organisation isn't available.");
  }
  await updateSession({ organisationId } as Parameters<typeof updateSession>[0]);
  redirect(HOME_PATH);
}

export type NewOrganisationState = { error?: string; fieldErrors?: Record<string, string> };

/** A signed-in person sets up another organisation, moves into it and starts its onboarding. */
export async function createOrganisationAction(
  _prev: NewOrganisationState,
  form: FormData,
): Promise<NewOrganisationState> {
  let organisationId: string;
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    organisationId = (
      await createOrganisation(user, { company: String(form.get("company") ?? "") })
    ).id;
  } catch (err) {
    const { body } = errorResponse(err);
    return { error: body.error.message, fieldErrors: body.error.fields };
  }
  await updateSession({ organisationId } as Parameters<typeof updateSession>[0]);
  redirect(ONBOARDING_PATH);
}
