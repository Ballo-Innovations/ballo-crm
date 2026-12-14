"use client";

// E21-15: add or change a pledge or recurring payment: who it is from, what for, how much and
// how often.

import { useRef, useState, useTransition } from "react";

import { notify } from "@/components/feedback/notify";
import { useIndustry, useWord } from "@/components/industry/industry-provider";
import { LinkPicker } from "@/components/recordtypes/link-picker";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { createPledgeAction, updatePledgeAction } from "@/modules/payments/actions";
import { FREQUENCIES, FREQUENCY_LABEL, scheduleWords } from "@/modules/payments/service";
import type { PledgeRow } from "@/modules/payments/types";

const SELECT_CLASS =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";
const FIX_TOAST = "pledge-form-errors";
const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export function PledgeForm({
  pledge,
  mobileMoney,
  onSaved,
  onCancel,
}: {
  /** The one being changed; absent for a new one. */
  pledge?: PledgeRow;
  mobileMoney: boolean;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const words = scheduleWords(useIndustry().pack);
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const today = new Date().toISOString().slice(0, 10);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    const input = pledge
      ? {
          purpose: data.purpose,
          amount: data.amount,
          frequency: data.frequency,
          nextDueAt: data.nextDueAt || null,
          phone: data.phone || null,
        }
      : {
          accountId: data.accountId,
          purpose: data.purpose,
          amount: data.amount,
          frequency: data.frequency,
          startDate: data.startDate,
          phone: data.phone || null,
        };
    start(async () => {
      const res = await (
        pledge ? updatePledgeAction(pledge.id, input) : createPledgeAction(input)
      ).catch(() => null);
      if (res?.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(pledge ? "Changes saved" : `${data.purpose} added`);
        onSaved(res.data);
        return;
      }
      const fields = res?.error.fields;
      setErrors(fields ?? {});
      if (fields) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res?.error.message ?? `The ${words.one} wasn't saved. Try again.`);
      }
    });
  }

  return (
    <form
      ref={form}
      aria-label={pledge ? `Edit ${pledge.purpose}` : `New ${words.one}`}
      onSubmit={submit}
      onChange={(e) => {
        const name = e.target instanceof HTMLElement ? e.target.getAttribute("name") : null;
        if (name && errors[name]) {
          setErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== name)));
        }
      }}
      noValidate
      className="flex flex-1 flex-col gap-1"
    >
      {pledge ? (
        <p className="text-mute text-sm">{`From ${pledge.account.name}.`}</p>
      ) : (
        <LinkPicker
          link="account"
          name="accountId"
          label={`Who it is from (${w("account", { lower: true })})`}
          noun={w("account", { lower: true })}
          initial={null}
          error={errors.accountId}
          required
        />
      )}
      <PillField
        name="purpose"
        label="What it is for"
        defaultValue={pledge?.purpose}
        maxLength={80}
        error={errors.purpose}
        help={pledge ? undefined : "For example: building fund, term 1 fees, monthly rent."}
      />
      <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">
        <PillField
          name="amount"
          label={`Amount (${fmt.symbol})`}
          inputMode="decimal"
          defaultValue={pledge ? String(fmt.major(pledge.amount)) : undefined}
          error={errors.amount}
        />
        <label className="flex flex-col gap-1.5 pt-[22px]">
          <span className="sr-only">How often</span>
          <select
            name="frequency"
            defaultValue={pledge?.frequency ?? "MONTHLY"}
            aria-invalid={errors.frequency ? true : undefined}
            className={cn(SELECT_CLASS, errors.frequency && "border-danger")}
          >
            {FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {FREQUENCY_LABEL[f]}
              </option>
            ))}
          </select>
          {errors.frequency && <span className="text-danger pl-1 text-xs">{errors.frequency}</span>}
        </label>
      </div>
      {pledge ? (
        <PillField
          name="nextDueAt"
          type="date"
          label="Next payment due"
          defaultValue={day(pledge.nextDueAt)}
          error={errors.nextDueAt}
        />
      ) : (
        <PillField
          name="startDate"
          type="date"
          label="First payment due"
          defaultValue={today}
          error={errors.startDate}
        />
      )}
      {mobileMoney && (
        <PillField
          name="phone"
          label={
            pledge?.phoneMasked
              ? `Mobile money number (now ${pledge.phoneMasked})`
              : "Mobile money number (optional)"
          }
          type="tel"
          inputMode="tel"
          autoComplete="off"
          error={errors.phone}
          help={
            pledge?.phoneMasked
              ? "Leave blank to keep this number, or type a new one."
              : "MTN, Airtel or Zamtel. Used when you request a payment."
          }
        />
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {pledge ? "Save changes" : `Add ${words.one}`}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
