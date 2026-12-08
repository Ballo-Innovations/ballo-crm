"use client";

import { useRef, useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { submitReferralAction } from "@/modules/leadgen/links/actions";

/** The partner's referral form (E13-19), built like the enquiry form with the same honeypot. */
export function ReferralForm({ token }: { token: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(
      [...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]),
    );
    start(async () => {
      const res = await submitReferralAction(token, data);
      if (res.ok) {
        setSent(true);
        return;
      }
      setErrors(res.fields ?? {});
      setMessage(res.message);
      const first = Object.keys(res.fields ?? {})[0];
      if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    });
  }

  if (sent) {
    return (
      <div
        role="status"
        className="bg-soft mt-8 flex flex-col items-start gap-3 rounded-[22px] p-6"
      >
        <CheckCircle2 aria-hidden className="size-7" />
        <p className="text-lg font-semibold">Thank you for the referral</p>
        <p className="text-mute text-[15px]">We have passed it on to the team.</p>
        <AppButton variant="ghost" onClick={() => setSent(false)}>
          Refer another company
        </AppButton>
      </div>
    );
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="mt-6 flex flex-col gap-1">
      <div className="grid gap-x-3 md:grid-cols-2">
        <PillField name="company" label="Company" autoComplete="off" error={errors.company} />
        <PillField
          name="contactName"
          label="Contact name"
          autoComplete="off"
          error={errors.contactName}
        />
        <PillField
          name="email"
          type="email"
          label="Their email"
          autoComplete="off"
          error={errors.email}
        />
        <PillField
          name="phone"
          type="tel"
          label="Their phone"
          autoComplete="off"
          error={errors.phone}
        />
      </div>
      <p className="text-mute pl-1 text-xs">An email or a phone number is enough.</p>
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.note && "text-danger")}>
          Note (optional)
        </span>
        <textarea
          name="note"
          rows={4}
          maxLength={1500}
          className={cn(
            "bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none",
            errors.note && "border-danger",
          )}
        />
        {errors.note && <span className="text-danger pl-1 text-xs">{errors.note}</span>}
      </label>
      {/* Honeypot: hidden from people and screen readers; bots fill it in. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {message && !Object.keys(errors).length && (
        <p role="alert" className="text-danger pt-3 text-sm">
          {message}
        </p>
      )}
      <AppButton type="submit" variant="hero" className="mt-5 self-start" disabled={pending}>
        {pending ? "Sending..." : "Send referral"}
      </AppButton>
    </form>
  );
}
