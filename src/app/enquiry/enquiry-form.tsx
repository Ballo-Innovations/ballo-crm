"use client";

import { useRef, useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { submitEnquiryAction } from "@/modules/pipeline/intake/actions";

/** `slug` is the organisation whose form this is; without it, BalloCRM's own sales form. */
export function EnquiryForm({ slug }: { slug?: string }) {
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
      // The website script adds its visitor id to links that lead here (E17-06).
      const visitor = new URLSearchParams(window.location.search).get("bvid") ?? undefined;
      const res = await submitEnquiryAction(data, slug, visitor);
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
        <p className="text-lg font-semibold">Thanks, we have your message</p>
        <p className="text-mute text-[15px]">
          Someone from the team will contact you within one working day.
        </p>
      </div>
    );
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="mt-6 flex flex-col gap-1">
      <div className="grid gap-x-3 md:grid-cols-2">
        <PillField
          name="contactName"
          label="Your name"
          autoComplete="name"
          error={errors.contactName}
        />
        <PillField
          name="company"
          label="Company"
          autoComplete="organization"
          error={errors.company}
        />
        <PillField
          name="email"
          type="email"
          label="Work email"
          autoComplete="email"
          error={errors.email}
        />
        <PillField
          name="phone"
          type="tel"
          label="Phone (optional)"
          autoComplete="tel"
          error={errors.phone}
        />
      </div>
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.message && "text-danger")}>
          What do you need? (optional)
        </span>
        <textarea
          name="message"
          rows={4}
          maxLength={1500}
          className={cn(
            "bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none",
            errors.message && "border-danger",
          )}
        />
        {errors.message && <span className="text-danger pl-1 text-xs">{errors.message}</span>}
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
        {pending ? "Sending..." : "Send"}
      </AppButton>
    </form>
  );
}
