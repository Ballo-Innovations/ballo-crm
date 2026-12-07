"use client";

import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { createPromoCodeAction, setPromoCodeActiveAction } from "@/modules/platform/actions";

/** One promo code as the console shows it. Plain values only: dates are already written out. */
export type PromoRow = {
  id: string;
  code: string;
  note: string | null;
  planName: string;
  uses: string;
  expires: string | null;
  active: boolean;
  usable: boolean;
};

const PLAN_OPTIONS = [
  { value: "ENTERPRISE", label: "Enterprise" },
  { value: "GROWTH", label: "Growth" },
  { value: "STARTER", label: "Starter" },
];

const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors";

/**
 * Promo codes (sign-up with full access): create one, see how often each was used, switch one
 * off. A code switched off stops new sign-ups only; workspaces that used it keep their plan.
 */
export function PromoCodes({ rows }: { rows: PromoRow[] | "error" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    code: "",
    note: "",
    plan: "ENTERPRISE",
    maxRedemptions: "",
    expiresAt: "",
  });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const create = () =>
    start(async () => {
      const res = await createPromoCodeAction(form);
      if (res.ok) {
        setErrors({});
        setForm({ code: "", note: "", plan: "ENTERPRISE", maxRedemptions: "", expiresAt: "" });
        notify.success(`Code ${res.data.code} created.`);
        router.refresh();
      } else {
        setErrors(res.error.fields ?? {});
        if (!res.error.fields) notify.error(res.error.message);
      }
    });

  const toggle = (row: PromoRow) =>
    start(async () => {
      const res = await setPromoCodeActiveAction(row.id, !row.active);
      if (res.ok) {
        notify.success(`${row.code} switched ${row.active ? "off" : "on"}.`);
        router.refresh();
      } else notify.error(res.error.message);
    });

  const columns: Column<PromoRow>[] = [
    {
      key: "code",
      header: "Code",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-bold tracking-[0.04em]">{r.code}</span>
          {r.note && <span className="text-mute text-[13px]">{r.note}</span>}
        </span>
      ),
    },
    { key: "plan", header: "Gives", cell: (r) => r.planName },
    { key: "uses", header: "Used", cell: (r) => r.uses, numeric: true },
    { key: "expires", header: "Expires", cell: (r) => r.expires ?? "Never", lowPriority: true },
    {
      key: "state",
      header: "State",
      cell: (r) => (
        <Pill strong={r.usable}>
          {!r.active ? "Off" : r.usable ? "Working" : "Used up or expired"}
        </Pill>
      ),
    },
    {
      key: "toggle",
      header: "",
      cell: (r) => (
        <button
          type="button"
          disabled={pending}
          onClick={(e) => {
            e.stopPropagation();
            toggle(r);
          }}
          className="hover:bg-soft rounded-full px-3 py-2 text-sm font-semibold underline underline-offset-4 disabled:opacity-60"
        >
          {r.active ? "Switch off" : "Switch on"}
        </button>
      ),
    },
  ];

  const err = (key: string) =>
    errors[key] ? <span className="text-danger text-[13px]">{errors[key]}</span> : null;

  return (
    <section className="bg-card rounded-card flex flex-col gap-5 p-4 md:p-[26px]">
      <div>
        <h2 className="text-[22px] font-bold tracking-tight">Promo codes</h2>
        <p className="text-mute mt-1 text-[15px]">
          A code typed at sign-up gives the new workspace its plan with full access, no trial and
          nothing to pay. Switching a code off stops new sign-ups only.
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.6fr_1fr_0.8fr_1fr_auto] lg:items-start"
        noValidate
      >
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Code
          <input
            className={fieldClass + " uppercase placeholder:normal-case"}
            value={form.code}
            onChange={set("code")}
            placeholder="e.g. LAUNCH-2027"
            aria-invalid={errors.code ? true : undefined}
          />
          {err("code")}
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          <span>
            Note <span className="text-mute font-medium">(optional)</span>
          </span>
          <input
            className={fieldClass}
            value={form.note}
            onChange={set("note")}
            placeholder="Who it is for"
          />
          {err("note")}
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Gives
          <select className={fieldClass} value={form.plan} onChange={set("plan")}>
            {PLAN_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          {err("plan")}
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Max uses
          <input
            className={fieldClass}
            value={form.maxRedemptions}
            onChange={set("maxRedemptions")}
            inputMode="numeric"
            placeholder="No limit"
            aria-invalid={errors.maxRedemptions ? true : undefined}
          />
          {err("maxRedemptions")}
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Expires
          <input
            type="date"
            className={fieldClass}
            value={form.expiresAt}
            onChange={set("expiresAt")}
            aria-invalid={errors.expiresAt ? true : undefined}
          />
          {err("expiresAt")}
        </label>
        <AppButton
          type="submit"
          icon={Plus}
          loading={pending}
          className="self-end sm:col-span-2 lg:col-span-1"
        >
          Create code
        </AppButton>
      </form>
      {rows === "error" ? (
        <ErrorState title="Couldn't load the promo codes" onRetry={() => router.refresh()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No promo codes yet"
          text="Create one above; it works on the sign-up page straight away."
          actions={null}
        />
      ) : (
        <DataTable label="Promo codes" rows={rows} columns={columns} getRowId={(r) => r.id} />
      )}
    </section>
  );
}
