import type { CaseSeverity } from "@prisma/client";

/**
 * The renewals page's demo (page review, 16 Dec 2026): one contract in each state the page
 * shows, on the first active accounts by name, dated from the day the seed runs. Pure and
 * unit-tested (seed-renewals.test.ts); prisma/seed.ts writes what is missing on every run, so
 * an existing demo gets it too. Every name is fictional.
 *
 * - lapsed: ended 12 days ago with no renewal
 * - a high case open, 26 days left, no renewal
 * - a draft renewal, 18 days left
 * - out for signature (the customer has signed, our side has not), 41 days left
 * - renewed (signed), 77 days left
 */

const DAY = 86_400_000;

export type RenewalDemoSigner = {
  name: string;
  email: string;
  sentDaysAgo: number;
  viewedDaysAgo: number | null;
  signedDaysAgo: number | null;
};

export type RenewalDemoContract = {
  account: string;
  title: string;
  status: "ACTIVE" | "EXPIRED";
  /** Ngwee. */
  annualValue: number;
  startDate: Date;
  endDate: Date;
  /** The last 90/60/30 day reminder email the owner had. */
  notifiedMark: 90 | 60 | 30;
  signatory: { name: string; title: string };
  renewal: {
    title: string;
    status: "DRAFT" | "PARTIALLY_SIGNED" | "SIGNED";
    startDate: Date;
    endDate: Date;
    madeDaysAgo: number;
    signers: RenewalDemoSigner[];
  } | null;
};

export type RenewalDemoCase = {
  account: string;
  /** `SupportCase.externalRef` with source "seed": the key that keeps the seed idempotent. */
  ref: string;
  subject: string;
  severity: CaseSeverity;
  status: "OPEN" | "PENDING";
  openedDaysAgo: number;
};

const day = (today: Date, offset: number) => new Date(today.getTime() + offset * DAY);

/** A year's term ending on `end`: it started the day after the same date a year before. */
function yearEndingOn(end: Date): Date {
  const start = new Date(Date.UTC(end.getUTCFullYear() - 1, end.getUTCMonth(), end.getUTCDate()));
  return new Date(start.getTime() + DAY);
}

/** The renewal's year: from the day after `end`, for twelve months. */
function yearFrom(end: Date): { startDate: Date; endDate: Date } {
  const startDate = new Date(end.getTime() + DAY);
  const next = new Date(
    Date.UTC(startDate.getUTCFullYear() + 1, startDate.getUTCMonth(), startDate.getUTCDate()),
  );
  return { startDate, endDate: new Date(next.getTime() - DAY) };
}

type Spec = {
  service: string;
  daysLeft: number;
  value: number;
  mark: 90 | 60 | 30;
  signatory: { name: string; title: string };
  renewal: null | {
    status: "DRAFT" | "PARTIALLY_SIGNED" | "SIGNED";
    madeDaysAgo: number;
    signers: RenewalDemoSigner[];
  };
};

const OUR_SIGNER = { name: "Chanda Mwila", email: "chanda.mwila@example.com" };

const SPECS: Spec[] = [
  {
    service: "Data centre colocation",
    daysLeft: -12,
    value: 38_400_000,
    mark: 30,
    signatory: { name: "Ruth Phiri", title: "Finance director" },
    renewal: null,
  },
  {
    service: "Voice and SIP trunks",
    daysLeft: 26,
    value: 21_600_000,
    mark: 30,
    signatory: { name: "Joseph Kalaba", title: "Operations manager" },
    renewal: null,
  },
  {
    service: "Managed SD-WAN, 12 branches",
    daysLeft: 18,
    value: 125_000_000,
    mark: 30,
    signatory: { name: "Mutinta Hamoonga", title: "Head of IT" },
    renewal: { status: "DRAFT", madeDaysAgo: 3, signers: [] },
  },
  {
    service: "Dedicated internet access",
    daysLeft: 41,
    value: 54_000_000,
    mark: 60,
    signatory: { name: "Brian Simwanza", title: "Chief executive" },
    renewal: {
      status: "PARTIALLY_SIGNED",
      madeDaysAgo: 9,
      signers: [
        {
          name: "Brian Simwanza",
          email: "brian.simwanza@example.com",
          sentDaysAgo: 8,
          viewedDaysAgo: 6,
          signedDaysAgo: 2,
        },
        { ...OUR_SIGNER, sentDaysAgo: 2, viewedDaysAgo: null, signedDaysAgo: null },
      ],
    },
  },
  {
    service: "Disaster recovery site",
    daysLeft: 77,
    value: 215_000_000,
    mark: 90,
    signatory: { name: "Kennedy Chola", title: "Finance director" },
    renewal: {
      status: "SIGNED",
      madeDaysAgo: 30,
      signers: [
        {
          name: "Kennedy Chola",
          email: "kennedy.chola@example.com",
          sentDaysAgo: 28,
          viewedDaysAgo: 27,
          signedDaysAgo: 5,
        },
        { ...OUR_SIGNER, sentDaysAgo: 5, viewedDaysAgo: 4, signedDaysAgo: 3 },
      ],
    },
  },
];

/** Open cases on the renewing accounts, by the index of the contract above. */
const CASES: (Omit<RenewalDemoCase, "account"> & { on: number })[] = [
  {
    on: 1,
    ref: "renewals-demo-1",
    subject: "Calls drop at the Ndola branch",
    severity: "HIGH",
    status: "OPEN",
    openedDaysAgo: 4,
  },
  {
    on: 3,
    ref: "renewals-demo-2",
    subject: "Change the billing contact",
    severity: "LOW",
    status: "OPEN",
    openedDaysAgo: 7,
  },
  {
    on: 2,
    ref: "renewals-demo-3",
    subject: "Waiting for the new branch address",
    severity: "MEDIUM",
    status: "PENDING",
    openedDaysAgo: 10,
  },
];

/** The demo for these accounts (the first five are used; fewer accounts, fewer contracts). */
export function renewalsDemoPlan(
  accounts: readonly string[],
  today: Date,
): { contracts: RenewalDemoContract[]; cases: RenewalDemoCase[] } {
  const contracts = SPECS.slice(0, accounts.length).map((s, i): RenewalDemoContract => {
    const account = accounts[i]!;
    const endDate = day(today, s.daysLeft);
    const title = `${account} - ${s.service}`;
    const next = yearFrom(endDate);
    return {
      account,
      title,
      status: s.daysLeft < 0 ? "EXPIRED" : "ACTIVE",
      annualValue: s.value,
      startDate: yearEndingOn(endDate),
      endDate,
      notifiedMark: s.mark,
      signatory: s.signatory,
      renewal: s.renewal && {
        title: `${title} - renewal ${next.startDate.getUTCFullYear()}`,
        status: s.renewal.status,
        ...next,
        madeDaysAgo: s.renewal.madeDaysAgo,
        signers: s.renewal.signers,
      },
    };
  });
  const cases = CASES.filter((k) => k.on < contracts.length).map(({ on, ...k }) => ({
    ...k,
    account: contracts[on]!.account,
  }));
  return { contracts, cases };
}
