"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Loader2, Receipt, Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import type { Formatter } from "@/lib/format";
import { formatZMW } from "@/lib/money";
import { PLANS } from "@/lib/plans";
import { cn } from "@/lib/utils";
import {
  changePlanAction,
  checkPaymentAction,
  startPaymentAction,
} from "@/modules/billing/actions";
import {
  NETWORK_LABEL,
  PAYABLE_PLANS,
  PAYMENT_POLL_MS,
  networkOf,
  normaliseMsisdn,
  type PayablePlan,
} from "@/modules/billing/service";
import {
  KIND_LABEL,
  STATUS_LABEL,
  methodLabel,
  type BillingView,
  type PaymentOutcome,
  type PaymentRow,
} from "@/modules/billing/types";

/**
 * Settings, Billing (E12-10), ADMINs only: where the organisation stands, paying for a month of
 * Starter or Growth by mobile money, switching plan, and every payment with its invoice number.
 */
export function BillingTab({ view }: { view: BillingView | "error" }) {
  const router = useRouter();
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load billing" onRetry={() => router.refresh()} />
      </section>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PlanSummary view={view} />
      {view.standing !== "ENTERPRISE" && view.standing !== "SUSPENDED" && (
        <section
          aria-labelledby="pay-heading"
          className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]"
        >
          <h2 id="pay-heading" className="text-lg font-semibold">
            {view.pending ? "Your payment" : payHeading(view)}
          </h2>
          {view.pending ? <PendingPayment payment={view.pending} /> : <PayForm view={view} />}
        </section>
      )}
      <PaymentsList payments={view.payments} />
    </div>
  );
}

function payHeading(view: BillingView): string {
  if (view.standing === "PAID") return "Renew or upgrade";
  if (view.standing === "GRACE") return "Renew your plan";
  return "Pay for a plan";
}

/** One line on where the organisation stands, and what happens next. */
/** Prices stay in kwacha (`formatZMW`); dates are in the organisation's time zone (E12-16). */
function standingText(view: BillingView, fmt: Formatter): { title: string; text: string } {
  const plan = PLANS[view.plan].name;
  const until = view.paidUntil ? fmt.date(view.paidUntil) : null;
  switch (view.standing) {
    case "TRIAL":
      return {
        title: `Free trial of ${plan}`,
        text: `The trial ends on ${fmt.date(view.trialEndsAt!)}. Pay before then and the paid month starts when the trial ends, so you lose no trial days.`,
      };
    case "TRIAL_ENDED":
      return {
        title: "The free trial has ended",
        text: `${view.name} is read-only until a plan is paid for. It opens again as soon as the payment is confirmed.`,
      };
    case "PAID":
      return {
        title: `${plan}, paid until ${until}`,
        text: view.nextPlan
          ? `${PLANS[view.nextPlan].name} starts at the renewal. Until then everything in ${plan} stays on.`
          : `Renew before ${until} to keep going without a gap.`,
      };
    case "GRACE":
      return {
        title: `${plan}: the paid month ended on ${until}`,
        text: `Everything still works until ${fmt.date(view.readOnlyFrom!)}. Renew before then, or ${view.name} becomes read-only.`,
      };
    case "LAPSED":
      return {
        title: `Payment overdue since ${until}`,
        text: `${view.name} is read-only until a plan is paid for. It opens again as soon as the payment is confirmed.`,
      };
    case "MANUAL":
      return {
        title: `${plan}, active`,
        text: "Billed by the BalloCRM team. You can also pay here by mobile money; the month starts today.",
      };
    case "ENTERPRISE":
      return {
        title: "Enterprise",
        text: "Your plan and billing are set up with the BalloCRM team. Talk to us to change anything.",
      };
    case "SUSPENDED":
      return { title: "Suspended", text: "Talk to the BalloCRM team." };
  }
}

