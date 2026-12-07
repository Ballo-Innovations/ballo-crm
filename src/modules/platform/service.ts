// platform module - the platform admin console (E12-14): Ballo staff see every organisation
// and suspend, reactivate, re-plan or re-date one.
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { OrganisationStatus, type Plan } from "@prisma/client";

import { organisationAccess } from "@/lib/organisation-access";

const DAY_MS = 86_400_000;

/** The most days one extension may add to a trial. */
export const TRIAL_EXTENSION_MAX_DAYS = 90;

/** What the console knows about an organisation when it decides whether a command applies. */
export type OrganisationState = {
  status: OrganisationStatus;
  plan: Plan;
  trialEndsAt: Date | null;
  /** The end of the last paid month (E12-10); null when nothing was paid through BalloCRM. */
  paidUntil?: Date | null;
  /** The status it had when it was suspended; what reactivating gives back. */
  suspendedFrom: OrganisationStatus | null;
  /** BalloCRM's own organisation (PLATFORM_ORG_SLUG): the sales form writes to it. */
  isPlatformOrganisation: boolean;
};

export type ConsoleCommand =
  | { action: "suspend" }
  | { action: "reactivate" }
  | { action: "activate" }
  | { action: "endTrial" }
  | { action: "extendTrial"; days: number }
  | { action: "changePlan"; plan: Plan };

export type ConsoleAction = ConsoleCommand["action"];

export type OrganisationPatch = Partial<
  Pick<OrganisationState, "status" | "plan" | "trialEndsAt" | "suspendedFrom" | "paidUntil">
>;

export type CommandOutcome =
  { ok: true; patch: OrganisationPatch } | { ok: false; message: string };

const refuse = (message: string): CommandOutcome => ({ ok: false, message });
const change = (patch: OrganisationPatch): CommandOutcome => ({ ok: true, patch });

/** A trial that is still running: trialing, with no end date or one still ahead. */
function trialRunning(org: OrganisationState, now: Date): boolean {
  return (
    org.status === OrganisationStatus.TRIALING &&
    (org.trialEndsAt === null || org.trialEndsAt.getTime() > now.getTime())
  );
}

/**
 * The new end of a trial extended by `days`: counted from the current end while the trial is
 * still running, and from now once it has ended, so "7 more days" always means seven usable days.
 */
export function extendedTrialEnd(trialEndsAt: Date | null, days: number, now: Date): Date {
  const from = Math.max(trialEndsAt?.getTime() ?? 0, now.getTime());
  return new Date(from + days * DAY_MS);
}

/** One rule per command: what it changes, or why it does not apply to this organisation. */
const RULES: {
  [A in ConsoleAction]: (
    org: OrganisationState,
    command: Extract<ConsoleCommand, { action: A }>,
    now: Date,
  ) => CommandOutcome;
} = {
  suspend: (org) => {
    if (org.status === OrganisationStatus.SUSPENDED) return refuse("It is already suspended.");
    if (org.isPlatformOrganisation) {
      return refuse("This is BalloCRM's own organisation. It cannot be suspended.");
    }
    return change({ status: OrganisationStatus.SUSPENDED, suspendedFrom: org.status });
  },
  reactivate: (org) => {
    if (org.status !== OrganisationStatus.SUSPENDED) return refuse("It is not suspended.");
    // Back to what it was. One suspended by hand in the database has nothing recorded: active.
    return change({
      status: org.suspendedFrom ?? OrganisationStatus.ACTIVE,
      suspendedFrom: null,
    });
  },
  // Made active by hand (paid outside BalloCRM): no paid month to run out, so paidUntil is
  // cleared. An ACTIVE one whose paid month has lapsed (E12-10) can be activated the same way.
  activate: (org, _command, now) => {
    if (org.status === OrganisationStatus.SUSPENDED) return refuse("Reactivate it first.");
    if (org.status === OrganisationStatus.ACTIVE && organisationAccess(org, now) === "FULL") {
      return refuse("It is already active.");
    }
    const active = { status: OrganisationStatus.ACTIVE };
    return change(org.paidUntil ? { ...active, paidUntil: null } : active);
  },
  endTrial: (org, _command, now) => {
    if (!trialRunning(org, now)) return refuse("It has no running trial to end.");
    return change({ trialEndsAt: now });
  },
  extendTrial: (org, command, now) => {
    if (org.status === OrganisationStatus.SUSPENDED) return refuse("Reactivate it first.");
    if (org.status === OrganisationStatus.ACTIVE) {
      return refuse("It is active, so it has no trial to extend.");
    }
    return change({ trialEndsAt: extendedTrialEnd(org.trialEndsAt, command.days, now) });
  },
  changePlan: (org, command) => {
    if (org.plan === command.plan) return refuse("It is already on that plan.");
    return change({ plan: command.plan });
  },
};

