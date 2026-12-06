"use client";

// E21-13: the self check-in form: a name and, to be found, a phone number.

import { useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { selfCheckInAction } from "@/modules/events/actions";
import type { SelfCheckInResult } from "@/modules/events/mutations";

export function CheckInForm({ token }: { token: string }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<SelfCheckInResult | null>(null);
  const [saving, start] = useTransition();

  if (done) {
    return (
      <div
        role="status"
        className="bg-main flex flex-col items-center gap-2 rounded-2xl p-6 text-center"
      >
        <CheckCircle2 aria-hidden className="size-10" />
        <p className="text-xl font-bold">
          {done.already
            ? `You're already checked in, ${done.name.split(" ")[0]}`
            : `Welcome, ${done.name.split(" ")[0]}!`}
        </p>
        <p className="text-mute text-sm">
          {done.matched
            ? "You're checked in."
            : "You're checked in. Someone may say hello and take your details."}
        </p>
        <button
          type="button"
          onClick={() => setDone(null)}
          className="text-mute mt-2 text-sm underline underline-offset-2"
        >
          Check in someone else
        </button>
      </div>
    );
  }

  return (
    <form
      noValidate
      aria-label="Check in"
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        const input = Object.fromEntries(
          [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
        );
        start(async () => {
          const res = await selfCheckInAction(token, input);
          if (res.ok) {
            setErrors({});
            setProblem(null);
            setDone(res.data);
            return;
          }
          setErrors(res.error.fields ?? {});
          setProblem(res.error.fields ? null : res.error.message);
        });
      }}
    >
      <PillField
        name="name"
        label="Your full name"
        autoComplete="name"
        error={errors.name}
        autoFocus
      />
      <PillField
        name="phone"
        type="tel"
        autoComplete="tel"
        label="Phone number (helps us find you)"
        error={errors.phone}
      />
      {problem && (
        <p role="alert" className="text-danger pt-2 text-sm">
          {problem}
        </p>
      )}
      <AppButton type="submit" size="lg" loading={saving} className="mt-4">
        Check in
      </AppButton>
    </form>
  );
}
