// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import { CommitteeRole, Grade, LeadStatus, Sector, Stage } from "@prisma/client";
import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";
import type { TimelineEvent } from "@/modules/accounts/types";

// ---------- Leads (E1-01) ----------

export const LEAD_STATUSES = Object.values(LeadStatus);
/** Statuses a person can pick; CONVERTED is set only by the convert flow (E1-02). */
export const EDITABLE_LEAD_STATUSES = LEAD_STATUSES.filter((s) => s !== LeadStatus.CONVERTED);
export const LEAD_SECTORS = Object.values(Sector);

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  DISQUALIFIED: "Disqualified",
  CONVERTED: "Converted",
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
  sector: z.preprocess(
    blankToNull,
    z.enum(Sector, { error: "Pick a sector from the list." }).nullable(),
  ),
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
});

export type LeadInput = z.output<typeof leadInputSchema>;

export type LeadRow = {
  id: string;
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  sector: Sector | null;
  source: string | null;
  status: LeadStatus;
  notes: string | null;
  ownerId: string | null;
  owner: string | null;
  createdAt: Date;
};

export type LeadListParams = {
  q: string;
  status: LeadStatus[];
  sector: Sector[];
  page: number;
  pageSize: number;
};

export type LeadListResult = {
  rows: LeadRow[];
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
  competitorPresent: flag,
  budgetConfirmed: flag,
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

export type BoardParams = { q: string; owner: string[]; grade: Grade[]; sector: Sector[] };

export type BoardCard = {
  id: string;
  name: string;
  account: string;
  stage: Stage;
  amount: number;
  weightedValue: number;
  grade: Grade;
  score: number;
  ownerId: string;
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
};
