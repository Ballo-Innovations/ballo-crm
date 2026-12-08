"use server";

// leadgen module - intake link server actions (E13-19). The manager's actions take the session
// user; the public referral takes no sign-in and is rate-limited and honeypotted in handler.ts.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";
import { clientKey } from "@/modules/integrations/email-inbound/service";
import type { EnquiryResult } from "@/modules/pipeline/intake/types";

import { submitReferral } from "./handler";
import { createIntakeLink, setIntakeLinkActive, type CreatedLink } from "./mutations";

export type LinkActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: () => Promise<T>): Promise<LinkActionResult<T>> {
  try {
    const data = await work();
    revalidatePath("/settings");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

async function signedIn() {
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  return user;
}

export async function createIntakeLinkAction(
  input: Record<string, string>,
): Promise<LinkActionResult<CreatedLink>> {
  return run(async () => createIntakeLink(await signedIn(), input));
}

export async function setIntakeLinkActiveAction(
  id: string,
  active: boolean,
): Promise<LinkActionResult<null>> {
  return run(async () => {
    await setIntakeLinkActive(await signedIn(), { id, active });
    return null;
  });
}

/** The public referral form at /link/<token>. */
export async function submitReferralAction(
  token: string,
  input: Record<string, string>,
): Promise<EnquiryResult> {
  try {
    return await submitReferral(input, {
      token: String(token ?? ""),
      clientKey: clientKey(await headers()),
    });
  } catch {
    // Never show a database or config error to the public.
    return { ok: false, code: "INTERNAL", message: "That didn't go through. Try again shortly." };
  }
}
