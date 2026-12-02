"use client";

import { useActionState } from "react";
import { ArrowRight } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { acceptInviteAction, type AcceptInviteState } from "@/modules/organisations/actions";

/**
 * Accepting an invitation (E12-13). A new person sets a name and a password; someone who
 * already has an account, and is signed in to it, only confirms.
 */
export function AcceptForm({
  token,
  email,
  organisationName,
  newPerson,
}: {
  token: string;
  email: string;
  organisationName: string;
  newPerson: boolean;
}) {
  const [state, action, pending] = useActionState<AcceptInviteState, FormData>(
    acceptInviteAction,
    {},
  );
  const errors = state.fieldErrors ?? {};

  return (
    <form action={action} aria-label="Accept invitation" className="flex flex-col gap-1" noValidate>
      <input type="hidden" name="token" value={token} />
      {state.error && !Object.keys(errors).length && (
        <p
          role="alert"
          className="bg-danger/10 text-danger mb-2 rounded-2xl px-4 py-3 text-sm font-medium"
        >
          {state.error}
        </p>
      )}
      {newPerson && (
        <>
          <PillField label="Work email" name="email" type="email" value={email} readOnly />
          <PillField
            label="Your name"
            name="name"
            autoComplete="name"
            defaultValue={state.values?.name}
            error={errors.name}
            autoFocus
            required
          />
          <PillField
            label="Password"
            name="password"
            type="password"
            autoComplete="new-password"
            help="At least 10 characters."
            error={errors.password}
            required
          />
        </>
      )}
      <AppButton
        type="submit"
        size="lg"
        icon={ArrowRight}
        loading={pending}
        className="mt-4 w-full"
      >
        {pending ? "Joining…" : `Join ${organisationName}`}
      </AppButton>
    </form>
  );
}
