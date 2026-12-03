// billing module - paying for a plan (E12-10).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file. Prices and seat
// limits come from src/lib/plans.ts; what an organisation may do from src/lib/organisation-access.
//
// The rules, in one place (ADR-005 "Billing"):
//   - An ADMIN pays for Starter or Growth for one month, for every active member (at least one):
//     seats x pricePerSeat, in ngwee. Enterprise is priced with the customer: "talk to us".
//   - The first payment (on a trial, after a lapse, or after being made ACTIVE by hand) starts
//     the month when the trial ends if it is still running, else now.
//   - A renewal, while the paid month runs or within its grace period, starts where it ends.
//   - A dearer plan while the month runs (upgrade) starts now; the unused part of the month is
//     credited, to whole kwacha, so at least K1 is still charged.
//   - A cheaper plan is scheduled for the renewal (nothing changes until then) and is what the
//     renewal is for. Once the month has ended any plan may be paid for.
//   - A payment confirmed by the provider makes the organisation ACTIVE on the plan paid for,
//     with paidUntil at the end of the month paid; a failed or abandoned one changes nothing.

import { OrganisationStatus, type PaymentKind, type Plan } from "@prisma/client";

import { graceEndsAt, organisationAccess } from "@/lib/organisation-access";
import { PLANS, seatLimit } from "@/lib/plans";

/** A payment the payer has not approved this long after it was asked for is abandoned. */
export const ABANDON_AFTER_MS = 15 * 60_000;

/** How often the Billing tab asks whether a pending payment has been approved. */
export const PAYMENT_POLL_MS = 3_000;

/** The plans that can be paid for here: Enterprise is "talk to us". */
export const PAYABLE_PLANS = ["STARTER", "GROWTH"] as const satisfies readonly Plan[];
export type PayablePlan = (typeof PAYABLE_PLANS)[number];

export const ENTERPRISE_MESSAGE =
  "Enterprise is priced with you. Talk to the BalloCRM team to set it up.";

// ---------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------

/**
 * `months` calendar months after `from`, same time of day (UTC). A day the target month does not
 * have becomes its last day: 31 January + 1 month = 28 or 29 February.
 */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

// ---------------------------------------------------------------------------------------------
// Mobile money numbers
// ---------------------------------------------------------------------------------------------

export type MobileNetwork = "MTN" | "AIRTEL" | "ZAMTEL";

export const NETWORK_LABEL: Record<MobileNetwork, string> = {
  MTN: "MTN MoMo",
  AIRTEL: "Airtel Money",
  ZAMTEL: "Zamtel Kwacha",
};

/** Zambian mobile prefixes (after 260): MTN 96 76, Airtel 97 77 57, Zamtel 95 75. */
const PREFIX_NETWORK: Record<string, MobileNetwork> = {
  "96": "MTN",
  "76": "MTN",
  "97": "AIRTEL",
  "77": "AIRTEL",
  "57": "AIRTEL",
  "95": "ZAMTEL",
  "75": "ZAMTEL",
};

/**
 * A Zambian mobile number as 260XXXXXXXXX, the form Lipila takes, or null. Accepts 0971234567,
 * 971234567, 260971234567 and +260 97 123 4567, with spaces or dashes.
 */
export function normaliseMsisdn(input: string): string | null {
  const compact = input.trim().replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(compact)) return null;
  const digits = compact.replace(/^\+/, "");
  let local: string;
  if (digits.length === 12 && digits.startsWith("260")) local = digits.slice(3);
  else if (digits.length === 10 && digits.startsWith("0")) local = digits.slice(1);
  else if (digits.length === 9) local = digits;
  else return null;
  return PREFIX_NETWORK[local.slice(0, 2)] ? `260${local}` : null;
}

/** The network of a number from `normaliseMsisdn`, or null. */
export function networkOf(msisdn: string): MobileNetwork | null {
  return PREFIX_NETWORK[msisdn.slice(3, 5)] ?? null;
}

