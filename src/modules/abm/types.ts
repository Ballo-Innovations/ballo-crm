// abm module - Buying committees, account plans, playbooks.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import { CommitteeRole, Tier } from "@prisma/client";
import type { Sector, Stage, Stance } from "@prisma/client";
import { z } from "zod";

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
] as const;
export type AbmSortKey = (typeof ABM_SORTS)[number];
export type SortDir = "asc" | "desc";

/** The ABM tab's URL state: `/accounts?tab=abm&q&tier&sort`. */
export type AbmParams = {
  q: string;
  tier: Tier[];
  sort: AbmSortKey;
  dir: SortDir;
};

/** One row of the strategic accounts table. Money is integer ngwee. */
export type StrategicRow = {
  id: string;
  name: string;
  city: string | null;
  sector: Sector;
  tier: Tier;
  owner: string;
  engagementScore: number;
  /** Sum of active subscriptions. */
  arr: number;
  /** Sum of the amounts of deals not yet won or lost. */
  pipeline: number;
};

export type StrategicListResult = {
  rows: StrategicRow[];
  /** Rows matching the search and filters. */
  total: number;
  /** Strategic accounts this user may see at all. */
  grandTotal: number;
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

// ---------- Account plan (read-only here; the editor is E3-04) ----------

export type PlaybookTask = { task: string; done: boolean; dueDate: string | null };

export type AccountPlanView = {
  objectives: string;
  strategy: string;
  playbook: PlaybookTask[];
  updatedAt: Date;
};

/** The ABM drawer: the account, its open deals' committees and its plan. */
export type AbmAccountDetail = {
  id: string;
  name: string;
  sector: Sector;
  tier: Tier;
  owner: string;
  plan: AccountPlanView | null;
  deals: { id: string; name: string; stage: Stage; amount: number; committee: CommitteeView }[];
};
