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
  type LeadTriage,
  LeadStatus,
} from "@prisma/client";
import { z } from "zod";

import { customFieldsInput } from "@/modules/customfields/types";

import { toISODate } from "@/lib/dates";
import { parseMajorAmount } from "@/lib/money";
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
  /** How triage labelled the lead's message and the words that decided it (E13-28). */
  triage?: { label: LeadTriage; quote: string | null } | null;
  // Leads page review (16 Dec 2026): fit, the first-reply clock and why it was closed.
  /** 0 to 100 and its grade, from the lead engine's fit rules (E13-30); null until scored. */
  fitScore?: number | null;
  grade?: Grade | null;
  /** When the first reply is due (E13-18); null falls back to FIRST_RESPONSE_HOURS. */
  slaDueAt?: Date | null;
  /** When someone first reached the lead (a call, a message, or marked as contacted). */
  firstTouchAt?: Date | null;
  /** Why it was disqualified (or rejected in review). */
  rejectedReason?: string | null;
};

/**
 * Sorts the leads list offers. Newest first is what the API and the export use when none is
 * set; the leads page asks for "reply" (owed a first reply first) unless one is picked.
 */
export const LEAD_SORTS = ["reply", "fit", "newest", "revisit", "-revisit"] as const;
export type LeadSort = (typeof LEAD_SORTS)[number];

/** Whose leads: the user's own, or the unassigned pool. Left out: everyone's. */
export const LEAD_OWNER_FILTERS = ["me", "none"] as const;
export type LeadOwnerFilter = (typeof LEAD_OWNER_FILTERS)[number];

export type LeadListParams = {
  q: string;
  status: LeadStatus[];
  sector: SectorKey[];
  /** Only set when filtering by how leads came in (E9-09). */
  channel?: LeadChannel[];
  /** Only set when filtering by owner: `me` or `none` (the pool). */
  owner?: LeadOwnerFilter;
  /** Only set when a sort is picked; the API's default is newest first. */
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

// ---------- Respond first and the status board (leads page review, 16 Dec 2026) ----------

/** The leads list's status tabs. All leaves nurtured leads out, as the default view always has. */
export const LEAD_TABS = ["ALL", "NEW", "CONTACTED", "QUALIFIED", "NURTURE", "CLOSED"] as const;
export type LeadTab = (typeof LEAD_TABS)[number];

/** Leads that are finished with: converted or disqualified. */
export const CLOSED_LEAD_STATUSES: readonly LeadStatus[] = [
  LeadStatus.CONVERTED,
  LeadStatus.DISQUALIFIED,
];

/** The status board's columns, in order. Closed leads sit behind a button instead. */
export const LEAD_BOARD_STATUSES: readonly LeadStatus[] = [
  LeadStatus.NEW,
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
  LeadStatus.NURTURE,
];

/** Where a lead can be moved from the list or the board. Converting has its own flow. */
export const LEAD_MOVE_STATUSES = [
  LeadStatus.NEW,
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
  LeadStatus.NURTURE,
  LeadStatus.DISQUALIFIED,
] as const;
export type LeadMoveStatus = (typeof LEAD_MOVE_STATUSES)[number];

/** The short list a lead is disqualified from; Other takes a few words of the user's own. */
export const DISQUALIFY_REASONS = [
  "No budget",
  "Not a fit for what we offer",
  "Chose someone else",
  "Stopped replying",
  "Not a real enquiry",
  "Outside the area we serve",
] as const;

/** The quick change a row, a card or the bulk bar makes (all undoable for a few minutes). */
export const LEAD_BULK_ACTIONS = ["assign_me", "contacted"] as const;
export type LeadBulkAction = (typeof LEAD_BULK_ACTIONS)[number];

export const leadIdsSchema = z
  .array(z.string().trim().min(1).max(40), { error: "Pick at least one lead." })
  .min(1, "Pick at least one lead.")
  .max(100, "Pick 100 leads or fewer at a time.");

export const leadBulkSchema = z.object({
  ids: leadIdsSchema,
  action: z.enum(LEAD_BULK_ACTIONS, { error: "Pick what to do with the leads." }),
});

export const leadAssignSchema = z.object({
  /** Blank sends the lead back to the pool. */
  ownerId: z.preprocess(blankToNull, z.string().max(40).nullable()),
});

/** The reply strip above the list: who is owed a first reply, and how fast replies go. */
export type LeadReplyFacts = {
  /** New leads nobody has replied to yet. */
  waiting: number;
  /** Of those, the ones past their reply-by time. */
  late: number;
  /** The lead to open first: the earliest reply-by. */
  nextId: string | null;
  /** Median minutes from coming in to the first reply, for replies this month; null when none. */
  medianMinutes: number | null;
};

export type LeadListSummary = {
  /** Leads in each status tab, under the other filters. */
  tabs: Record<LeadTab, number>;
  /** Unassigned leads in the current tab, under the other filters. */
  unassigned: number;
  reply: LeadReplyFacts;
};

export type LeadBoardColumn = {
  status: LeadStatus;
  /** All the leads in the column; `rows` holds the first of them. */
  total: number;
  rows: LeadRow[];
  /** New leads past their reply-by time (the New column). */
  overdue: number;
  /** Contacted leads with no open task (the Contacted column). */
  noNextStep: number;
};

export type LeadBoardResult = {
  columns: LeadBoardColumn[];
  /** Converted and disqualified leads, most recently changed first. */
  closed: { total: number; rows: LeadRow[] };
  /** Suggestions turned down in review; they open in the review queue. Reviewers only. */
  rejected: number;
  /** Every lead the user can see, before filters: zero shows the empty state. */
  grandTotal: number;
};

// ---------- Opportunities (E1-03) ----------

// ---------- Pipeline stages (ADR-005, E12-17) ----------
//
// Stages are data, not a Prisma enum: each organisation has its own ordered list of open
// stages, then exactly one won and one lost stage. A deal names its stage by `key`, which never
// changes. The scoring and dashboards specs are written against stage position and probability
// (docs/01-product/02-scoring-and-grading-spec.md, "Stages"), so code never assumes an open
// stage exists by name: it reads the organisation's list (`getStageConfig`).

/** A stage's stable key: upper-case letters, digits and underscores. */
export type StageKey = string;

export const STAGE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,39}$/;

