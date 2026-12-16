// abm module - Buying committees, account plans, playbooks.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import { CommitteeRole, Tier } from "@prisma/client";
import type { SalesAssetKind, Stance } from "@prisma/client";

import type { StageKey } from "@/modules/pipeline/types";
import { z } from "zod";

import type { SectorKey } from "@/modules/sectors/types";

// ---------- Strategic accounts (E3-03) ----------

/** ABM covers the strategic tiers only (PRD: Tier 1 and Tier 2 accounts). */
export const STRATEGIC_TIERS: readonly Tier[] = [Tier.TIER1, Tier.TIER2];

export const ABM_SORTS = [
  "name",
  "sector",
  "tier",
  "owner",
  "arr",
  "pipeline",
  "engagement",
  "coverage",
  "plan",
] as const;
export type AbmSortKey = (typeof ABM_SORTS)[number];
export type SortDir = "asc" | "desc";

/** Whose key accounts the list shows: everyone's, or only this user's. */
export type AbmWho = "all" | "me";

/** The key accounts tab's URL state: `/accounts?tab=abm&q&tier&sort&who&needs`. */
export type AbmParams = {
  q: string;
  tier: Tier[];
  sort: AbmSortKey;
  dir: SortDir;
  /** "me": only the accounts this user owns. Left out means everyone's. */
  who?: AbmWho;
  /** Only the accounts that need attention (see `AttentionReason`). */
  needs?: boolean;
};

/**
 * Why a key account needs attention (page review, 16 Dec 2026): no economic buyer on its biggest
 * open deal ("eb", only where buying committees are switched on), no account plan ("plan"), or
 * plan tasks past their due date ("late").
 */
export const ATTENTION_REASONS = ["eb", "plan", "late"] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

/** The buying committee column: coverage on the account's biggest open deal. */
export type CommitteeCell = {
  dealId: string;
  dealName: string;
  /** 0 to 100: the weights of the scoring roles held (scoring spec `c_bc`). */
  coverage: number;
  /** The scoring roles nobody holds yet, heaviest first. */
  missing: CommitteeRole[];
};

/** The account plan column: playbook progress. */
export type PlanCell = {
  done: number;
  total: number;
  /** Open tasks whose due date is before today. */
  overdue: number;
  /** The due date of the next open task ("2026-12-23"), null when it has none. */
  nextDue: string | null;
};

/** One row of the strategic accounts table. Money is integer ngwee. */
export type StrategicRow = {
  id: string;
  name: string;
  city: string | null;
  sector: SectorKey;
  /** The organisation's name for the sector (E12-15). */
  sectorName: string;
  tier: Tier;
  ownerId: string;
  owner: string;
  engagementScore: number;
  /** Sum of active subscriptions. */
  arr: number;
  /** Sum of the amounts of deals not yet won or lost. */
  pipeline: number;
  /** How many deals are not yet won or lost. */
  openDeals: number;
  /** Null when the account has no open deal. */
  committee: CommitteeCell | null;
  /** Null when the account has no plan. */
  plan: PlanCell | null;
  attention: AttentionReason[];
};

/** The key accounts KPIs, over every key account this user may see (filters do not apply). */
export type KeyAccountSummary = {
  total: number;
  tier1: number;
  tier2: number;
  arr: number;
  pipeline: number;
  openDeals: number;
  /** Mean coverage (0 to 100) of the accounts with an open deal; null when none has one. */
  avgCoverage: number | null;
  /** Accounts with an open deal whose committee holds all four scoring roles. */
  fullyMapped: number;
  withDeals: number;
  /** Accounts with an account plan. */
  plans: number;
  /** Accounts with overdue plan tasks. */
  overdue: number;
};

export type StrategicListResult = {
  rows: StrategicRow[];
  /** Rows matching the search and filters. */
  total: number;
  /** Strategic accounts this user may see at all. */
  grandTotal: number;
  /** Rows per tier after the search, owner and attention filters (the tier tabs' counts). */
  tierCounts: Record<Tier, number>;
  /** Key accounts that need attention, whatever the filters. */
  attentionCount: number;
  summary: KeyAccountSummary;
};

// ---------- Buying committee ----------

export type CommitteeMemberView = {
  id: string;
  contactId: string;
  name: string;
  title: string | null;
  stance: Stance;
  role: CommitteeRole;
  engaged: boolean;
};

