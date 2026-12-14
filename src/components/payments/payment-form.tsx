"use client";

// E21-15: take a payment. Two ways: ask the payer to approve it on their phone (mobile money,
// through the provider), or record one received another way (cash, bank). Against a pledge, an
// invoice, or on its own for an account.

import { useEffect, useRef, useState, useTransition } from "react";
import { CheckCircle2, Smartphone } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { LinkPicker } from "@/components/recordtypes/link-picker";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import {
  checkCollectionAction,
  recordPaymentAction,
  requestCollectionAction,
} from "@/modules/payments/actions";
import { MANUAL_METHODS, METHOD_LABEL, PAYMENT_STATUS_LABEL } from "@/modules/payments/service";
import type { CollectionOutcome } from "@/modules/payments/types";

const SELECT_CLASS =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";
const POLL_MS = 4000;
const POLL_FOR_MS = 120_000;

export type PaymentTarget =
  | { kind: "pledge"; id: string; label: string; amount: number; hasPhone: boolean }
  | { kind: "invoice"; id: string; label: string; amount: number }
  | { kind: "account" };

type Mode = "mobile" | "manual";

export function PaymentForm({
  target,
  mobileMoney,
  onDone,
  onCancel,
}: {
  target: PaymentTarget;
  /** Whether the organisation's currency can be collected by mobile money. */
  mobileMoney: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const form = useRef<HTMLFormElement>(null);
  const [mode, setMode] = useState<Mode>(mobileMoney ? "mobile" : "manual");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const [waiting, setWaiting] = useState<CollectionOutcome | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const fixed = target.kind !== "account";

  // While a request waits on the phone, ask for its status every few seconds.
  useEffect(() => {
    if (!waiting || waiting.status !== "PENDING") return;
    const began = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - began > POLL_FOR_MS) {
        clearInterval(timer);
        return;
      }
      const res = await checkCollectionAction(waiting.id).catch(() => null);
      if (res?.ok && res.data.status !== "PENDING") {
        clearInterval(timer);
        setWaiting(res.data);
        if (res.data.status === "PAID") notify.success("Payment received");
        else notify.error(res.data.message ?? "The payment did not go through.");
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    const input: Record<string, unknown> = {
      ...(target.kind === "pledge" ? { pledgeId: target.id } : {}),
      ...(target.kind === "invoice" ? { invoiceId: target.id } : {}),
      ...(target.kind === "account" ? { accountId: data.accountId || null } : {}),
      ...(data.purpose ? { purpose: data.purpose } : {}),
      ...(data.amount ? { amount: data.amount } : {}),
    };
    start(async () => {
      const res = await (
        mode === "mobile"
          ? requestCollectionAction({ ...input, phone: data.phone || null })
          : recordPaymentAction({ ...input, method: data.method, paidOn: data.paidOn })
      ).catch(() => null);
      if (res?.ok) {
        setErrors({});
        if (res.data.status === "PENDING") {
          setWaiting(res.data);
          return;
        }
        if (res.data.status === "PAID") {
          notify.success(
            res.data.receiptNumber
              ? `Payment recorded, receipt ${res.data.receiptNumber}`
              : "Payment recorded",
          );
          onDone();
          return;
        }
        setWaiting(res.data);
        return;
      }
      const fields = res?.error.fields;
      setErrors(fields ?? {});
      if (fields) {
        const first = Object.keys(fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      }
      notify.error(res?.error.message ?? "The payment wasn't saved. Try again.");
    });
  }

  if (waiting) {
    const pending = waiting.status === "PENDING";
    const paid = waiting.status === "PAID";
    return (
      <div className="flex flex-1 flex-col gap-4" role="status" aria-live="polite">
        <div className="bg-soft flex flex-col items-center gap-2 rounded-3xl px-5 py-8 text-center">
          {paid ? (
            <CheckCircle2 aria-hidden className="size-8" />
          ) : (
            <Smartphone aria-hidden className={cn("size-8", pending && "animate-pulse")} />
          )}
          <h3 className="text-lg font-semibold">
            {pending ? "Waiting for approval on the phone" : PAYMENT_STATUS_LABEL[waiting.status]}
          </h3>
          <p className="text-mute max-w-[360px] text-sm leading-normal">
            {pending
              ? "The payer has a prompt on their phone. This updates by itself once they approve or decline. You can close this and carry on."
              : paid
                ? `Receipt ${waiting.receiptNumber ?? "issued"}.`
                : (waiting.message ?? "The payment did not go through. You can try again.")}
          </p>
        </div>
        <DrawerActions>
          {!pending && !paid ? (
            <AppButton variant="secondary" onClick={() => setWaiting(null)}>
              Try again
            </AppButton>
          ) : (
            <span />
          )}
          <AppButton onClick={onDone}>{pending ? "Close" : "Done"}</AppButton>
        </DrawerActions>
      </div>
    );
  }

  return (
    <form
      ref={form}
      aria-label="Take a payment"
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
      {mobileMoney && (
        <div
          role="radiogroup"
          aria-label="How it is paid"
          className="bg-soft flex rounded-full p-1"
        >
          {(
            [
              ["mobile", "Request by mobile money"],
              ["manual", "Record a payment"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                "h-10 flex-1 rounded-full px-3 text-[13px] font-semibold transition-colors",
                mode === value ? "bg-ink text-shell" : "hover:bg-line",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {fixed ? (
        <p className="text-mute pt-3 text-sm">
          {`For ${target.label}. ${target.kind === "invoice" ? "Still owing" : "Amount"}: ${fmt.money(target.amount)}.`}
        </p>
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
      {!fixed && (
        <PillField name="purpose" label="What it is for" maxLength={80} error={errors.purpose} />
      )}
      <PillField
        name="amount"
        label={fixed ? `Amount (${fmt.symbol}), if different` : `Amount (${fmt.symbol})`}
        inputMode="decimal"
        defaultValue={fixed && mode === "manual" ? String(fmt.major(target.amount)) : undefined}
        key={`amount-${mode}`}
        error={errors.amount}
        help={mode === "mobile" ? "Whole kwacha only, like 250." : undefined}
      />
      {mode === "mobile" ? (
        <PillField
          name="phone"
          label={
            target.kind === "pledge" && target.hasPhone
              ? "Mobile money number, if different"
              : "Mobile money number"
          }
          type="tel"
          inputMode="tel"
          autoComplete="off"
          error={errors.phone}
          help="MTN, Airtel or Zamtel, like 0971234567. The payer approves on this phone."
        />
      ) : (
        <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 pt-3">
            <span className={cn("text-[13px] font-semibold", errors.method && "text-danger")}>
              How it was paid
            </span>
            <select name="method" defaultValue="CASH" className={SELECT_CLASS}>
              {MANUAL_METHODS.map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABEL[m]}
                </option>
              ))}
            </select>
            {errors.method && <span className="text-danger pl-1 text-xs">{errors.method}</span>}
          </label>
          <PillField
            name="paidOn"
            type="date"
            label="Date paid"
            defaultValue={today}
            max={today}
            error={errors.paidOn}
          />
        </div>
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {mode === "mobile" ? "Send request" : "Record payment"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
