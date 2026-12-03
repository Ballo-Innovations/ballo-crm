// calibration module - the report's view (E16-07).

import type { Role } from "@prisma/client";

import type { CalibrationRow, FactorRow } from "./service";

/** Who reads the calibration report. */
export const CALIBRATION_ROLES: readonly Role[] = ["ADMIN", "MANAGER"];

export type CalibrationView = {
  fromIso: string;
  toIso: string;
  closed: number;
  /** Closed deals with no score stored before they closed, left out of the report. */
  unscored: number;
  grades: CalibrationRow[];
  bands: CalibrationRow[];
  factors: FactorRow[];
};