/**
 * The standard keys every organisation starts with. Code may name one where no organisation is
 * involved (seeds, tests, templates); won and lost are always these two keys.
 */
export const DefaultStage = {
  QUALIFY: "QUALIFY",
  DISCOVER: "DISCOVER",
  PROPOSE: "PROPOSE",
  NEGOTIATE: "NEGOTIATE",
  CLOSED_WON: "CLOSED_WON",
  CLOSED_LOST: "CLOSED_LOST",
} as const;
/** One of the standard keys, as a type (seeds and tests). */
export type DefaultStage = (typeof DefaultStage)[keyof typeof DefaultStage];

/** The won stage: 100%, always present, never removed. */
export const WON_STAGE: StageKey = DefaultStage.CLOSED_WON;
/** The lost stage: 0%, always present, never removed. */
export const LOST_STAGE: StageKey = DefaultStage.CLOSED_LOST;
/** Won and lost: every other stage is open. */
export const CLOSED_STAGES: readonly StageKey[] = [WON_STAGE, LOST_STAGE];

/** Open deals, as a Prisma filter on Opportunity.stage. */
export const OPEN_STAGE_FILTER = { notIn: [WON_STAGE, LOST_STAGE] };

export const MIN_OPEN_STAGES = 2;
export const MAX_OPEN_STAGES = 10;
export const MAX_STAGE_NAME = 40;

/**
 * One stage as an organisation sets it: its key, name and win probability (0-1). Won is always
 * 1 and lost always 0.
 */
export type StageSetting = {
  stage: StageKey;
  name: string;
  probability: number;
  /** E22-05: the key of the pipeline an open stage belongs to; absent means the main one. */
  pipeline?: string;
};

// ---------- Pipelines (ADR-009, E22-05) ----------

