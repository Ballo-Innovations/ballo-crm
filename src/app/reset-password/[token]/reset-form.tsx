"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { ArrowRight, Eye, EyeOff } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { resetPasswordAction, type ResetState } from "@/modules/password-reset/actions";

import { LineField } from "../../login/login-form";

export function ResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<ResetState, FormData>(resetPasswordAction, {});
  const [show, setShow] = useState(false);

  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="token" value={token} />
      <p className="text-mute -mt-3 text-sm leading-relaxed">
        Choose a new password of at least 10 characters. You&apos;ll use it to sign in to every
        organisation you belong to.
      </p>
      {state.error && (
        <div
          role="alert"
          className="bg-danger/10 text-danger rounded-2xl px-4 py-3 text-sm font-medium"
        >
          {state.error}
          {state.tokenState && (
            <>
              {" "}
              <Link href="/forgot-password" className="text-ink underline underline-offset-4">
                Request a new link
              </Link>
            </>
          )}
        </div>
      )}
      <LineField
        label="New password"
        name="password"
        type={show ? "text" : "password"}
        autoComplete="new-password"
        placeholder="At least 10 characters"
        error={state.fieldErrors?.password}
        autoFocus
        required
        trailing={
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="text-mute hover:text-ink hover:bg-soft -mr-2 grid size-9 place-items-center rounded-full transition-colors"
          >
            {show ? (
              <EyeOff className="size-[18px]" aria-hidden />
            ) : (
              <Eye className="size-[18px]" aria-hidden />
            )}
            <span className="sr-only">{show ? "Hide password" : "Show password"}</span>
          </button>
        }
      />
      <LineField
        label="Confirm new password"
        name="confirm"
        type={show ? "text" : "password"}
        autoComplete="new-password"
        placeholder="Type it again"
        error={state.fieldErrors?.confirm}
        required
      />
      <AppButton
        type="submit"
        size="lg"
        icon={ArrowRight}
        loading={pending}
        className="mt-2 w-full"
      >
        {pending ? "Saving…" : "Set new password"}
      </AppButton>
    </form>
  );
}
