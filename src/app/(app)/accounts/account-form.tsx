"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { CustomFieldInputs } from "@/components/customfields/custom-field-inputs";
import { PillField } from "@/components/shared/pill-field";
import { useSectors } from "@/components/sectors/sectors-provider";
import { cn } from "@/lib/utils";
import { updateAccountAction } from "@/modules/accounts/actions";
import {
  LIFECYCLE_LABEL,
  LIFECYCLES,
  TIER_LABEL,
  TIERS,
  type AccountEditFields,
} from "@/modules/accounts/types";
import { offeredSectors, sectorOptionLabel } from "@/modules/sectors/service";

const FIX_TOAST = "account-form-errors";
const SELECT =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

/**
 * Edit an account's details (first-run audit: nothing could change them, so a fresh workspace
 * could never make a Tier 1 or 2 account for ABM). Owner shows only to managers and admins.
 */
export function AccountForm({
  account,
  ownerName,
  owners,
  onDone,
}: {
  account: AccountEditFields;
  /** Shown as an option if the current owner is not assignable (for example, deactivated). */
  ownerName: string;
  owners: { id: string; name: string }[];
  onDone: () => void;
}) {
  const { options: sectors } = useSectors();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();

  function fixing(name: string) {
    if (!(name in errors)) return;
    setErrors((cur) => {
      const next = { ...cur };
      delete next[name];
      return next;
    });
    notify.dismiss(FIX_TOAST);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    startSaving(async () => {
      const res = await updateAccountAction(account.id, input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success("Account saved");
        router.refresh();
        onDone();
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

  const select = (name: string, label: string, value: string, options: [string, string][]) => (
    <label className="flex flex-col gap-1.5 pt-3">
      <span className={cn("text-[13px] font-semibold", errors[name] && "text-danger")}>
        {label}
      </span>
      <select
        name={name}
        defaultValue={value}
        className={cn(SELECT, errors[name] && "border-danger")}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      {errors[name] && <span className="text-danger pl-1 text-xs">{errors[name]}</span>}
    </label>
  );

  return (
    <form
      ref={form}
      aria-label="Edit account"
      onSubmit={submit}
      onChange={(e) =>
        fixing(e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "")
      }
      noValidate
      className="flex flex-col gap-1"
    >
      <p className="text-[15px] font-semibold">Edit account</p>
      <PillField name="name" label="Name" defaultValue={account.name} error={errors.name} />
      {select(
        "sector",
        "Sector",
        account.sector,
        offeredSectors(sectors, account.sector).map((s) => [s.key, sectorOptionLabel(s)]),
      )}
      <div className="grid gap-x-3 sm:grid-cols-2">
        {select(
          "tier",
          "Tier",
          account.tier,
          TIERS.map((t) => [t, TIER_LABEL[t]]),
        )}
        {select(
          "lifecycle",
          "Lifecycle",
          account.lifecycle,
          LIFECYCLES.map((l) => [l, LIFECYCLE_LABEL[l]]),
        )}
      </div>
      <p className="text-mute pt-1 pl-1 text-xs">
        Tier 1 and Tier 2 accounts are strategic: they show on the ABM tab.
      </p>
      {owners.length > 0 &&
        select("ownerId", "Owner", account.ownerId, [
          ...(owners.some((o) => o.id === account.ownerId)
            ? []
            : ([[account.ownerId, ownerName]] as [string, string][])),
          ...owners.map((o): [string, string] => [o.id, o.name]),
        ])}
      <div className="grid gap-x-3 sm:grid-cols-2">
        <PillField
          name="city"
          label="City (optional)"
          defaultValue={account.city ?? ""}
          error={errors.city}
        />
        <PillField
          name="website"
          label="Website (optional)"
          defaultValue={account.website ?? ""}
          error={errors.website}
        />
        <PillField
          name="employees"
          label="Employees (optional)"
          inputMode="numeric"
          defaultValue={account.employees?.toString() ?? ""}
          error={errors.employees}
        />
        <PillField
          name="sites"
          label="Sites"
          inputMode="numeric"
          defaultValue={String(account.sites)}
          error={errors.sites}
        />
      </div>
      <CustomFieldInputs entity="ACCOUNT" values={account.customFields} errors={errors} />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          Save account
        </AppButton>
      </DrawerActions>
    </form>
  );
}
