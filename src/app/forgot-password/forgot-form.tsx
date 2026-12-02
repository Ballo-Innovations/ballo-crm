"use client";

import { useActionState } from "react";
import Link from "next/link";
import { ArrowRight, MailCheck } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { forgotPasswordAction, type ForgotState } from "@/modules/password-reset/actions";

import { LineField } from "../login/login-form";

export function ForgotForm() {
  const [state, action, pending] = useActionState<ForgotState, FormData>(forgotPasswordAction, {});

  if (state.sent) {
    return (
      <div className="flex flex-col gap-5">
        <div
          role="status"
          className="bg-soft flex gap-3 rounded-2xl px-4 py-4 text-sm leading-relaxed"
        >
          <MailCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            If <strong className="break-all">{state.email}</strong> has a BalloCRM account,
            we&apos;ve sent it a link to reset the password. The link works once and expires in 30
            minutes. Check your spam folder if it hasn&apos;t arrived in a few minutes.
          </p>
        </div>
        <Link
          href="/login"
          className="bg-ink text-shell flex h-12 items-center justify-center rounded-full text-[15px] font-semibold transition-opacity hover:opacity-90"
        >
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <p className="text-mute -mt-3 text-sm leading-relaxed">
        Enter the email you sign in with and we&apos;ll send you a link to choose a new password.
      </p>
      {state.error && (
        <p
          role="alert"
          className="bg-danger/10 text-danger rounded-2xl px-4 py-3 text-sm font-medium"
        >
          {state.error}
        </p>
      )}
      <LineField
        label="Work email"
        name="email"
        type="email"
        autoComplete="username"
        placeholder="you@company.co.zm"
        defaultValue={state.email}
        error={state.fieldErrors?.email}
        autoFocus
        required
      />
      <AppButton
        type="submit"
        size="lg"
        icon={ArrowRight}
        loading={pending}
        className="mt-2 w-full"
      >
        {pending ? "Sending…" : "Send reset link"}
      </AppButton>
    </form>
  );
}
