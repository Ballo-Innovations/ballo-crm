"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { setDiscountLimitsAction } from "@/modules/quotes/actions";
import type { DiscountLimitRow } from "@/modules/quotes/types";

/**
 * Settings > Products (E15-05): the largest discount each role may give on a quote without a
 * manager's approval, as a percentage of the priced total.
 */
export function DiscountLimits({ limits }: { limits: DiscountLimitRow[] | "error" }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() =>
    limits === "error"
      ? {}
      : Object.fromEntries(limits.map((l) => [l.role, String(l.maxBps / 100)])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();

  if (limits === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the discount limits" onRetry={() => router.refresh()} />
      </section>
    );
  }

  function save() {
    start(async () => {
      const res = await setDiscountLimitsAction(values);
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      setErrors({});
      notify.success("Discount limits saved");
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="discount-limits-h"
      className="bg-card rounded-card flex flex-col gap-2 p-4 md:p-[26px]"
    >
      <h2 id="discount-limits-h" className="text-[17px] font-semibold">
        Discount limits
      </h2>
      <p className="text-mute text-sm">
        The largest discount each role may give by hand on a quote, as a percentage of the priced
        total, before a manager has to approve it. The catalogue&apos;s own pricing rules do not
        count.
      </p>
      <form
        className="grid grid-cols-1 gap-x-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        noValidate
      >
        {limits.map((l) => (
          <PillField
            key={l.role}
            label={`${l.label}, % without approval`}
            inputMode="decimal"
            value={values[l.role] ?? ""}
            error={errors[l.role]}
            help={l.isDefault ? "The default" : undefined}
            onChange={(e) => {
              setValues((v) => ({ ...v, [l.role]: e.target.value }));
              setErrors((er) =>
                Object.fromEntries(Object.entries(er).filter(([k]) => k !== l.role)),
              );
            }}
          />
        ))}
        <div className="flex items-end pt-3 sm:col-span-2 lg:col-span-3">
          <AppButton type="submit" variant="primary" loading={busy}>
            Save limits
          </AppButton>
        </div>
      </form>
    </section>
  );
}