/** All but the last three digits hidden: what we keep of the payer's number. */
export function maskMsisdn(msisdn: string): string {
  return `${"*".repeat(Math.max(0, msisdn.length - 3))}${msisdn.slice(-3)}`;
}

// ---------------------------------------------------------------------------------------------
// What is paid for
// ---------------------------------------------------------------------------------------------

export type BillingOrg = {
  status: OrganisationStatus;
  plan: Plan;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  nextPlan: Plan | null;
};

/** The most recent PAID payment: what an upgrade's credit is worked out from. */
export type LastPaid = { amount: number; periodStart: Date; periodEnd: Date } | null;

export type Quote = {
  ok: true;
  kind: PaymentKind;
  plan: PayablePlan;
  seats: number;
  pricePerSeat: number;
  /** seats x pricePerSeat, ngwee. */
  subtotal: number;
  /** Ngwee off for the unused part of the current month (an upgrade). */
  credit: number;
  /** Ngwee to pay: subtotal - credit, always a whole number of kwacha. */
  amount: number;
  periodStart: Date;
  periodEnd: Date;
};

export type Refusal = { ok: false; message: string };

const refuse = (message: string): Refusal => ({ ok: false, message });

function price(plan: Plan): number {
  return PLANS[plan].pricePerSeat ?? Number.POSITIVE_INFINITY;
}

/**
 * A paid month that still counts: ACTIVE with a paidUntil whose grace period has not ended.
 * Null when the organisation is on a trial, lapsed, Enterprise or made ACTIVE by hand.
 */
export function currentPaidMonth(org: BillingOrg, now: Date): { paidUntil: Date } | null {
  if (org.status !== OrganisationStatus.ACTIVE || !org.paidUntil) return null;
  return now.getTime() < graceEndsAt(org.paidUntil).getTime() ? { paidUntil: org.paidUntil } : null;
}

/** Seats billed: every active member, at least one; refused when the plan allows fewer. */
function seatsFor(plan: PayablePlan, activeMembers: number): number | Refusal {
  const seats = Math.max(1, activeMembers);
  const limit = seatLimit(plan);
  if (limit !== null && seats > limit) {
    return refuse(
      `${PLANS[plan].name} allows up to ${limit} active members and you have ${seats}. Deactivate members in Users & Roles, or choose a bigger plan.`,
    );
  }
  return seats;
}

/** Ngwee rounded down to whole kwacha. */
const wholeKwacha = (ngwee: number) => Math.floor(ngwee / 100) * 100;

/**
 * The unused value of the current month: the part of the last payment's own month that is still
 * ahead (never before now, never past what is paid), at what that month cost, to whole kwacha.
 * It is never more than was paid, and never so much that less than K1 is left to pay.
 */
export function upgradeCredit(lastPaid: LastPaid, paidUntil: Date, now: Date, subtotal: number) {
  if (!lastPaid) return 0;
  const length = lastPaid.periodEnd.getTime() - lastPaid.periodStart.getTime();
  const from = Math.max(now.getTime(), lastPaid.periodStart.getTime());
  const to = Math.min(paidUntil.getTime(), lastPaid.periodEnd.getTime());
  const left = to - from;
  if (length <= 0 || left <= 0) return 0;
  const credit = Math.min(wholeKwacha((lastPaid.amount * left) / length), lastPaid.amount);
  return Math.max(0, Math.min(credit, subtotal - 100));
}

