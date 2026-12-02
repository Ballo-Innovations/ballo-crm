"use server";

// password-reset module - server actions. Public: rate-limited instead of role-checked (as
// sign-up). Inputs are zod-parsed in mutations.ts; the reset itself runs through withAudit.

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { errorResponse } from "@/lib/validation";
import { clientKey } from "@/modules/integrations/email-inbound/service";

import { ResetTokenError, requestPasswordReset, resetPassword } from "./mutations";
import type { ResetTokenState } from "./service";

export type ForgotState = {
  sent?: boolean;
  email?: string;
  error?: string;
  fieldErrors?: { email?: string };
};

export async function forgotPasswordAction(
  _prev: ForgotState,
  form: FormData,
): Promise<ForgotState> {
  const email = String(form.get("email") ?? "");
  try {
    const result = await requestPasswordReset({ email }, { ip: clientKey(await headers()) });
    if (result.status === "rate_limited") {
      const minutes = Math.max(1, Math.ceil(result.retryAfterSeconds / 60));
      return {
        email,
        error: `Too many reset requests. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      };
    }
    return { sent: true, email: email.trim() };
  } catch (err) {
    const { body } = errorResponse(err);
    if (body.error.code === "VALIDATION") {
      return {
        email,
        fieldErrors: { email: body.error.fields?.email ?? "Enter your work email." },
      };
    }
    return { email, error: "Something went wrong. Try again in a moment." };
  }
}

export type ResetState = {
  error?: string;
  /** Set when the link stopped working while the form was open. */
  tokenState?: Exclude<ResetTokenState, "valid">;
  fieldErrors?: { password?: string; confirm?: string };
};

export async function resetPasswordAction(_prev: ResetState, form: FormData): Promise<ResetState> {
  try {
    await resetPassword({
      token: String(form.get("token") ?? ""),
      password: String(form.get("password") ?? ""),
      confirm: String(form.get("confirm") ?? ""),
    });
  } catch (err) {
    if (err instanceof ResetTokenError) return { tokenState: err.state, error: err.message };
    const { body } = errorResponse(err);
    if (body.error.code === "VALIDATION") {
      const f = body.error.fields ?? {};
      return { fieldErrors: { password: f.password, confirm: f.confirm } };
    }
    return { error: "Something went wrong. Try again in a moment." };
  }
  redirect("/login?reset=done");
}