function PlanSummary({ view }: { view: BillingView }) {
  const fmt = useFormat();
  const { title, text } = standingText(view, fmt);
  const price = PLANS[view.plan].pricePerSeat;
  const seats = Math.max(1, view.activeMembers);
  const readOnly = view.standing === "TRIAL_ENDED" || view.standing === "LAPSED";
  return (
    <section
      aria-labelledby="plan-heading"
      data-testid="billing-summary"
      className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="plan-heading" className="text-lg font-semibold">
          {title}
        </h2>
        {readOnly && <Pill strong>Read-only</Pill>}
      </div>
      <p className="text-mute max-w-[640px] text-sm">{text}</p>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="bg-soft rounded-2xl px-4 py-3">
          <dt className="text-mute text-xs">Plan</dt>
          <dd className="font-semibold">{PLANS[view.plan].name}</dd>
        </div>
        <div className="bg-soft rounded-2xl px-4 py-3">
          <dt className="text-mute text-xs">Active members</dt>
          <dd className="font-semibold">{view.activeMembers}</dd>
        </div>
        <div className="bg-soft rounded-2xl px-4 py-3">
          <dt className="text-mute text-xs">A month</dt>
          <dd className="font-semibold">
            {price === null
              ? "Talk to us"
              : `${formatZMW(seats * price)} (${seats} x ${formatZMW(price)})`}
          </dd>
        </div>
      </dl>
      <PlanSwitch view={view} />
    </section>
  );
}

/** Switching plan without paying: during the trial, or a cheaper plan at the renewal. */
function PlanSwitch({ view }: { view: BillingView }) {
  const [busy, start] = useTransition();
  const other: PayablePlan = view.plan === "GROWTH" ? "STARTER" : "GROWTH";
  let action: { plan: string; label: string } | null = null;
  if (view.standing === "TRIAL" && view.plan !== "ENTERPRISE") {
    action = { plan: other, label: `Switch the trial to ${PLANS[other].name}` };
  } else if (view.standing === "PAID" && view.nextPlan) {
    action = { plan: view.plan, label: `Keep ${PLANS[view.plan].name}` };
  } else if (view.standing === "PAID" && view.plan === "GROWTH") {
    action = { plan: "STARTER", label: "Switch to Starter at renewal" };
  }
  if (!action) return null;
  const { plan, label } = action;
  return (
    <div>
      <AppButton
        variant="secondary"
        size="sm"
        loading={busy}
        onClick={() =>
          start(async () => {
            const res = await changePlanAction(plan);
            if (!res.ok) {
              notify.error(res.error.message);
              return;
            }
            const name = PLANS[res.data.plan as PayablePlan]?.name ?? res.data.plan;
            if (res.data.effect === "NOW") notify.success(`The trial is now on ${name}`);
            else if (res.data.effect === "AT_RENEWAL")
              notify.success("Starter starts at the renewal");
            else notify.success(`Staying on ${name}`);
          })
        }
      >
        {label}
      </AppButton>
    </div>
  );
}

