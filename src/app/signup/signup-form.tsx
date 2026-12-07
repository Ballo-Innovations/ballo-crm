"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { ArrowRight, Check, Info } from "lucide-react";

import { LineField } from "@/app/login/login-form";
import { AppButton } from "@/components/shared/app-button";
import {
  checkPromoCodeAction,
  signUpAction,
  type SignUpState,
} from "@/modules/organisations/actions";

import { usePromo } from "./promo-context";

/**
 * Sign-up (ADR-005): a person, their workspace (optional) and, optionally, a promo code that
 * gives full access with no trial. Same field style as the login island. Name and email, then
 * the two passwords, sit side by side from 640px up.
 */
export function SignupForm({ plan }: { plan: string }) {
  const [state, action, pending] = useActionState<SignUpState, FormData>(signUpAction, {});
  const errors = state.fieldErrors ?? {};
  const { code } = usePromo();

  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="plan" value={plan} />
      {state.error && !Object.keys(errors).length && (
        <p
          role="alert"
          className="bg-danger/10 text-danger rounded-2xl px-4 py-3 text-sm font-medium"
        >
          {state.error}
        </p>
      )}
      <div className="grid gap-5 sm:grid-cols-2 sm:gap-3">
        <LineField
          label="Your name"
          name="name"
          autoComplete="name"
          placeholder="Natasha Mwanza"
          defaultValue={state.values?.name}
          error={errors.name}
          autoFocus
          required
        />
        <LineField
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          placeholder="you@example.com"
          defaultValue={state.values?.email}
          error={errors.email}
          required
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2 sm:gap-3">
        <LineField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 10 characters"
          error={errors.password}
          required
        />
        <LineField
          label="Confirm password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          placeholder="Type it again"
          error={errors.confirmPassword}
          required
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <LineField
          label={
            <>
              Workspace{" "}
              <span className="text-mute font-medium tracking-normal">
                (company, institution, etc.)
              </span>
            </>
          }
          name="company"
          autoComplete="organization"
          placeholder="Your company or institution name"
          defaultValue={state.values?.company}
          error={errors.company}
        />
        {!errors.company && (
          <p className="text-mute text-[13px]">Optional. You can change it later.</p>
        )}
      </div>
      <PromoField serverError={errors.promoCode} />
      <AppButton
        type="submit"
        size="lg"
        icon={ArrowRight}
        loading={pending}
        className="mt-2 w-full"
      >
        {pending ? "Setting up…" : code ? "Create workspace" : "Start free trial"}
      </AppButton>
    </form>
  );
}

/**
 * "Have a promo code?" -> a code field with Apply -> once accepted, the same field read-only
 * with a tick and Remove (design option A). The applied code goes with the form; signing up
 * checks it again and redeems it.
 */
function PromoField({ serverError }: { serverError?: string }) {
  const { code, setCode } = usePromo();
  const [open, setOpen] = useState(Boolean(serverError));
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  // Signing up refused the code (switched off or used up since Apply): back to the field.
  useEffect(() => {
    if (!serverError) return;
    setCode(null);
    setOpen(true);
    setError(serverError);
  }, [serverError, setCode]);

  const apply = () =>
    startCheck(async () => {
      const result = await checkPromoCodeAction(typed);
      if (result.ok) {
        setError(null);
        setCode(result.code);
      } else {
        setError(result.error);
        inputRef.current?.focus();
      }
    });

  if (code) {
    return (
      <div className="flex flex-col gap-1.5">
        <input type="hidden" name="promoCode" value={code} />
        <span className="text-ink/90 text-sm font-bold tracking-[0.02em]">Promo code</span>
        <div className="border-line bg-card flex h-[52px] items-center gap-3 rounded-2xl border pr-2 pl-4">
          <span
            aria-hidden
            className="bg-ink text-shell grid size-5 shrink-0 place-items-center rounded-full"
          >
            <Check className="size-3" strokeWidth={3} />
          </span>
          <input
            readOnly
            value={code}
            aria-label="Promo code, applied"
            className="text-ink h-full min-w-0 flex-1 bg-transparent text-base font-bold tracking-[0.04em] outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setCode(null);
              setTyped("");
              setOpen(true);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            className="text-mute hover:text-ink rounded-full px-3 py-2 text-[13px] font-semibold underline underline-offset-4 transition-colors"
          >
            Remove
          </button>
        </div>
        <p role="status" className="text-mute text-[13px]">
          Full access to every feature, no trial.
        </p>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
        className="text-ink self-start text-sm font-semibold underline underline-offset-4"
      >
        Have a promo code?
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="promo-code" className="text-ink/90 text-sm font-bold tracking-[0.02em]">
        Promo code
      </label>
      <div className="flex gap-2">
        <div
          className={
            "border-line bg-card focus-within:border-ink focus-within:ring-ink/15 flex h-[52px] min-w-0 flex-1 items-center rounded-2xl border px-4 transition-[border-color,box-shadow] duration-150 focus-within:ring-[3px]" +
            (error ? " border-danger focus-within:border-danger focus-within:ring-danger/20" : "")
          }
        >
          <input
            id="promo-code"
            ref={inputRef}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                apply();
              }
            }}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="Enter code"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "promo-code-note" : undefined}
            className="text-ink placeholder:text-mute/80 h-full min-w-0 flex-1 bg-transparent text-base uppercase outline-none placeholder:normal-case"
          />
        </div>
        <button
          type="button"
          onClick={apply}
          disabled={checking}
          className="border-line text-ink hover:bg-card h-[52px] shrink-0 rounded-2xl border px-5 text-sm font-bold transition-colors disabled:opacity-60"
        >
          {checking ? "Checking…" : "Apply"}
        </button>
      </div>
      {error && (
        <p
          id="promo-code-note"
          role="alert"
          className="text-danger flex items-center gap-1 text-[13px]"
        >
          <Info className="size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}
