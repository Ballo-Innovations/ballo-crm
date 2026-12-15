// accounts module - Account 360, contacts, subscriptions.
// Owner: Dev A | Epic: E2 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import type { AccountKind } from "@prisma/client";
import { EngagementType, Lifecycle, Stance, Tier } from "@prisma/client";
import { z } from "zod";

import { sectorKeySchema, type SectorKey } from "@/modules/sectors/types";
import { customFieldsInput } from "@/modules/customfields/types";

import { normalizePhone } from "./phone";

// Sectors are each organisation's own list (E12-15): see src/modules/sectors.
export const TIERS = Object.values(Tier);
export const LIFECYCLES = Object.values(Lifecycle);

/** Sentence-case labels for the UI (design system, "Text"). */
export const TIER_LABEL: Record<Tier, string> = {
  TIER1: "Tier 1",
  TIER2: "Tier 2",
  TIER3: "Tier 3",
};

export const LIFECYCLE_LABEL: Record<Lifecycle, string> = {
  PROSPECT: "Prospect",
  ONBOARDING: "Onboarding",
  ACTIVE: "Active",
  AT_RISK: "At risk",
  CHURNED: "Churned",
};

export const ACCOUNT_SORTS = [
  "name",
  "sector",
  "tier",
  "lifecycle",
  "owner",
  "arr",
  "pipeline",
  "engagement",
] as const;
export type AccountSortKey = (typeof ACCOUNT_SORTS)[number];
export type SortDir = "asc" | "desc";

/** The accounts list's URL state: `?q&sector&tier&lifecycle&sort&page&pageSize`. */
export type AccountListParams = {
  q: string;
  /** E21-01: only people or only organisations, `kind=person|organisation`; only set when used. */
  kind?: AccountKind;
  sector: SectorKey[];
  tier: Tier[];
  lifecycle: Lifecycle[];
  sort: AccountSortKey;
  dir: SortDir;
  /** Custom field filters, `cf.<key>=a,b` (E18-03); only set when used. */
  cf?: Record<string, string[]>;
  /** Custom fields shown as columns, `cols=a,b` (E18-03); only set when used. */
  cols?: string[];
  /** Only these accounts, `ids=a,b` (export of a selection); only set when used. */
  ids?: string[];
  /** The list as cards, `view=cards`; only set when used (the list is the default). */
  view?: AccountsView;
  page: number;
  pageSize: number;
};

/** How the accounts list is shown: rows (default) or cards. */
export const ACCOUNTS_VIEWS = ["list", "cards"] as const;
export type AccountsView = (typeof ACCOUNTS_VIEWS)[number];
/** Cookie that remembers the user's last list/cards choice. */
export const ACCOUNTS_VIEW_COOKIE = "ballo-accounts-view-2";
/** Most accounts one export or bulk change takes. */
export const MAX_BULK_IDS = 500;

/** Bulk owner change from the list: the accounts and their new owner. */
export const reassignAccountsSchema = z.object({
  accountIds: z.array(z.string().min(1).max(64)).min(1, "Select at least one account.").max(MAX_BULK_IDS),
  ownerId: z.string().min(1, "Pick the new owner.").max(64),
});

/** One row of the accounts list. Money is integer ngwee. */
export type AccountRow = {
  /** E21-01: an organisation, or one person served on their own. */
  kind?: AccountKind;
  /** Custom field values (E18-03), keyed by field key. */
  customFields?: unknown;
  id: string;
  name: string;
  city: string | null;
  sector: SectorKey;
  /** The organisation's name for the sector (E12-15). */
  sectorName: string;
  tier: Tier;
  lifecycle: Lifecycle;
  owner: string;
  engagementScore: number;
  /** Annual recurring revenue: the sum of active subscriptions. */
  arr: number;
  /** Open pipeline: the amount of every deal not yet won or lost. */
  pipeline: number;
  /** Cards view only: the top open recommendation's product name, if any. */
  nextBest?: string | null;
};

export type AccountListResult = {
  rows: AccountRow[];
  /** Accounts matching the search and filters. */
  total: number;
  /** Accounts this user may see at all, for "6 of 9" and the empty state. */
  grandTotal: number;
  page: number;
  pageCount: number;
  /** Totals and lifecycle counts over the search and filters, before the lifecycle tab. */
  summary: AccountSummary;
};