function PayForm({ view }: { view: BillingView }) {
  const router = useRouter();
  const fmt = useFormat();
  const firstPayable = PAYABLE_PLANS.find((p) => view.quotes[p].ok);
  const preferred: PayablePlan | undefined =
    view.plan !== "ENTERPRISE" && view.quotes[view.plan].ok ? view.plan : firstPayable;
  const [plan, setPlan] = useState<PayablePlan | undefined>(preferred);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, start] = useTransition();
  const chosen = plan ? view.quotes[plan] : null;
  const msisdn = normaliseMsisdn(phone);
  const network = msisdn ? networkOf(msisdn) : null;

  return (
    <form
      aria-label="Pay for a plan"
      noValidate
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!plan) return;
        if (!msisdn) {
          setError("Enter a Zambian mobile money number, like 097 123 4567.");
          return;
        }
        setError(undefined);
        start(async () => {
          const res = await startPaymentAction({ plan, phone });
          if (!res.ok) {
            if (res.error.fields?.phone) setError(res.error.fields.phone);
            else notify.error(res.error.message);
            return;
          }
          if (res.data.status === "FAILED") notify.error(res.data.message ?? "The payment failed.");
          router.refresh();
        });
      }}
    >
      <fieldset className="grid min-w-0 gap-3 md:grid-cols-3">
        <legend className="sr-only">Plan</legend>
        {PAYABLE_PLANS.map((p) => {
          const q = view.quotes[p];
          return (
            <label
              key={p}
              className={cn(
                "bg-soft relative flex cursor-pointer flex-col gap-1 rounded-[22px] border-[1.5px] p-4 transition-colors",
                plan === p ? "border-ink bg-card" : "border-transparent",
                !q.ok && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name="plan"
                value={p}
                checked={plan === p}
                disabled={!q.ok}
                onChange={() => setPlan(p)}
                className="peer sr-only"
              />
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold">{PLANS[p].name}</span>
                {plan === p && <Check aria-hidden className="size-4" />}
              </span>
              <span className="text-mute text-xs">
                {formatZMW(PLANS[p].pricePerSeat!)} per user a month, up to {PLANS[p].seats} users
              </span>
              <span className="mt-1 text-sm">
                {q.ok ? (
                  <>
                    <span className="font-semibold">{formatZMW(q.amount)}</span> for {q.seats}{" "}
                    {q.seats === 1 ? "user" : "users"}
                  </>
                ) : (
                  q.message
                )}
              </span>
              <span className="pointer-events-none absolute inset-0 rounded-[22px] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ink,currentColor)]" />
            </label>
          );
        })}
        <div className="bg-soft flex flex-col gap-1 rounded-[22px] p-4">
          <span className="font-semibold">Enterprise</span>
          <span className="text-mute text-xs">Unlimited users, guided onboarding</span>
          <Link
            href="/enquiry"
            className="mt-1 inline-flex items-center gap-1 text-sm font-semibold underline"
          >
            Talk to us
            <ArrowUpRight aria-hidden className="size-3.5" />
          </Link>
        </div>
      </fieldset>

      {chosen?.ok && (
        <div data-testid="billing-quote" className="bg-soft rounded-[22px] px-4 py-3 text-sm">
          <p>
            {chosen.seats} {chosen.seats === 1 ? "user" : "users"} x{" "}
            {formatZMW(chosen.pricePerSeat)} = {formatZMW(chosen.subtotal)}
          </p>
          {chosen.credit > 0 && (
            <p>Less {formatZMW(chosen.credit)} for the unused part of this month</p>
          )}
          <p className="font-semibold">
            {formatZMW(chosen.amount)} for {fmt.dateRange(chosen.periodStart, chosen.periodEnd)}
          </p>
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-3 md:flex-row md:items-start">
        <PillField
          name="phone"
          label="Mobile money number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setError(undefined);
          }}
          error={error}
          help={
            network
              ? `${NETWORK_LABEL[network]}. You approve the payment on this phone.`
              : "MTN, Airtel or Zamtel. You approve the payment on this phone."
          }
          className="md:max-w-[360px] md:flex-1"
        />
        <AppButton
          type="submit"
          variant="hero"
          icon={Smartphone}
          loading={busy}
          disabled={!chosen?.ok}
          className="md:mt-[22px] md:h-[50px]"
        >
          {chosen?.ok ? `Pay ${formatZMW(chosen.amount)}` : "Pay"}
        </AppButton>
      </div>
      <p className="text-mute text-xs">
        We never see or keep your PIN or wallet details: you approve the payment on your phone with
        your network.
      </p>
    </form>
  );
}

