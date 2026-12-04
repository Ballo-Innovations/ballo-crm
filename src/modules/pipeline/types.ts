// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import {
  CommitteeRole,
  EngagementType,
  Grade,
  LeadChannel,
  type LeadKind,
  LeadStatus,
  Stage,
} from "@prisma/client";
import { z } from "zod";

import { customFieldsInput } from "@/modules/customfields/types";

import { toISODate } from "@/lib/dates";
import { normalizePhone } from "@/modules/accounts/phone";
import type { TimelineEvent } from "@/modules/accounts/types";
import { sectorKeySchema, type SectorKey } from "@/modules/sectors/types";
import type { NextStep } from "@/modules/tasks/types";

// ---------- Leads (E1-01) ----------

export const LEAD_STATUSES = Object.values(LeadStatus);
/**
 * Statuses a person can pick in the lead form. CONVERTED is set only by the convert flow
 * (E1-02); SUGGESTED and REJECTED only by the lead engine's review queue (E13-08); NURTURE
 * only with a revisit date (E14-08).
 */
export const EDITABLE_LEAD_STATUSES = LEAD_STATUSES.filter(
  (s) =>
    s !== LeadStatus.CONVERTED &&
    s !== LeadStatus.SUGGESTED &&
    s !== LeadStatus.REJECTED &&
    s !== LeadStatus.NURTURE,
);
/**
 * The statuses of leads a person works, the ones the leads list shows and filters by. Suggested
 * and rejected leads are seen only in the review queue (E13-08).
 */
export const WORKED_LEAD_STATUSES = LEAD_STATUSES.filter(
  (s) => s !== LeadStatus.SUGGESTED && s !== LeadStatus.REJECTED,
);
// Sectors are each organisation's own list (E12-15): see src/modules/sectors.
/** Leads still being worked: the ones that should have a next step (E14-02). */
export const OPEN_LEAD_STATUSES: readonly LeadStatus[] = [
  LeadStatus.NEW,
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
];
/** How a lead came in (E9-09). */
export const LEAD_CHANNELS = Object.values(LeadChannel);

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  DISQUALIFIED: "Disqualified",
  CONVERTED: "Converted",
  SUGGESTED: "Suggested",
  REJECTED: "Rejected",
  NURTURE: "Nurture",
};

/** How the lead relates to the organisation's customers (lead engine, E13-03). */
export const LEAD_KIND_LABEL: Record<LeadKind, string> = {
  NEW_BUSINESS: "New business",
  RENEWAL: "Renewal",
  EXPANSION: "Expansion",
  WINBACK: "Win-back",
};

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);

const required = (message: string) =>
  z.string({ error: message }).trim().min(1, message).max(120, "Keep it under 120 characters.");

/** Add or edit a lead. Phones become E.164; blank optional fields become null. */
export const leadInputSchema = z.object({
  company: required("Enter the company name."),
  contactName: required("Enter a contact name."),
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
  sector: z.preprocess(blankToNull, sectorKeySchema.nullable()),
  source: z.preprocess(blankToNull, z.string().max(80, "Keep the source short.").nullable()),
  status: z.preprocess(
    (v) => blankToNull(v) ?? LeadStatus.NEW,
    z.enum(EDITABLE_LEAD_STATUSES as [LeadStatus, ...LeadStatus[]], {
      error: "Pick New, Contacted, Qualified or Disqualified. Converting has its own button.",
    }),
  ),
  notes: z.preprocess(
    blankToNull,
    z.string().max(2000, "Keep notes under 2,000 characters.").nullable(),
  ),
  /**
   * Who works the lead. Left out: unchanged. Blank: back to the pool. Only managers and admins
   * may set it (resolveLeadOwner); a rep's value is ignored.
   */
  ownerId: z.preprocess(
    (v) => (v === undefined ? undefined : blankToNull(v)),
    z.string().max(40).nullable().optional(),
  ),
  customFields: customFieldsInput,
});

export type LeadInput = z.output<typeof leadInputSchema>;

export type LeadRow = {
  id: string;
  /** The organisation's custom field values (E18-03), keyed by field key. */
  customFields?: unknown;
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  sector: SectorKey | null;
  source: string | null;
  /** How the lead came in: by hand, website form, email, SMS or API (E9-09). */
  channel: LeadChannel;
  status: LeadStatus;
  notes: string | null;
  ownerId: string | null;
  owner: string | null;
  createdAt: Date;
  /** Set once the lead is converted (E1-02). */
  convertedOpportunityId: string | null;
  /** NEW_BUSINESS, or RENEWAL, EXPANSION, WINBACK on an existing account (E13-03). */
  // Lead engine (E13-03). Optional so rows built elsewhere (CSV export) need not carry them.
  kind?: LeadKind;
  /** The existing account (and contract) the lead is about, when known. */
  accountId?: string | null;
  contractId?: string | null;
  account?: { name: string } | null;
  contract?: { title: string; annualValue: number } | null;
  /** The earliest open task (E14-02); null when nothing is planned. */
  nextStep?: NextStep | null;
  /** Set while the lead is parked as NURTURE (E14-08). */
  revisitAt?: Date | null;
  nurtureReason?: string | null;
};

