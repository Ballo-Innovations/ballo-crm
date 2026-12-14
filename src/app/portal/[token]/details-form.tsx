"use client";

// E21-17: the person a portal link is for corrects their own name, email or phone.

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { formatPhone } from "@/modules/accounts/phone";
import { updatePortalDetailsAction } from "@/modules/portal/actions";

type Contact = { firstName: string; lastName: string; email: string | null; phone: string | null };

export function DetailsForm({ token, contact }: { token: string; contact: Contact }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    start(async () => {
      const res = await updatePortalDetailsAction(token, input).catch(() => null);
      if (res?.ok) {
        setErrors({});
        setNote({
          ok: true,
          text: res.data.changed.length ? "Your details are saved." : "Nothing changed.",
        });
        router.refresh();
        return;
      }
      const fields = res && !res.ok ? res.error.fields : undefined;
      setErrors(fields ?? {});
      setNote({
        ok: false,
        text: fields
          ? "Check the highlighted fields."
          : (res && !res.ok && res.error.message) || "Your details weren't saved. Try again.",
      });
      if (fields) {
        const first = Object.keys(fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      }
    });
  }

  return (
    <form
      ref={form}
      aria-label="Your details"
      onSubmit={submit}
      onChange={() => note && setNote(null)}
      noValidate
      className="flex flex-col gap-1"
    >
      <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
        <PillField
          name="firstName"
          label="First name"
          defaultValue={contact.firstName}
          autoComplete="given-name"
          maxLength={80}
          error={errors.firstName}
        />
        <PillField
          name="lastName"
          label="Last name"
          defaultValue={contact.lastName}
          autoComplete="family-name"
          maxLength={80}
          error={errors.lastName}
        />
        <PillField
          name="email"
          type="email"
          label="Email"
          defaultValue={contact.email ?? ""}
          autoComplete="email"
          error={errors.email}
        />
        <PillField
          name="phone"
          type="tel"
          label="Phone"
          defaultValue={contact.phone ? formatPhone(contact.phone) : ""}
          autoComplete="tel"
          error={errors.phone}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 pt-4">
        {note && (
          <p role="status" className={note.ok ? "text-sm" : "text-danger text-sm"}>
            {note.text}
          </p>
        )}
        <AppButton type="submit" loading={saving}>
          Save my details
        </AppButton>
      </div>
    </form>
  );
}