/** The totals tiles and lifecycle tab counts above the list (A2 design). Money in ngwee. */
export type AccountSummary = {
  arr: number;
  accounts: number;
  pipeline: number;
  withPipeline: number;
  atRiskArr: number;
  atRisk: number;
  counts: Record<Lifecycle, number>;
};

/** Account 360 header and Overview tab (E2-02). Money is integer ngwee. */
export type AccountOverview = {
  /** E21-01: an organisation, or one person served on their own. */
  kind?: AccountKind;
  /** Custom field values (E18-03), keyed by field key. */
  customFields?: unknown;
  id: string;
  name: string;
  city: string | null;
  sector: SectorKey;
  /** The organisation's name for the sector (E12-15). */
  sectorName: string;
  tier: Tier;
  lifecycle: Lifecycle;
  owner: string;
  /** Sum of active subscriptions. */
  arr: number;
  /** Amount of every deal not yet won or lost. */
  pipeline: number;
  /** Weighted value of the same open deals (scoring spec). */
  weightedPipeline: number;
  openDeals: number;
  /** 0 to 100 (scoring spec, "Account engagement score"). */
  engagementScore: number;
  /** 0 to 1. */
  healthScore: number;
};

// ---------- Contacts (E2-03) ----------

export const STANCES = Object.values(Stance);

export const STANCE_LABEL: Record<Stance, string> = {
  SUPPORTER: "Supporter",
  NEUTRAL: "Neutral",
  SKEPTIC: "Skeptic",
};

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);

const required = (message: string) =>
  z.string({ error: message }).trim().min(1, message).max(80, "Keep it under 80 characters.");

/** Add or edit a contact. Phones become E.164; blank optional fields become null. */
/** E21-01: a person served on their own: their name, how to reach them and their group. */
export const personInputSchema = z.object({
  firstName: required("Enter a first name."),
  lastName: required("Enter a last name."),
  email: z.preprocess(
    blankToNull,
    z.email({ error: "Enter a valid email, like name@example.org." }).nullable().optional(),
  ),
  phone: z.preprocess(blankToNull, z.string().max(40).nullable().optional()),
  sector: sectorKeySchema,
  lifecycle: z.enum(Lifecycle, { error: "Pick a lifecycle stage." }).optional(),
  ownerId: z.preprocess(
    (v) => (v === undefined || v === "" ? undefined : v),
    z.string().max(40).optional(),
  ),
});

export const contactInputSchema = z.object({
  firstName: required("Enter a first name."),
  lastName: required("Enter a last name."),
  title: z.preprocess(
    blankToNull,
    z.string().max(120, "Keep the title under 120 characters.").nullable(),
  ),
  email: z.preprocess(
    blankToNull,
    z.email({ error: "Enter a valid email, like name@company.zm." }).nullable(),
  ),
  phone: z.preprocess(
    blankToNull,
    z
      .string()
      .nullable()
      .transform((v, ctx) => {
        if (v === null) return null;
        const e164 = normalizePhone(v);
        if (!e164) {
          ctx.addIssue({ code: "custom", message: "Enter a phone number, like 97 123 4567." });
          return z.NEVER;
        }
        return e164;
      }),
  ),
  influence: z.coerce
    .number({ error: "Pick an influence from 1 to 5." })
    .int("Pick an influence from 1 to 5.")
    .min(1, "Pick an influence from 1 to 5.")
    .max(5, "Pick an influence from 1 to 5."),
  stance: z.enum(Stance, { error: "Pick a stance." }),
  customFields: customFieldsInput,
});

export type ContactInput = z.output<typeof contactInputSchema>;

export type ContactRow = {
  id: string;
  firstName: string;
  lastName: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  influence: number;
  stance: Stance;
  /** Custom field values (E18-03), keyed by field key. */
  customFields?: unknown;
};

// ---------- Services (E2-04) ----------

export type ServiceRow = {
  id: string;
  code: string;
  name: string;
  category: string | null;
  annualValue: number;
  /** 0 to 100, or null when the account has no usage figure. */
  usagePct: number | null;
  startDate: Date;
  endDate: Date | null;
};