/** What a console command changes on this organisation, or why it is refused. */
export function applyCommand(
  org: OrganisationState,
  command: ConsoleCommand,
  now: Date,
): CommandOutcome {
  const rule = RULES[command.action] as (
    org: OrganisationState,
    command: ConsoleCommand,
    now: Date,
  ) => CommandOutcome;
  return rule(org, command, now);
}

/** The commands the console offers for this organisation: the ones that would not be refused. */
export function availableActions(org: OrganisationState, now: Date): ConsoleAction[] {
  const probes: ConsoleCommand[] = [
    { action: "suspend" },
    { action: "reactivate" },
    { action: "activate" },
    { action: "extendTrial", days: 1 },
    { action: "endTrial" },
  ];
  return [
    ...probes.filter((command) => applyCommand(org, command, now).ok).map((c) => c.action),
    "changePlan",
  ];
}

/** Totals for the line above the table. */
export function summarise(rows: readonly { status: OrganisationStatus; readOnly: boolean }[]): {
  total: number;
  trialing: number;
  active: number;
  suspended: number;
  readOnly: number;
} {
  const count = (status: OrganisationStatus) => rows.filter((r) => r.status === status).length;
  return {
    total: rows.length,
    trialing: count(OrganisationStatus.TRIALING),
    active: count(OrganisationStatus.ACTIVE),
    suspended: count(OrganisationStatus.SUSPENDED),
    readOnly: rows.filter((r) => r.readOnly).length,
  };
}

// ---------- Promo codes (sign-up with full access) ----------

/** Shown when the code field is empty. */
export const PROMO_EMPTY_MESSAGE = "Enter a code first.";
/** One message for every refusal, so the form does not tell a guesser which codes exist. */
export const PROMO_INVALID_MESSAGE = "That code isn't valid or has expired.";

/** Letters, digits and dashes, 3 to 40 of them, once spaces are gone and it is upper case. */
export const PROMO_CODE_PATTERN = /^[A-Z0-9-]{3,40}$/;

/** What people typed, as it is stored: no spaces, upper case. */
export function normalisePromoCode(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

/** What decides whether a code can still be redeemed. */
export type PromoCodeState = {
  active: boolean;
  expiresAt: Date | null;
  maxRedemptions: number | null;
  redemptions: number;
};

/** True when the code exists, is switched on, has not expired and has uses left. */
export function promoCodeUsable(code: PromoCodeState | null, now: Date): boolean {
  if (!code || !code.active) return false;
  if (code.expiresAt && now.getTime() >= code.expiresAt.getTime()) return false;
  if (code.maxRedemptions !== null && code.redemptions >= code.maxRedemptions) return false;
  return true;
}

/** "Natasha Mwanza" -> "Natasha's workspace": the name of a workspace left unnamed at sign-up. */
export function defaultWorkspaceName(personName: string): string {
  const first = personName.trim().split(/\s+/)[0] ?? "";
  return first ? `${first}'s workspace` : "My workspace";
}
