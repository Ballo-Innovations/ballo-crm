"use client";

import { useActionState, useId, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp, CheckCircle2, Eye, EyeOff, Info } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";

import { signInAction, type SignInState } from "./actions";

export function LoginForm({
  callbackUrl,
  passwordChanged = false,
}: {
  callbackUrl: string;
  passwordChanged?: boolean;
}) {
  const [state, action, pending] = useActionState<SignInState, FormData>(signInAction, {});
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  const trackCapsLock = (e: React.KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(e.getModifierState("CapsLock"));

  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      {passwordChanged && !state.error && (
        <p
          role="status"
          className="bg-soft flex gap-2 rounded-2xl px-4 py-3 text-sm leading-relaxed font-medium"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          Password changed. Sign in with your new password.
        </p>
      )}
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
      <LineField
        label="Password"
        name="password"
        type={showPassword ? "text" : "password"}
        autoComplete="current-password"
        placeholder="Your password"
        error={state.fieldErrors?.password}
        onKeyDown={trackCapsLock}
        onKeyUp={trackCapsLock}
        onBlur={() => setCapsLock(false)}
        required
        labelAside={
          <Link
            href="/forgot-password"
            className="text-mute hover:text-ink text-[13px] font-semibold underline underline-offset-4 transition-colors"
          >
            Forgot password?
          </Link>
        }
        trailing={
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="text-mute hover:text-ink hover:bg-soft grid size-9 place-items-center rounded-full transition-colors"
          >
            {showPassword ? (
              <EyeOff className="size-[18px]" aria-hidden />
            ) : (
              <Eye className="size-[18px]" aria-hidden />
            )}
            <span className="sr-only">{showPassword ? "Hide password" : "Show password"}</span>
          </button>
        }
      />
      <p
        aria-live="polite"
        className="text-mute -mt-3 flex items-center gap-1.5 text-[13px] empty:hidden"
      >
        {capsLock && (
          <>
            <ArrowUp className="size-3.5" aria-hidden /> Caps Lock is on
          </>
        )}
      </p>

      <AppButton
        type="submit"
        size="lg"
        icon={ArrowRight}
        loading={pending}
        className="mt-2 w-full"
      >
        {pending ? "Signing in…" : "Sign in"}
      </AppButton>
    </form>
  );
}

/**
 * Field for the sign-in island: label above, a rounded dark box with a border. Autofill is
 * repainted to the island's colours so Chrome's pale fill never shows
 * (docs/03-design/01-design-system.md "Login page").
 */
export function LineField({
  label,
  labelAside,
  error,
  trailing,
  className,
  ...input
}: React.ComponentProps<"input"> & {
  label: React.ReactNode;
  /** Shown at the right end of the label row, e.g. "Forgot password?". */
  labelAside?: React.ReactNode;
  error?: string;
  trailing?: React.ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-ink/90 text-sm font-bold tracking-[0.02em]">
          {label}
        </label>
        {labelAside}
      </div>
      <div
        className={cn(
          "border-line bg-card focus-within:border-ink focus-within:ring-ink/15 flex h-[52px] items-center gap-2 rounded-2xl border pr-2 pl-4 transition-[border-color,box-shadow] duration-150 focus-within:ring-[3px]",
          error && "border-danger focus-within:border-danger focus-within:ring-danger/20",
        )}
      >
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? noteId : undefined}
          className="text-ink placeholder:text-mute/80 h-full min-w-0 flex-1 bg-transparent text-base outline-none [&:-webkit-autofill]:[caret-color:var(--ink)] [&:-webkit-autofill]:shadow-[inset_0_0_0_100px_var(--card)] [&:-webkit-autofill]:[-webkit-text-fill-color:var(--ink)] [&:-webkit-autofill]:[transition:background-color_9999s]"
          {...input}
        />
        {trailing}
      </div>
      {error && (
        <p id={noteId} className="text-danger flex items-center gap-1 text-[13px]">
          <Info className="size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}