/** What paying for `plan` now would charge and cover, or why it cannot be paid for. */
export function quote(input: {
  org: BillingOrg;
  plan: Plan;
  activeMembers: number;
  lastPaid: LastPaid;
  now: Date;
}): Quote | Refusal {
  const { org, plan, activeMembers, lastPaid, now } = input;
  if (plan === "ENTERPRISE") return refuse(ENTERPRISE_MESSAGE);
  if (org.status === OrganisationStatus.SUSPENDED) {
    return refuse("This organisation is suspended.");
  }
  if (org.plan === "ENTERPRISE" && org.status === OrganisationStatus.ACTIVE) {
    return refuse("This organisation is on Enterprise. Talk to the BalloCRM team to change it.");
  }
  const seats = seatsFor(plan, activeMembers);
  if (typeof seats !== "number") return seats;
  const pricePerSeat = PLANS[plan].pricePerSeat!;
  const subtotal = seats * pricePerSeat;
  const priced = (kind: PaymentKind, periodStart: Date, credit = 0): Quote => ({
    ok: true,
    kind,
    plan,
    seats,
    pricePerSeat,
    subtotal,
    credit,
    amount: subtotal - credit,
    periodStart,
    periodEnd: addMonths(periodStart, 1),
  });

  const month = currentPaidMonth(org, now);
  if (!month) {
    const trialRunning =
      org.status === OrganisationStatus.TRIALING &&
      org.trialEndsAt !== null &&
      org.trialEndsAt.getTime() > now.getTime();
    return priced("NEW", trialRunning ? org.trialEndsAt! : now);
  }

  const running = now.getTime() < month.paidUntil.getTime();
  if (running && price(plan) > price(org.plan)) {
    return priced("UPGRADE", now, upgradeCredit(lastPaid, month.paidUntil, now, subtotal));
  }
  if (running && price(plan) < price(org.plan)) {
    return refuse(
      `${PLANS[plan].name} can start when the paid month ends. Schedule the switch, then pay for it from then.`,
    );
  }
  // The same plan while the month runs, or any plan once it has ended: the next month.
  return priced("RENEWAL", month.paidUntil);
}

// ---------------------------------------------------------------------------------------------
// Changing plan without paying
// ---------------------------------------------------------------------------------------------

export type PlanChange =
  | { ok: true; effect: "NOW"; patch: { plan: Plan } }
  | { ok: true; effect: "AT_RENEWAL"; patch: { nextPlan: Plan } }
  | { ok: true; effect: "CANCELLED"; patch: { nextPlan: null } }
  | Refusal;

/**
 * Switching plan without a payment: during a running trial it takes effect at once (the trial
 * tries that plan); while a paid month runs a cheaper plan is scheduled for the renewal, and
 * choosing the current plan again cancels that. A dearer plan while paid is an upgrade, which is
 * paid for; after the trial or the month, paying for the plan wanted is the way.
 */
export function planChange(input: {
  org: BillingOrg;
  plan: Plan;
  activeMembers: number;
  now: Date;
}): PlanChange {
  const { org, plan, activeMembers, now } = input;
  if (plan === "ENTERPRISE") return refuse(ENTERPRISE_MESSAGE);
  if (org.status === OrganisationStatus.SUSPENDED) {
    return refuse("This organisation is suspended.");
  }
  const seats = seatsFor(plan, activeMembers);
  if (typeof seats !== "number") return seats;
  const name = PLANS[plan].name;

  if (org.status === OrganisationStatus.TRIALING) {
    if (organisationAccess(org, now) !== "FULL") {
      return refuse(`The trial has ended. Pay for ${name} to keep working on it.`);
    }
    if (org.plan === plan) return refuse(`The trial is already on ${name}.`);
    return { ok: true, effect: "NOW", patch: { plan } };
  }

  const month = currentPaidMonth(org, now);
  if (!month || now.getTime() >= month.paidUntil.getTime()) {
    return refuse(`Pay for ${name} below; it starts as soon as the payment is confirmed.`);
  }
  if (plan === org.plan) {
    if (org.nextPlan) return { ok: true, effect: "CANCELLED", patch: { nextPlan: null } };
    return refuse(`You are already on ${name}.`);
  }
  if (price(plan) > price(org.plan)) {
    return refuse(`Pay for ${name} below; it starts as soon as the payment is confirmed.`);
  }
  if (org.nextPlan === plan) return refuse(`${name} is already scheduled for the renewal.`);
  return { ok: true, effect: "AT_RENEWAL", patch: { nextPlan: plan } };
}

// ---------------------------------------------------------------------------------------------
// Confirming
// ---------------------------------------------------------------------------------------------

