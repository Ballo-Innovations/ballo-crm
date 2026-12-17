import type { LeadChannel, LeadStatus } from "@prisma/client";
import type { StageKey as Stage } from "@/modules/pipeline/types";
import type { SectorKey, SectorOption } from "@/modules/sectors/types";

/** One move of a deal (StageChange). `fromStage` is null when the deal was created. */
export type FunnelMove = { fromStage: Stage | null; toStage: Stage; at: Date };

export type FunnelDeal = {
  id: string;
  name: string;
  account: string;
  owner: string;
  amount: number;
  stage: Stage;
  createdAt: Date;
  lostReason: string | null;
  /** Oldest first. Empty for a deal made before stage history was kept. */
  history: FunnelMove[];
};

export type FunnelLead = {
  id: string;
  company: string;
  status: LeadStatus;
  createdAt: Date;
  firstTouchAt: Date | null;
  convertedOpportunityId: string | null;
};

export type ConversionStep = {
  stage: Stage;
  /** Deals that got at least this far (skipping a stage still passes it). */
  reached: number;
  /** Share of the previous step's deals that got this far; null on the first step. */
  rate: number | null;
};

export type StageTime = { stage: Stage; medianDays: number | null; deals: number };

export type LostReasonRow = { reason: string; count: number; value: number };

export type FunnelFigures = {
  conversion: ConversionStep[];
  timeInStage: StageTime[];
  leadToDeal: { leads: number; converted: number; rate: number | null };
  dealToWon: { deals: number; won: number; lost: number; rate: number | null };
  firstTouch: { touched: number; untouched: number; medianHours: number | null };
  lostReasons: LostReasonRow[];
};

/** The records behind one figure (E17-02 drill-down). */
export type FunnelDrill =
  | { kind: "deal"; key: string; title: string; rows: FunnelDrillDeal[] }
  | { kind: "lead"; key: string; title: string; rows: FunnelDrillLead[] };

export type FunnelDrillDeal = {
  id: string;
  name: string;
  account: string;
  owner: string;
  amount: number;
  stage: Stage;
  /** Days in the stage the figure is about, when it is a time-in-stage figure. */
  days?: number;
};

export type FunnelDrillLead = {
  id: string;
  company: string;
  status: LeadStatus;
  /** Hours to the first touch, when it is a first-touch figure. */
  hours?: number;
};

export type FunnelFilter = {
  from?: string;
  to?: string;
  ownerId?: string;
  sector?: string;
  source?: string;
  /** E22-05, page review: the pipeline to follow; the main one when absent or unknown. */
  pipeline?: string;
  drill?: string;
};

export type FunnelView = FunnelFigures & {
  fromIso: string;
  toIso: string;
  ownerId: string | null;
  sector: SectorKey | null;
  /** The organisation's sectors in its order, archived ones included, for the filter. */
  sectors: SectorOption[];
  source: LeadChannel | null;
  /** People the user may filter by; empty for a rep, who only sees their own. */
  owners: { id: string; name: string }[];
  scope: "own" | "team" | "all";
  drill: FunnelDrill | null;
  /** The pipeline the figures follow (page review): one at a time, the main one by default. */
  pipeline: string;
  /** The organisation's pipelines, to pick from when it has more than one. */
  pipelines: { key: string; name: string }[];
  /** That pipeline's stage names, won and lost under its own names. */
  stageNames: Record<Stage, string>;
};