/** A payment waiting for the payer: checked every few seconds until it settles. */
function PendingPayment({ payment }: { payment: PaymentRow }) {
  const router = useRouter();
  const [checking, start] = useTransition();
  /** The outcome once known, shown at once while the page reloads its data. */
  const [settled, setSettled] = useState<PaymentOutcome | null>(null);
  const done = useRef(false);

  const announce = useRef((o: PaymentOutcome) => {
    if (done.current || o.status === "PENDING") return false;
    done.current = true;
    setSettled(o);
    if (o.status === "PAID") notify.success("Payment received");
    else notify.error(o.message ?? STATUS_LABEL[o.status]);
    router.refresh();
    return true;
  });

  // One check at a time: the next is asked PAYMENT_POLL_MS after the last answer, so a slow
  // server never has a queue of checks piling up.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped || done.current) return;
      const res = await checkPaymentAction(payment.id).catch(() => null);
      if (res?.ok) announce.current(res.data);
      if (!stopped && !done.current) timer = setTimeout(poll, PAYMENT_POLL_MS);
    };
    timer = setTimeout(poll, PAYMENT_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [payment.id]);

  if (settled) {
    return (
      <div role="status" data-testid="billing-pending" className="bg-soft rounded-[22px] p-4">
        <p className="flex items-center gap-2 text-sm font-semibold">
          {settled.status === "PAID" ? <Check aria-hidden className="size-4" /> : null}
          {settled.status === "PAID"
            ? `Payment of ${formatZMW(payment.amount)} received. Updating your plan...`
            : `${STATUS_LABEL[settled.status]}: ${settled.message ?? "nothing was charged."}`}
        </p>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-testid="billing-pending"
      className="border-ink flex flex-col gap-3 rounded-[22px] border-[1.5px] p-4"
    >
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Loader2 aria-hidden className="size-4 animate-spin" />
        Approve {formatZMW(payment.amount)} on the phone ending{" "}
        {payment.accountMasked.replace(/\*/g, "")}
      </p>
      <p className="text-mute text-sm">
        Your network has sent a prompt for {PLANS[payment.plan].name}, {payment.seats}{" "}
        {payment.seats === 1 ? "user" : "users"}. Enter your PIN there. This page updates by itself
        once the payment is confirmed; nothing changes if it is declined.
      </p>
      <div>
        <AppButton
          variant="tertiary"
          size="sm"
          loading={checking}
          onClick={() =>
            start(async () => {
              const res = await checkPaymentAction(payment.id);
              if (!res.ok) notify.error(res.error.message);
              else if (!announce.current(res.data)) notify.info("Still waiting for approval");
            })
          }
        >
          Check now
        </AppButton>
      </div>
    </div>
  );
}

function PaymentsList({ payments }: { payments: PaymentRow[] }) {
  const fmt = useFormat();
  return (
    <section
      aria-labelledby="payments-heading"
      className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
    >
      <h2 id="payments-heading" className="text-lg font-semibold">
        Invoices and payments
      </h2>
      {payments.length === 0 ? (
        <div className="bg-soft flex items-center gap-3 rounded-2xl px-4 py-5 text-sm">
          <Receipt aria-hidden className="text-mute size-5 shrink-0" />
          <p className="text-mute">
            No payments yet. Each payment appears here with its invoice number once it is confirmed.
          </p>
        </div>
      ) : (
        <ul aria-label="Payments" className="flex flex-col gap-1.5">
          {payments.map((p) => (
            <li
              key={p.id}
              data-payment-row
              className="bg-soft flex flex-col gap-1 rounded-2xl px-4 py-3 text-sm md:flex-row md:items-center md:gap-4"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {p.invoiceNumber ?? "No invoice yet"} · {PLANS[p.plan].name}, {p.seats}{" "}
                  {p.seats === 1 ? "user" : "users"}
                  {p.kind === "NEW" ? "" : ` (${KIND_LABEL[p.kind].toLowerCase()})`}
                </span>
                <span className="text-mute block truncate text-xs">
                  {fmt.dateRange(p.periodStart, p.periodEnd)} · {methodLabel(p)} ·{" "}
                  {fmt.date(p.confirmedAt ?? p.createdAt)}
                </span>
                {p.failureReason && p.status !== "PAID" && (
                  <span className="text-mute block text-xs">{p.failureReason}</span>
                )}
              </span>
              <span className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">{formatZMW(p.amount)}</span>
                <Pill strong={p.status === "PAID"}>{STATUS_LABEL[p.status]}</Pill>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