/** The pipeline every organisation has; its key never changes and it is never deleted. */
export const MAIN_PIPELINE = "MAIN";
export const MAX_PIPELINE_NAME = 40;

/** One of an organisation's pipelines. */
export type PipelineDef = {
  key: string;
  name: string;
  order: number;
  /** What won and lost are called here; null uses the main pipeline's names. */
  wonName: string | null;
  lostName: string | null;
};

/** What every organisation has before it adds a pipeline of its own. */
export const DEFAULT_PIPELINES: readonly PipelineDef[] = [
  { key: MAIN_PIPELINE, name: "Main", order: 0, wonName: null, lostName: null },
];

export const pipelineInputSchema = z.object({
  name: z
    .string({ error: "Give the pipeline a name." })
    .trim()
    .min(1, "Give the pipeline a name.")
    .max(MAX_PIPELINE_NAME, `Keep the name under ${MAX_PIPELINE_NAME} characters.`),
});

/** The stages a new pipeline starts with, until its admin sets its own. */
export const STARTER_STAGES: readonly { name: string; probability: number }[] = [
  { name: "New", probability: 0.1 },
  { name: "In progress", probability: 0.4 },
  { name: "Agreed", probability: 0.75 },
];

/**
 * An organisation's whole pipeline, in order: its open stages by position, then won, then lost
 * (`buildStageConfig` keeps that shape).
 */
export type StageConfig = readonly StageSetting[];

/** The list every organisation starts with; the migration writes the same rows. */
export const DEFAULT_STAGES: StageConfig = [
  { stage: DefaultStage.QUALIFY, name: "Qualify", probability: 0.1 },
  { stage: DefaultStage.DISCOVER, name: "Discover", probability: 0.25 },
  { stage: DefaultStage.PROPOSE, name: "Propose", probability: 0.5 },
  { stage: DefaultStage.NEGOTIATE, name: "Negotiate", probability: 0.75 },
  { stage: DefaultStage.CLOSED_WON, name: "Closed won", probability: 1 },
  { stage: DefaultStage.CLOSED_LOST, name: "Closed lost", probability: 0 },
];

/** Settings, Pipeline stages (E12-17, E12-18): the list and what holds each stage. */
export type StageSettingsView = {
  /** E22-05: the organisation's pipelines, the one shown, and the plan's limit (null = none). */
  pipelines: (PipelineDef & { deals: number })[];
  pipeline: string;
  pipelineLimit: number | null;
  /** Every stage of the pipeline shown, in order (open stages, won, lost). */
  stages: StageSetting[];
  /** False while the organisation still has the standard stages it started with. */
  customised: boolean;
  /** Deals per stage key: a stage that holds any cannot be removed. */
  deals: Record<StageKey, number>;
  /** Open deals in all, which saving rescores. */
  openDealTotal: number;
};

const PROBABILITY_RANGE = "An open stage's win probability is between 1% and 99%.";

const stageRowSchema = z.object({
  /** The stage's key, or null for a stage the admin is adding. */
  stage: z.preprocess(
    blankToNull,
    z.string().regex(STAGE_KEY_PATTERN, "This stage no longer exists. Reload the page.").nullable(),
  ),
  name: z
    .string({ error: "Give the stage a name." })
    .trim()
    .min(1, "Give the stage a name.")
    .max(MAX_STAGE_NAME, `Keep the name under ${MAX_STAGE_NAME} characters.`),
  probability: z.coerce
    .number({ error: "Enter a win probability." })
    .min(0, PROBABILITY_RANGE)
    .max(1, PROBABILITY_RANGE),
});

/** One row as onboarding and Settings send it. */
export type StageRow = z.output<typeof stageRowSchema>;

/** The parts of a stage an organisation sets: where a rule's message is shown. */
export type StageField = "name" | "probability";

/**
 * The whole list, as onboarding and Settings save it: the open stages in the order sent, plus
 * won and lost once each (anywhere in the list; they always end up last). Each rule names the
 * row (by its place in what was sent) and the field it is about, so a screen can show the
 * message next to that field (E12-18). Whether a key belongs to the organisation, and whether a
 * stage left out still holds deals, is the mutation's check (`planStageSave`).
 */