/** Sorts the leads list offers beyond newest first (E14-08). */
export const LEAD_SORTS = ["revisit", "-revisit"] as const;
export type LeadSort = (typeof LEAD_SORTS)[number];

export type LeadListParams = {
  q: string;
  status: LeadStatus[];
  sector: SectorKey[];
  /** Only set when filtering by how leads came in (E9-09). */
  channel?: LeadChannel[];
  /** Only set when sorting by revisit date (E14-08); otherwise newest first. */
  sort?: LeadSort;
  /** Custom field filters, `cf.<key>=a,b` in the URL (E18-03); only set when used. */
  cf?: Record<string, string[]>;
  /** Custom fields shown as columns, `cols=a,b` (E18-03); only set when used. */
  cols?: string[];
  page: number;
  pageSize: number;
};

export type LeadListResult = {
  rows: LeadRow[];
  /** Leads parked as NURTURE that the user can see (E14-08): the default view leaves them out. */
  nurturing?: number;
  total: number;
  grandTotal: number;
  page: number;
  pageCount: number;
};

// ---------- Opportunities (E1-03) ----------

export const STAGES = Object.values(Stage);

export const STAGE_LABEL: Record<Stage, string> = {
  QUALIFY: "Qualify",
  DISCOVER: "Discover",
  PROPOSE: "Propose",
  NEGOTIATE: "Negotiate",
  CLOSED_WON: "Closed won",
  CLOSED_LOST: "Closed lost",
};

// ---------- Stage settings (ADR-005) ----------

/**
 * How one organisation names and weights a stage. The six stages are fixed (the scoring rules
 * and the dashboards are written against them); what an organisation sets is each one's name,
 * its win probability and, for the four open stages, whether it is used at all.
 */
export type StageSetting = { stage: Stage; name: string; probability: number; enabled: boolean };
export type StageConfig = Record<Stage, StageSetting>;

/** Settings, Pipeline stages (E12-18): the settings and what holds a stage in use. */
export type StageSettingsView = {
  /** All six stages, in pipeline order. */
  stages: StageSetting[];
  /** False while the organisation still has the standard stages it started with. */
  customised: boolean;
  /** Open deals per open stage: a stage that holds any cannot be switched off. */
  openDeals: Record<OpenStage, number>;
  openDealTotal: number;
};

const OPEN_STAGE_KEYS: readonly Stage[] = [
  Stage.QUALIFY,
  Stage.DISCOVER,
  Stage.PROPOSE,
  Stage.NEGOTIATE,
];

const PROBABILITY_RANGE = "An open stage's win probability is between 1% and 99%.";

const stageSettingSchema = z.object({
  stage: z.enum(Stage),
  name: z
    .string({ error: "Give the stage a name." })
    .trim()
    .min(1, "Give the stage a name.")
    .max(40, "Keep the name under 40 characters."),
  probability: z.coerce
    .number({ error: "Enter a win probability." })
    .min(0, PROBABILITY_RANGE)
    .max(1, PROBABILITY_RANGE),
  enabled: z.boolean().default(true),
});

/** The parts of a stage an organisation sets: where a rule's message is shown. */
export type StageField = "name" | "probability" | "enabled";

/**
 * The whole set, as onboarding and Settings save it: every stage once, and the rules that keep
 * it usable. Each rule names the stage (by its place in what was sent) and the field it is
 * about, so a screen can show the message next to that field (E12-18).
 */
export const stageSettingsSchema = z.array(stageSettingSchema).superRefine((settings, ctx) => {
  const issue = (message: string, path: (string | number)[] = []) =>
    ctx.addIssue({ code: "custom", message, path });
  const stages = settings.map((s) => s.stage);
  if (stages.length !== STAGES.length || new Set(stages).size !== STAGES.length) {
    return issue("Send every stage once.");
  }
  const names = settings.map((s) => s.name.toLowerCase());
  names.forEach((name, i) => {
    if (names.indexOf(name) !== names.lastIndexOf(name)) {
      issue("Give each stage a different name.", [i, "name"]);
    }
  });

  const open = OPEN_STAGE_KEYS.map((key) => {
    const index = settings.findIndex((s) => s.stage === key);
    return { index, ...settings[index]! };
  });
  const used = open.filter((s) => s.enabled);
  if (used.length < 2) {
    for (const s of open) {
      if (!s.enabled) issue("Keep at least two open stages in use.", [s.index, "enabled"]);
    }
  }
  used.forEach((s, i) => {
    if (s.probability <= 0 || s.probability >= 1) {
      issue(PROBABILITY_RANGE, [s.index, "probability"]);
    } else if (i > 0 && s.probability < used[i - 1]!.probability) {
      issue("A later stage cannot be less likely to win than an earlier one.", [
        s.index,
        "probability",
      ]);
    }
  });
});

