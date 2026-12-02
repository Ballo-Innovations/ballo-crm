"use client";

import { useActionState } from "react";
import { ArrowRight } from "lucide-react";

import { LineField } from "@/app/login/login-form";
import { AppButton } from "@/components/shared/app-button";
import { signUpAction, type SignUpState } from "@/modules/organisations/actions";

/** Sign-up (ADR-005): a person and their company. Same field style as the login island. */
export function SignupForm({ plan }: { plan: string }) {
  const [state, action, pending] = useActionState<SignUpState, FormData>(signUpAction, {});
  const errors = state.fieldErrors ?? {};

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
        label="Company"
        name="company"
        autoComplete="organization"
        placeholder="Your company's name"
        defaultValue={state.values?.company}
        error={errors.company}
        required
      />
      <LineField
        label="Work email"
        name="email"
        type="email"
        autoComplete="username"
        placeholder="you@company.co.zm"
        defaultValue={state.values?.email}
        error={errors.email}
        required
      />
      <LineField
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        placeholder="At least 10 characters"
        error={errors.password}
        required
      />
      <AppButton
        type="submit"
        size="lg"
        icon={ArrowRight}
        loading={pending}
        className="mt-2 w-full"
      >
        {pending ? "Setting up…" : "Start free trial"}
      </AppButton>
    </form>
  );
}