export const stageSettingsSchema = z.array(stageRowSchema).superRefine((rows, ctx) => {
  const issue = (message: string, path: (string | number)[] = []) =>
    ctx.addIssue({ code: "custom", message, path });
  const count = (key: StageKey) => rows.filter((r) => r.stage === key).length;
  if (count(WON_STAGE) !== 1 || count(LOST_STAGE) !== 1) {
    return issue("Keep one won stage and one lost stage.");
  }
  const keys = rows.flatMap((r) => (r.stage ? [r.stage] : []));
  if (new Set(keys).size !== keys.length) return issue("Send each stage once.");

  const names = rows.map((r) => r.name.toLowerCase());
  names.forEach((name, i) => {
    if (names.indexOf(name) !== names.lastIndexOf(name)) {
      issue("Give each stage a different name.", [i, "name"]);
    }
  });

  const open = rows
    .map((r, index) => ({ ...r, index }))
    .filter((r) => !CLOSED_STAGES.includes(r.stage ?? ""));
  if (open.length < MIN_OPEN_STAGES) {
    issue(`Keep at least ${MIN_OPEN_STAGES} open stages.`);
  } else if (open.length > MAX_OPEN_STAGES) {
    issue(`Keep at most ${MAX_OPEN_STAGES} open stages.`);
  }
  open.forEach((r, i) => {
    if (r.probability <= 0 || r.probability >= 1) {
      issue(PROBABILITY_RANGE, [r.index, "probability"]);
    } else if (i > 0 && r.probability < open[i - 1]!.probability) {
      issue("A later stage cannot be less likely to win than an earlier one.", [
        r.index,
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

/**
 * The annual value as typed ("1,250,000" or "1250000.50"), in the main unit of the
 * organisation's currency (E12-16). The mutation stores it as minor units with `toMinorUnits`.
 */
const annualValue = z.preprocess(
  parseMajorAmount,
  z
    .number({ error: "Enter the annual value, like 250,000." })
    .min(0, "Enter the annual value, like 250,000.")
    .max(1e11, "That value is too large."),
);

/** Add or edit an opportunity's details. The stage moves only through stageChangeSchema. */
export const opportunityInputSchema = z.object({
  accountId: z.string({ error: "Pick the account." }).trim().min(1, "Pick the account."),
  name: z
    .string({ error: "Enter a name for the deal." })
    .trim()
    .min(1, "Enter a name for the deal.")
    .max(120, "Keep it under 120 characters."),
  amount: annualValue,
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
  /**
   * Create only: the column the deal was added from. Whether it is one of the organisation's
   * open stages is the mutation's check.
   */
  stage: z.preprocess(
    blankToNull,
    z
      .string({ error: "Pick an open stage." })
      .regex(STAGE_KEY_PATTERN, "Pick an open stage.")
      .refine((v) => !CLOSED_STAGES.includes(v), "Pick an open stage.")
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
    stage: z.string({ error: "Pick a stage." }).regex(STAGE_KEY_PATTERN, "Pick a stage."),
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
      v.stage === LOST_STAGE &&
      !(LOST_REASONS as readonly string[]).includes(v.lostReason ?? "")
    ) {
      ctx.addIssue({ code: "custom", path: ["lostReason"], message: "Pick a reason." });
    }
  });

export type StageChange = z.output<typeof stageChangeSchema>;

// ---------- Board (E1-04) ----------

export const GRADES = Object.values(Grade);

export type BoardParams = {
  q: string;
  owner: string[];
  grade: Grade[];
  sector: SectorKey[];
  /** E22-05: the pipeline the board shows; absent is the main one. */
  pipeline?: string;
};

export type BoardCard = {
  id: string;
  /** Custom field values (E18-03), for the CSV export. */
  customFields?: unknown;
  name: string;
  account: string;
  stage: StageKey;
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

/** One open stage of the organisation: a board column. Won and lost are drop zones. */
export type BoardColumn = {
  stage: StageKey;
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
  stage: StageKey;
  /** E22-05: the pipeline the deal runs in; absent means the main one. */
  pipelineKey?: string;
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
