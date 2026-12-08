// leadgen source `renewals` (E13-17) - the pure rules: which contracts are due a renewal lead and
// the intake item each one becomes. No database here; source.ts reads the contracts.

import type { ContractStatus } from "@prisma/client";

import type { Formatter } from "@/lib/format";
import { daysUntil, renewalMark } from "@/modules/contracts/service";
import type { IntakeItem } from "@/modules/pipeline/intake/types";

/** The notice period of a contract that does not set one (Contract.renewalNoticeDays). */
export const DEFAULT_NOTICE_DAYS = 90;

/** Spec section 4: an internal signal (60), a named organisation (15), dated in its window (10). */
export const RENEWAL_CONFIDENCE = 60 + 15 + 10;

/** Contract statuses that renew: signed and live. Terminated, voided or expired ones never do. */
const RENEWING: readonly ContractStatus[] = ["SIGNED", "ACTIVE"];

export type RenewalCandidate = {
  status: ContractStatus;
  endDate: Date;
  renewalNoticeDays: number | null;
  terminatedAt: Date | null;
  /** The contract that renews this one, when it has been renewed. */
  renewal: { id: string } | null;
};

/**
 * Days until the contract ends when it is due a renewal lead, else null: signed or active, not
 * terminated or renewed, and ending today or within its renewal notice period (90 by default).
 */
export function renewalDueIn(c: RenewalCandidate, now: Date): number | null {
  if (!RENEWING.includes(c.status) || c.terminatedAt || c.renewal) return null;
  const notice = c.renewalNoticeDays && c.renewalNoticeDays > 0 ? c.renewalNoticeDays : null;
  const days = daysUntil(c.endDate, now);
  if (days < 0 || days > (notice ?? DEFAULT_NOTICE_DAYS)) return null;
  return days;
}

/** Where the 90/60/30 renewal insight (E7-06) for this contract points, at this many days. */
export function renewalInsightHref(contractId: string, days: number): string {
  const mark = renewalMark(days) ?? 90;
  return `/contracts/renewals?open=${contractId}&mark=${mark}`;
}

/** The same contract term always gives the same reference, so a re-run is a DUPLICATE. */
export function renewalRef(contractId: string, endDate: Date): string {
  return `renewals:${contractId}:${endDate.toISOString().slice(0, 10)}`;
}

export type DueContract = {
  id: string;
  title: string;
  annualValue: number;
  endDate: Date;
  accountId: string;
  accountName: string;
};

/**
 * One contract as one intake item: kind RENEWAL on its account and contract, with the contract,
 * its annual value and end date as evidence. The evidence links to the renewal insight's page, so
 * the lead and the 90/60/30 reminder point at each other instead of being two reminders. No email
 * or phone: a contact's address would make ingestLead log an engagement event, not a lead.
 */
export function renewalItem(c: DueContract, days: number, fmt: Formatter): IntakeItem {
  const ends = fmt.day(c.endDate);
  return {
    channel: "SIGNAL",
    sourceKey: "renewals",
    kind: "RENEWAL",
    channelRef: renewalRef(c.id, c.endDate),
    company: c.accountName,
    accountId: c.accountId,
    contractId: c.id,
    confidence: RENEWAL_CONFIDENCE,
    message: `"${c.title}" ends on ${ends}, in ${days} ${days === 1 ? "day" : "days"}. Start the renewal conversation.`,
    evidence: [
      {
        url: renewalInsightHref(c.id, days),
        title: `Renewal of ${c.title}`,
        snippet: `"${c.title}" ends on ${ends}; annual value ${fmt.money(c.annualValue)}.`,
        kind: "CONTRACT",
      },
    ],
    raw: {
      contractId: c.id,
      accountId: c.accountId,
      annualValue: c.annualValue,
      endDate: c.endDate.toISOString(),
      daysLeft: days,
    },
  };
}
