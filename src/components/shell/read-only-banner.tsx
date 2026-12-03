import Link from "next/link";
import { ArrowRight, Lock } from "lucide-react";

import { CONTINUE_PATH } from "@/lib/organisation-access";

/**
 * Shown on every app page while the organisation is read-only: its free trial has ended unpaid
 * (E12-11) or its paid month ran out past the grace period (E12-10). Everyone learns why nothing
 * can be changed; an admin also gets the way out, which is paying in Settings, Billing.
 */
export function ReadOnlyBanner({
  name,
  reason,
  endedOn,
  admin,
}: {
  name: string;
  reason: "TRIAL_ENDED" | "PAYMENT_OVERDUE";
  /** The day the trial or the paid month ended, as shown to people; null when not known. */
  endedOn: string | null;
  admin: boolean;
}) {
  const overdue = reason === "PAYMENT_OVERDUE";
  const title = overdue
    ? endedOn
      ? `The paid month ended on ${endedOn}`
      : "The paid month has ended"
    : endedOn
      ? `The free trial ended on ${endedOn}`
      : "The free trial has ended";
  return (
    <section
      role="status"
      aria-label={overdue ? "Payment overdue" : "Free trial ended"}
      data-testid="read-only-banner"
      className="bg-card mx-3 mt-3 flex flex-col gap-3 rounded-[22px] p-4 md:mx-7 md:flex-row md:items-center md:gap-4 md:px-5"
    >
      <span aria-hidden className="bg-soft grid size-10 shrink-0 place-items-center rounded-full">
        <Lock className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-mute mt-0.5 text-sm">
          {name} is read-only. Everyone can still sign in, read and export, but nothing can be added
          or changed.{" "}
          {admin
            ? "Pay for a plan to keep working; it opens again as soon as the payment is confirmed."
            : "To keep working, ask an admin to pay for a plan."}
        </p>
      </div>
      {admin && (
        <Link
          href={CONTINUE_PATH}
          className="bg-ink text-shell inline-flex h-11 shrink-0 items-center justify-center gap-2 self-start rounded-full px-5 text-sm font-semibold whitespace-nowrap transition-opacity hover:opacity-90 md:self-center"
        >
          Pay for a plan
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      )}
    </section>
  );
}