/** One deal's committee, with the account's contacts that can be added to it. */
export type CommitteeView = {
  opportunityId: string;
  members: CommitteeMemberView[];
  contacts: { id: string; name: string }[];
  /** 0 to 1 (scoring spec, `c_bc`). */
  coverage: number;
  /** Whether this user may add, change or remove members (records.edit on the deal). */
  canEdit: boolean;
};

const flag = z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean());

/** Add a contact to a deal's committee (E3-02). */
export const committeeAddSchema = z.object({
  contactId: z.string({ error: "Pick a contact." }).trim().min(1, "Pick a contact."),
  role: z.enum(CommitteeRole, { error: "Pick a role." }),
  engaged: flag,
});
export type CommitteeAddInput = z.output<typeof committeeAddSchema>;

/** Change a member's role or engaged flag (E3-02). */
export const committeeUpdateSchema = z.object({
  role: z.enum(CommitteeRole, { error: "Pick a role." }),
  engaged: flag,
});
export type CommitteeUpdateInput = z.output<typeof committeeUpdateSchema>;

// ---------- Account plan and playbook (E3-04) ----------

export type PlaybookTask = { task: string; done: boolean; dueDate: string | null };

export type AccountPlanView = {
  objectives: string;
  strategy: string;
  playbook: PlaybookTask[];
  updatedAt: Date;
};

export const PLAN_TEXT_MAX = 4000;
export const PLAYBOOK_TASK_MAX = 200;
export const PLAYBOOK_MAX_TASKS = 50;

const planText = (what: string) =>
  z
    .string({ error: `Write the ${what}.` })
    .trim()
    .min(1, `Write the ${what}.`)
    .max(PLAN_TEXT_MAX, "Keep it under 4,000 characters.");

const dueDate = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date.")
    .nullable()
    .default(null),
);

/** One playbook task as the editor sends it. */
export const playbookTaskSchema = z.object({
  task: z
    .string({ error: "Write the task." })
    .trim()
    .min(1, "Write the task.")
    .max(PLAYBOOK_TASK_MAX, "Keep a task under 200 characters."),
  done: z.boolean().default(false),
  dueDate,
});

/** The plan editor: objectives, strategy and the whole playbook (E3-04). */
export const accountPlanSchema = z.object({
  objectives: planText("objectives"),
  strategy: planText("strategy"),
  playbook: z.array(playbookTaskSchema).max(PLAYBOOK_MAX_TASKS, "A playbook holds up to 50 tasks."),
});
export type AccountPlanInput = z.output<typeof accountPlanSchema>;

/**
 * Tick or untick one task. The task text travels with the index so a toggle never lands on a
 * different task when the playbook changed in the meantime.
 */
export const playbookToggleSchema = z.object({
  index: z.number().int().min(0).max(PLAYBOOK_MAX_TASKS),
  task: z.string().trim().min(1).max(PLAYBOOK_TASK_MAX),
  done: z.boolean(),
});
export type PlaybookToggleInput = z.output<typeof playbookToggleSchema>;

/** The ABM drawer: the account, its open deals' committees and its plan. */
export type AbmAccountDetail = {
  id: string;
  name: string;
  sector: SectorKey;
  sectorName: string;
  tier: Tier;
  owner: string;
  plan: AccountPlanView | null;
  deals: { id: string; name: string; stage: StageKey; amount: number; committee: CommitteeView }[];
};

// ---------- Role briefs ----------

/** One committee member's brief, as the drawer shows it. */
export type MemberBriefView = {
  memberId: string;
  opportunityId: string;
  contactId: string;
  name: string;
  firstName: string;
  dealName: string;
  role: CommitteeRole;
  stance: Stance;
  engaged: boolean;
  email: string | null;
  phone: string | null;
  focus: string;
  points: string[];
  questions: string[];
  objection: { says: string; answer: string };
  nextStep: string;
  /** Proof material for this role, best first (at most three). */
  materials: { id: string; title: string; kind: SalesAssetKind; forRole: boolean }[];
  /** Whether this user may send from the deal (its owner or a manager). */
  canSend: boolean;
};

export type BriefDraft = { text: string; source: "ai" | "template" };

export const briefDraftSchema = z.object({
  materialId: z.string().trim().max(40).nullable().optional().default(null),
  regenerate: z.boolean().optional().default(false),
});