export type OrganisationPaymentPatch = {
  status?: OrganisationStatus;
  suspendedFrom?: OrganisationStatus;
  plan: Plan;
  paidUntil: Date;
  nextPlan: null;
};

/**
 * What a confirmed payment does to its organisation: ACTIVE on the plan paid for, paid until the
 * later of what it had and the month paid for, nothing scheduled. A suspended organisation stays
 * suspended and is ACTIVE when reactivated. Applying it twice changes nothing more, which is what
 * lets a confirmation that stopped half way be finished by the next status check.
 */
export function confirmationPatch(
  org: Pick<BillingOrg, "status" | "paidUntil">,
  payment: { plan: Plan; periodEnd: Date },
): OrganisationPaymentPatch {
  const paidUntil = new Date(Math.max(org.paidUntil?.getTime() ?? 0, payment.periodEnd.getTime()));
  const base = { plan: payment.plan, paidUntil, nextPlan: null } as const;
  return org.status === OrganisationStatus.SUSPENDED
    ? { ...base, suspendedFrom: OrganisationStatus.ACTIVE }
    : { ...base, status: OrganisationStatus.ACTIVE };
}

/** True when the organisation does not yet reflect this paid payment (a half-done confirm). */
export function needsConfirmation(
  org: Pick<BillingOrg, "status" | "paidUntil" | "plan">,
  payment: { plan: Plan; periodEnd: Date },
): boolean {
  if (!org.paidUntil || org.paidUntil.getTime() < payment.periodEnd.getTime()) return true;
  return org.status === OrganisationStatus.TRIALING;
}

/** Does what the provider reports match what we asked for? Missing values are not a mismatch. */
export function matchesAmount(
  payment: { amount: number; currency: string },
  reported: { amount?: number; currency?: string },
): boolean {
  if (reported.amount !== undefined && reported.amount !== payment.amount) return false;
  if (reported.currency !== undefined && reported.currency.toUpperCase() !== payment.currency) {
    return false;
  }
  return true;
}

/** A pending payment nobody approved within ABANDON_AFTER_MS. */
export function isStale(payment: { createdAt: Date }, now: Date): boolean {
  return now.getTime() - payment.createdAt.getTime() >= ABANDON_AFTER_MS;
}

/** INV-2026-0007: the year it was paid and its number among the organisation's invoices. */
export function invoiceNumber(year: number, sequence: number): string {
  return `INV-${year}-${String(sequence).padStart(4, "0")}`;
}

/** Our reference for a payment: unique across the platform, safe in a URL, under 40 characters. */
export function paymentReference(now: Date, random: string): string {
  return `BCRM-${now.getTime().toString(36).toUpperCase()}-${random.toUpperCase()}`;
}

/** What the payer reads on their phone. */
export function narration(plan: PayablePlan, seats: number): string {
  return `BalloCRM ${PLANS[plan].name}, ${seats} ${seats === 1 ? "user" : "users"}, 1 month`;
}

// ---------------------------------------------------------------------------------------------
// The state the Billing tab describes
// ---------------------------------------------------------------------------------------------

export type BillingStanding =
  "TRIAL" | "TRIAL_ENDED" | "PAID" | "GRACE" | "LAPSED" | "MANUAL" | "ENTERPRISE" | "SUSPENDED";

/** One word for where the organisation stands, for the Billing tab's heading. */
export function standing(org: BillingOrg, now: Date): BillingStanding {
  if (org.status === OrganisationStatus.SUSPENDED) return "SUSPENDED";
  if (org.plan === "ENTERPRISE") return "ENTERPRISE";
  if (org.status === OrganisationStatus.TRIALING) {
    return organisationAccess(org, now) === "FULL" ? "TRIAL" : "TRIAL_ENDED";
  }
  if (!org.paidUntil) return "MANUAL";
  if (now.getTime() < org.paidUntil.getTime()) return "PAID";
  return now.getTime() < graceEndsAt(org.paidUntil).getTime() ? "GRACE" : "LAPSED";
}