export type WhitespaceProduct = { code: string; name: string; category: string; listPrice: number };

/** The Services tab: what the account buys and the whitespace it leaves. Money is ngwee. */
export type ServicesView = {
  active: ServiceRow[];
  ended: ServiceRow[];
  arr: number;
  /** Catalogue products the account does not buy, most valuable first. */
  whitespace: WhitespaceProduct[];
  /** Σ list price of the whitespace products. */
  whitespaceValue: number;
};

// ---------- Account 360 drawer ----------

/** The drawer's tabs, in order; the selected one is `?section=` in the URL. */
export const ACCOUNT_SECTIONS = [
  { key: "overview", label: "Overview" },
  { key: "contacts", label: "Contacts" },
  { key: "services", label: "Services" },
  { key: "timeline", label: "Timeline" },
  { key: "cases", label: "Cases" },
] as const;
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number]["key"];

// ---------- Timeline (E2-05) ----------

export const EVENT_TYPES = Object.values(EngagementType);

export const EVENT_TYPE_LABEL: Record<EngagementType, string> = {
  DC_TOUR: "Site visit",
  DEMO: "Demo",
  EVENT: "Event",
  MEETING: "Meeting",
  CALL: "Call",
  EMAIL_IN: "Email received",
  EMAIL_OUT: "Email sent",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
  NOTE: "Note",
};

export type TimelineEvent = {
  id: string;
  type: EngagementType;
  title: string;
  body: string | null;
  occurredAt: Date;
  /** Engagement points this event adds (scoring spec), 0 when it adds none. */
  points: number;
  createdBy: string | null;
  contact: string | null;
  /** Outbound SMS, email or WhatsApp: QUEUED, SENT or FAILED from the provider, else null. */
  deliveryStatus?: string | null;
};

export type TimelineView = {
  events: TimelineEvent[];
  hasMore: boolean;
  /** Events per type on the account, for the filter chips. */
  counts: Partial<Record<EngagementType, number>>;
};

export const TIMELINE_PAGE = 20;

// ---------- Editing an account (first-run audit) ----------

const optionalCount = (message: string, min: number) =>
  z.preprocess(
    blankToNull,
    z.coerce
      .number({ error: message })
      .int(message)
      .min(min, message)
      .max(1_000_000, message)
      .nullable(),
  );

/** Edit an account's details. `ownerId` left out keeps the owner; only managers and admins may set it. */
export const accountInputSchema = z.object({
  name: z
    .string({ error: "Enter the account name." })
    .trim()
    .min(1, "Enter the account name.")
    .max(120, "Keep it under 120 characters."),
  sector: sectorKeySchema,
  tier: z.enum(Tier, { error: "Pick Tier 1, 2 or 3." }),
  lifecycle: z.enum(Lifecycle, { error: "Pick a lifecycle stage." }),
  city: z.preprocess(blankToNull, z.string().max(80, "Keep the city short.").nullable()),
  website: z.preprocess(blankToNull, z.string().max(200, "Keep the website short.").nullable()),
  employees: optionalCount("Enter a whole number of employees.", 0),
  sites: z.preprocess(
    (v) => blankToNull(v) ?? 1,
    z.coerce
      .number({ error: "Enter how many sites, 1 or more." })
      .int("Enter how many sites, 1 or more.")
      .min(1, "Enter how many sites, 1 or more.")
      .max(100_000, "Enter how many sites, 1 or more."),
  ),
  ownerId: z.preprocess(
    (v) => (v === undefined || v === "" ? undefined : v),
    z.string().max(40).optional(),
  ),
  customFields: customFieldsInput,
});

export type AccountInput = z.output<typeof accountInputSchema>;

/** What the Edit account form starts from. */
export type AccountEditFields = {
  id: string;
  name: string;
  sector: SectorKey;
  tier: Tier;
  lifecycle: Lifecycle;
  city: string | null;
  website: string | null;
  employees: number | null;
  sites: number;
  ownerId: string;
  /** Custom field values (E18-03), keyed by field key. */
  customFields?: unknown;
};
