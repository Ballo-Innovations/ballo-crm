"use client";

// E21-13: add or change an event: what it is, when, where and how many places.

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { PillField } from "@/components/shared/pill-field";
import { createEventAction, updateEventAction } from "@/modules/events/actions";

const FIX_TOAST = "event-form-errors";

export type EventFormValues = {
  id: string;
  title: string;
  kind: string;
  startsAtWall: string;
  endsAtWall: string;
  place: string | null;
  capacity: number | null;
};

export function EventForm({ event, onDone }: { event?: EventFormValues; onDone: () => void }) {
  const w = useWord();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const noun = w("event", { lower: true });

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    start(async () => {
      const res = event ? await updateEventAction(event.id, input) : await createEventAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(event ? `${input.title} saved` : `${input.title} added`);
        router.push(`/events?open=${res.data.id}`);
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(res.error.fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  return (
    <form
      ref={form}
      aria-label={event ? `Edit ${noun}` : `New ${noun}`}
      onSubmit={submit}
      onChange={(e) => {
        const name = e.target instanceof HTMLElement ? e.target.getAttribute("name") : null;
        if (name && errors[name]) {
          setErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== name)));
        }
      }}
      noValidate
      className="flex flex-col gap-1"
    >
      <PillField
        name="title"
        label="Title"
        defaultValue={event?.title}
        error={errors.title}
        autoFocus
      />
      <PillField
        name="kind"
        label="Kind, for example Service, Training, Open day"
        defaultValue={event?.kind}
        error={errors.kind}
      />
      <div className="grid gap-x-3 sm:grid-cols-2">
        <DateTimeField
          name="startsAt"
          label="Starts"
          value={event?.startsAtWall}
          error={errors.startsAt}
        />
        <DateTimeField
          name="endsAt"
          label="Ends (optional)"
          value={event?.endsAtWall}
          error={errors.endsAt}
        />
      </div>
      <PillField
        name="place"
        label="Place (optional)"
        defaultValue={event?.place ?? ""}
        error={errors.place}
      />
      <PillField
        name="capacity"
        inputMode="numeric"
        label="Places (optional)"
        defaultValue={event?.capacity ?? ""}
        error={errors.capacity}
      />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {`Save ${noun}`}
        </AppButton>
      </DrawerActions>
    </form>
  );
}

/** A date and time with its label always above: the browser's own field has no placeholder. */
function DateTimeField({
  name,
  label,
  value,
  error,
}: {
  name: string;
  label: string;
  value?: string;
  error?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5 pt-3">
      <span
        className={error ? "text-danger text-[13px] font-semibold" : "text-[13px] font-semibold"}
      >
        {label}
      </span>
      <input
        type="datetime-local"
        name={name}
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        className="bg-soft focus:border-ink focus:bg-card aria-invalid:border-danger h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
      />
      {error && <span className="text-danger pl-1 text-xs">{error}</span>}
    </label>
  );
}
