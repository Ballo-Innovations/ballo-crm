// platform module - the platform admin console (E12-14): Ballo staff see every organisation
// and suspend, reactivate, re-plan or re-date one.
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { OrganisationStatus, type Plan } from "@prisma/client";

import { organisationAccess, type OrganisationAccess } from "@/lib/organisation-access";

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

/** The line above the table, in UK spelling (page review): "4 on the platform: 2 trialling, ...". */
export function summaryLine(s: ReturnType<typeof summarise>): string {
  return `${s.total} on the platform: ${s.trialing} trialling, ${s.active} active, ${s.suspended} suspended; ${s.readOnly} read-only (trial ended or payment overdue).`;
}

// ---------- The list's filters (page review) ----------

/** An organisation's status as the console shows it: its stored status and what it may do. */
export type ConsoleStatus = "trialing" | "trialEnded" | "active" | "overdue" | "suspended";

export const CONSOLE_STATUSES: readonly ConsoleStatus[] = [
  "trialing",
  "trialEnded",
  "active",
  "overdue",
  "suspended",
];

export const CONSOLE_STATUS_LABEL: Record<ConsoleStatus, string> = {
  trialing: "Trialling",
  trialEnded: "Trial ended",
  active: "Active",
  overdue: "Payment overdue",
  suspended: "Suspended",
};

export function consoleStatus(org: {
  status: OrganisationStatus;
  access: OrganisationAccess;
}): ConsoleStatus {
  if (org.status === OrganisationStatus.SUSPENDED) return "suspended";
  if (org.status === OrganisationStatus.ACTIVE) {
    return org.access === "READ_ONLY" ? "overdue" : "active";
  }
  return org.access === "READ_ONLY" ? "trialEnded" : "trialing";
}

/** "test" as a word of its own: "Walk Test 390 Agro", "kabwe-valley-university-test-2", "test2". */
const TEST_WORD = /(^|[^a-z])test([^a-z]|$)/i;

/**
 * Whether an organisation looks like a test, to leave out of the list unless asked for. The safe
 * rule: only when "test" is a word of its own in its name or slug, so "Testimony Church" and
 * "Contest Media" stay. BalloCRM's own organisation is never one.
 */
export function looksLikeTest(org: { name: string; slug: string }, platformSlug?: string): boolean {
  if (platformSlug && org.slug === platformSlug) return false;
  return TEST_WORD.test(org.name) || TEST_WORD.test(org.slug);
}

/** Whole days to the end of a trial, rounded up: 5 hours left is 1 day. */
export function trialDaysLeft(trialEndsAt: Date, now: Date): number {
  return Math.ceil((trialEndsAt.getTime() - now.getTime()) / DAY_MS);
}

/** A trial still running that ends within the next seven days: "Trial ends this week". */
export function trialEndsWithinWeek(
  org: { status: OrganisationStatus; trialEndsAt: Date | null },
  now: Date,
): boolean {
  if (org.status !== OrganisationStatus.TRIALING || !org.trialEndsAt) return false;
  const left = org.trialEndsAt.getTime() - now.getTime();
  return left > 0 && left <= 7 * DAY_MS;
}

export const trialLeftLabel = (days: number) => `${days} ${days === 1 ? "day" : "days"} left`;

/** What the list is narrowed to. Values combine with OR within a filter and AND across them. */
export type ConsoleListFilter = {
  q: string;
  statuses: readonly ConsoleStatus[];
  plans: readonly string[];
  /** Only running trials that end within the next seven days, the soonest first. */
  trialWeek: boolean;
  /** Organisations that look like tests are left out unless this is set. */
  showTests: boolean;
};

export function filterOrganisations<
  T extends {
    name: string;
    slug: string;
    plan: string;
    statusKey: ConsoleStatus;
    trialEndsThisWeek: boolean;
    trialEndsAtMs: number | null;
    test: boolean;
  },
>(rows: readonly T[], f: ConsoleListFilter): T[] {
  const q = f.q.trim().toLowerCase();
  const kept = rows.filter(
    (r) =>
      (f.showTests || !r.test) &&
      (!f.trialWeek || r.trialEndsThisWeek) &&
      (f.statuses.length === 0 || f.statuses.includes(r.statusKey)) &&
      (f.plans.length === 0 || f.plans.includes(r.plan)) &&
      (!q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q)),
  );
  if (!f.trialWeek) return kept;
  return [...kept].sort((a, b) => (a.trialEndsAtMs ?? 0) - (b.trialEndsAtMs ?? 0));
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