/** The reasons offered by "Mark as lost" (design system, dialogs). */
export const LOST_REASONS = [
  "Price",
  "Chose a competitor",
  "No budget",
  "Timing",
  "No decision",
  "Other",
] as const;
export type LostReason = (typeof LOST_REASONS)[number];

const flag = z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean());

/** Kwacha as typed ("1,250,000" or "1250000.50") -> integer ngwee. */
const kwachaToNgwee = z.preprocess(
  (v) => {
    if (typeof v === "number") return Math.round(v * 100);
    if (typeof v !== "string") return NaN;
    const clean = v.replace(/[,\s]/g, "").replace(/^K/i, "");
    return /^\d+(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : NaN;
  },
  z
    .number({ error: "Enter the annual value in kwacha, like 250,000." })
    .int()
    .min(0, "Enter the annual value in kwacha, like 250,000.")
    .max(1e13, "That value is too large."),
);

/** Add or edit an opportunity's details. The stage moves only through stageChangeSchema. */
export const opportunityInputSchema = z.object({
  accountId: z.string({ error: "Pick the account." }).trim().min(1, "Pick the account."),
  name: z
    .string({ error: "Enter a name for the deal." })
    .trim()
    .min(1, "Enter a name for the deal.")
    .max(120, "Keep it under 120 characters."),
  amount: kwachaToNgwee,
  closeDate: z.preprocess(
    (v) =>
      typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : v,
    z.date({ error: "Pick an expected close date." }),
  ),
  productCodes: z.preprocess(
    (v) =>
      Array.isArray(v)
        ? v
        : typeof v === "string"
          ? v
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
    z.array(z.string().max(40)).max(20),
  ),
  /**
   * E15-07: set by naming competitors on the deal. Left out: unchanged on edit, false on create.
   * Still accepted for API clients that send the old yes or no.
   */
  competitorPresent: z.preprocess(
    (v) => (v === undefined ? undefined : v === true || v === "true" || v === "on"),
    z.boolean().optional(),
  ),
  budgetConfirmed: flag,
  /**
   * Edit only: hand the deal to another active user. Left out or blank: unchanged. Only managers
   * and admins may set it (resolveDealOwner); a rep's value is ignored.
   */
  ownerId: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || undefined : v),
    z.string().max(40).optional(),
  ),
  /** Create only: the column the deal was added from. Closed stages are not offered. */
  stage: z.preprocess(
    blankToNull,
    z
      .enum([Stage.QUALIFY, Stage.DISCOVER, Stage.PROPOSE, Stage.NEGOTIATE], {
        error: "Pick an open stage.",
      })
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
  ),
  customFields: customFieldsInput,
});

export type OpportunityInput = z.output<typeof opportunityInputSchema>;

/** Move a deal. Losing it needs one of LOST_REASONS; the note is optional. */
export const stageChangeSchema = z
  .object({
    stage: z.enum(Stage, { error: "Pick a stage." }),
    lostReason: z.preprocess(blankToNull, z.string().nullable().optional()),
    lostNote: z.preprocess(
      blankToNull,
      z.string().max(500, "Keep the note under 500 characters.").nullable().optional(),
    ),
    /** E15-07: who the deal went to, when the reason is "Chose a competitor". */
    lostToCompetitorId: z.preprocess(blankToNull, z.string().max(40).nullable().optional()),
  })
  .superRefine((v, ctx) => {
    if (
      v.stage === Stage.CLOSED_LOST &&
      !(LOST_REASONS as readonly string[]).includes(v.lostReason ?? "")
    ) {
      ctx.addIssue({ code: "custom", path: ["lostReason"], message: "Pick a reason." });
    }
  });

export type StageChange = z.output<typeof stageChangeSchema>;

// ---------- Board (E1-04) ----------

/** The board's columns: the open stages. Won and Lost are drop zones, not columns. */
export const OPEN_STAGES = [Stage.QUALIFY, Stage.DISCOVER, Stage.PROPOSE, Stage.NEGOTIATE] as const;
export type OpenStage = (typeof OPEN_STAGES)[number];
export const GRADES = Object.values(Grade);

