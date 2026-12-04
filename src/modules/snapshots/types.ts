// snapshots module (E17-04) - weekly forecast snapshots, what changed between two, and forecast
// accuracy once a period has closed.

import type { Grade } from "@prisma/client";
import type { StageKey as Stage } from "@/modules/pipeline/types";

/** A deal as a snapshot holds it. */
export type SnapDeal = {
  opportunityId: string;
  name: string;
  stage: Stage;
  amount: number;
  closeDate: Date;
  grade: Grade | null;
};

export type ChangeKind =
  "ADDED" | "PULLED_IN" | "AMOUNT_UP" | "AMOUNT_DOWN" | "PUSHED_OUT" | "WON" | "LOST" | "REMOVED";

export const CHANGE_LABEL: Record<ChangeKind, string> = {
  ADDED: "Added",
  PULLED_IN: "Pulled in",
  AMOUNT_UP: "Amount up",
  AMOUNT_DOWN: "Amount down",
  PUSHED_OUT: "Pushed out",
  WON: "Won",
  LOST: "Lost",
  REMOVED: "Removed",
};

/** The order of the waterfall's bars, between the old total and the new. */
export const CHANGE_ORDER: readonly ChangeKind[] = [
  "ADDED",
  "PULLED_IN",
  "AMOUNT_UP",
  "AMOUNT_DOWN",
  "PUSHED_OUT",
  "WON",
  "LOST",
  "REMOVED",
];

export type ChangedDeal = {
  opportunityId: string;
  name: string;
  /** What the deal did to the open pipeline for the period, in ngwee (+ or -). */
  delta: number;
  fromStage: Stage | null;
  toStage: Stage | null;
  fromCloseDate: Date | null;
  toCloseDate: Date | null;
};

export type WaterfallBar = { kind: ChangeKind; total: number; deals: ChangedDeal[] };

export type SnapshotDiff = {
  /** Open pipeline closing in the period, at each snapshot (ngwee). */
  from: number;
  to: number;
  bars: WaterfallBar[];
  /** Deals that moved stage while staying open (no value change on their own). */
  moved: ChangedDeal[];
};

export type SnapshotOption = { id: string; takenAt: Date; label: string };

export type Accuracy =
  | { status: "NO_SNAPSHOT"; periodLabel: string }
  | {
      status: "OK";
      periodLabel: string;
      commit: number;
      closed: number;
      /** Closed over the commit forecast taken at the start of the period; null for a zero commit. */
      accuracy: number | null;
      takenAt: Date;
    };

export type SnapshotsView = {
  periodLabel: string;
  snapshots: SnapshotOption[];
  fromId: string | null;
  toId: string | null;
  diff: SnapshotDiff | null;
  accuracy: Accuracy;
  canTake: boolean;
};
