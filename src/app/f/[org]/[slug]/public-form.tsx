"use client";

import { useRef, useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { submitPublicPageAction } from "@/modules/publicpages/actions";
import type { PageField } from "@/modules/publicpages/types";

export type DaySlots = { key: string; label: string; times: { iso: string; label: string }[] };

const AUTOCOMPLETE: Record<string, string> = {
  name: "name",
  email: "email",
  phone: "tel",
  company: "organization",
};

export function PublicForm({
  org,
  slug,
  fields,
  consentText,
  booking,
  days,
}: {
  org: string;
  slug: string;
  fields: PageField[];
  consentText: string | null;
  booking: boolean;
  days: DaySlots[];
}) {
  const form = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [day, setDay] = useState(days[0]?.key ?? null);
  const [time, setTime] = useState<string | null>(null);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const answers: Record<string, unknown> = {};
    for (const f of fields) {
      answers[f.key] =
        f.type === "CHECKBOX" ? data.get(f.key) === "on" : String(data.get(f.key) ?? "");
    }
    if (booking && !time) {
      setMessage("Pick a time first.");
      return;
    }
    start(async () => {
      const res = await submitPublicPageAction(
        org,
        slug,
        {
          answers,
          consent: data.get("__consent") === "on",
          startsAt: time ?? undefined,
          website: String(data.get("website") ?? ""),
        },
        new URLSearchParams(window.location.search).get("bvid") ?? undefined,
      );
      if (res.ok) return void setDone(res.message);
      setErrors(res.fields ?? {});
      setMessage(res.message);
      if (res.code === "TAKEN") setTime(null);
      const first = Object.keys(res.fields ?? {})[0];
      if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    });
  }

  if (done) {
    return (
      <div
        role="status"
        className="bg-soft mt-8 flex flex-col items-start gap-3 rounded-[22px] p-6"
      >
        <CheckCircle2 aria-hidden className="size-7" />
        <p className="text-[15px] font-semibold whitespace-pre-line">{done}</p>
      </div>
    );
  }

  const shown = days.find((d) => d.key === day);
  return (
    <form ref={form} onSubmit={submit} noValidate className="mt-6 flex flex-col gap-1">
      {booking && (
        <fieldset className="mb-4 flex min-w-0 flex-col gap-3">
          <legend className="mb-2 text-[13px] font-semibold">Pick a time</legend>
          {days.length === 0 ? (
            <p className="bg-soft rounded-[22px] p-4 text-sm" data-testid="no-slots">
              No times are open in the next two weeks. Please check back soon.
            </p>
          ) : (
            <>
              <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Day">
                {days.map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    role="tab"
                    aria-selected={d.key === day}
                    onClick={() => setDay(d.key)}
                    className={cn(
                      "rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap",
                      d.key === day ? "bg-ink text-shell" : "bg-soft hover:bg-main",
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-testid="slots">
                {shown?.times.map((t) => (
                  <button
                    key={t.iso}
                    type="button"
                    aria-pressed={time === t.iso}
                    onClick={() => setTime(t.iso)}
                    className={cn(
                      "rounded-full border-[1.5px] px-3 py-2 text-sm font-semibold tabular-nums",
                      time === t.iso
                        ? "bg-signal text-signal-fg border-transparent"
                        : "border-line hover:border-ink",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </fieldset>
      )}
      {fields.map((f) =>
        f.type === "LONG_TEXT" ? (
          <label key={f.key} className="flex flex-col gap-1.5 pt-3">
            <span className={cn("text-[13px] font-semibold", errors[f.key] && "text-danger")}>
              {f.label}
              {!f.required && " (optional)"}
            </span>
            <textarea
              name={f.key}
              rows={4}
              maxLength={2000}
              className={cn(
                "bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none",
                errors[f.key] && "border-danger",
              )}
            />
            {errors[f.key] && <span className="text-danger pl-1 text-xs">{errors[f.key]}</span>}
          </label>
        ) : f.type === "CHECKBOX" ? (
          <label key={f.key} className="flex items-start gap-2 pt-3 text-sm">
            <input type="checkbox" name={f.key} className="mt-0.5 size-4" />
            <span className={cn(errors[f.key] && "text-danger")}>
              {f.label}
              {errors[f.key] && <span className="block text-xs">{errors[f.key]}</span>}
            </span>
          </label>
        ) : (
          <PillField
            key={f.key}
            name={f.key}
            type={f.type === "EMAIL" ? "email" : f.type === "PHONE" ? "tel" : "text"}
            label={`${f.label}${f.required ? "" : " (optional)"}`}
            autoComplete={AUTOCOMPLETE[f.key]}
            error={errors[f.key]}
          />
        ),
      )}
      {consentText && (
        <label className="flex items-start gap-2 pt-4 text-sm">
          <input type="checkbox" name="__consent" className="mt-0.5 size-4" />
          <span>{consentText}</span>
        </label>
      )}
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
        {pending ? "Sending..." : booking ? "Book" : "Send"}
      </AppButton>
    </form>
  );
}
