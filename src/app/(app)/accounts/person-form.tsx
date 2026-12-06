"use client";

// E21-01: New person. A person served on their own (a member, a parent, a patient): their
// name, how to reach them and their group. Saved as their own record, with them as its contact.

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { useWord } from "@/components/industry/industry-provider";
import { notify } from "@/components/feedback/notify";
import { useSectors } from "@/components/sectors/sectors-provider";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { createPersonAction } from "@/modules/accounts/actions";
import { withArticle } from "@/modules/industry/service";
import { offeredSectors, sectorOptionLabel } from "@/modules/sectors/service";

const FIX_TOAST = "person-form-errors";
const SELECT =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

export function PersonForm({
  owners,
  onDone,
}: {
  owners: { id: string; name: string }[];
  onDone: () => void;
}) {
  const w = useWord();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const { options: sectors } = useSectors();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const person = w("contact", { lower: true });

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    start(async () => {
      const res = await createPersonAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(`${input.firstName} ${input.lastName} added`);
        router.push(`/accounts?open=${res.data.id}`);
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
      aria-label={`New ${person}`}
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
      <div className="grid gap-x-3 sm:grid-cols-2">
        <PillField name="firstName" label="First name" error={errors.firstName} autoFocus />
        <PillField name="lastName" label="Last name" error={errors.lastName} />
      </div>
      <PillField name="phone" type="tel" label="Phone (optional)" error={errors.phone} />
      <PillField name="email" type="email" label="Email (optional)" error={errors.email} />
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.sector && "text-danger")}>
          {w("sector")}
        </span>
        <select
          name="sector"
          defaultValue=""
          className={cn(SELECT, errors.sector && "border-danger")}
        >
          <option value="" disabled>
            {`Pick ${withArticle(w("sector", { lower: true }))}`}
          </option>
          {offeredSectors(sectors, null).map((s) => (
            <option key={s.key} value={s.key}>
              {sectorOptionLabel(s)}
            </option>
          ))}
        </select>
        {errors.sector && <span className="text-danger pl-1 text-xs">{errors.sector}</span>}
      </label>
      {owners.length > 1 && (
        <label className="flex flex-col gap-1.5 pt-3">
          <span className="text-[13px] font-semibold">Owner</span>
          <select name="ownerId" defaultValue="" className={SELECT}>
            <option value="">Me</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {`Save ${person}`}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