export type BoardParams = { q: string; owner: string[]; grade: Grade[]; sector: SectorKey[] };

export type BoardCard = {
  id: string;
  /** Custom field values (E18-03), for the CSV export. */
  customFields?: unknown;
  name: string;
  account: string;
  stage: Stage;
  amount: number;
  weightedValue: number;
  grade: Grade;
  score: number;
  ownerId: string;
  /** For the list view (E4-04). */
  closeDate?: Date;
  /** The earliest open task (E14-02); null when nothing is planned. */
  nextStep?: NextStep | null;
};

export type BoardColumn = {
  stage: OpenStage;
  cards: BoardCard[];
  count: number;
  total: number;
  weighted: number;
  /** This column's share of the open pipeline value, 0-1. */
  share: number;
};

export type BoardResult = {
  cards: BoardCard[];
  /** Open deals before search and filters, for "6 of 9". */
  grandTotal: number;
  owners: { id: string; name: string }[];
};

// ---------- Drawer (E1-05) ----------

export const COMMITTEE_ROLE_LABEL: Record<CommitteeRole, string> = {
  ECONOMIC_BUYER: "Economic buyer",
  CHAMPION: "Champion",
  TECHNICAL_BUYER: "Technical buyer",
  PROCUREMENT: "Procurement",
  USER: "User",
  INFLUENCER: "Influencer",
  BLOCKER: "Blocker",
};

/** The roles the scoring spec weighs for committee coverage, most important first. */
export const KEY_COMMITTEE_ROLES = [
  CommitteeRole.ECONOMIC_BUYER,
  CommitteeRole.CHAMPION,
  CommitteeRole.TECHNICAL_BUYER,
  CommitteeRole.PROCUREMENT,
] as const;

export type CommitteeEntry = {
  id: string;
  name: string;
  title: string | null;
  role: CommitteeRole;
  engaged: boolean;
};

export type OpportunityDetail = {
  id: string;
  /** Custom field values (E18-03), keyed by field key. */
  customFields?: unknown;
  name: string;
  account: { id: string; name: string };
  ownerId: string;
  owner: string;
  stage: Stage;
  amount: number;
  weightedValue: number;
  closeDate: Date;
  productCodes: string[];
  competitorPresent: boolean;
  budgetConfirmed: boolean;
  grade: Grade;
  score: number;
  lastActivityAt: Date;
  lostReason: string | null;
  committee: CommitteeEntry[];
  events: TimelineEvent[];
  /** People at the deal's account, for "who was it with" when logging an activity. */
  contacts: { id: string; name: string }[];
};

// ---------- Activities (E1-06) ----------

/** What a rep logs by hand on a deal; tours, demos and events have their own forms (E3). */
export const ACTIVITY_TYPES = [
  EngagementType.NOTE,
  EngagementType.CALL,
  EngagementType.MEETING,
] as const;

/**
 * Log a note, call or meeting. A date is a Lusaka calendar day: today means now, an earlier day
 * means noon that day (so it never slips into the next or previous day). Blank means now.
 */
export const activityInputSchema = z.object({
  type: z.enum(ACTIVITY_TYPES, { error: "Pick note, call or meeting." }),
  title: z
    .string({ error: "Say what happened, in a few words." })
    .trim()
    .min(1, "Say what happened, in a few words.")
    .max(160, "Keep the summary under 160 characters."),
  body: z.preprocess(
    blankToNull,
    z.string().max(4000, "Keep notes under 4,000 characters.").nullable(),
  ),
  contactId: z.preprocess(blankToNull, z.string().max(40).nullable()),
  occurredAt: z.preprocess(
    blankToNull,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")
      .nullable()
      .transform((v, ctx) => {
        if (v === null) return null;
        const today = toISODate(new Date());
        if (v > today) {
          ctx.addIssue({ code: "custom", message: "Pick today or an earlier date." });
          return z.NEVER;
        }
        return v === today ? new Date() : new Date(`${v}T10:00:00Z`);
      }),
  ),
});

export type ActivityInput = z.output<typeof activityInputSchema>;

// ---------- Lead convert (E1-02) ----------

/**
 * Convert a lead: to an existing account (`accountId`) or a new one named after the lead (blank
 * id, with a sector when the lead has none), plus the deal, which starts in Qualify.
 */
export const convertLeadSchema = opportunityInputSchema
  .pick({ name: true, amount: true, closeDate: true, productCodes: true })
  .extend({
    accountId: z.preprocess(blankToNull, z.string().max(40).nullable()),
    sector: z.preprocess(blankToNull, sectorKeySchema.nullable()),
  });

export type ConvertLeadInput = z.output<typeof convertLeadSchema>;
