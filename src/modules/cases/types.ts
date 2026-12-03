// cases module - support cases on an account (E19-05). A user logs them in the account drawer,
// a help desk sends them through POST /api/v1/cases.

import { CaseSeverity, CaseStatus } from "@prisma/client";
import { z } from "zod";

export const SEVERITY_LABEL: Record<CaseSeverity, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Critical",
};

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  OPEN: "Open",
  PENDING: "Pending",
  RESOLVED: "Resolved",
};

/** Most severe first. */
export const SEVERITIES: readonly CaseSeverity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
export const CASE_STATUSES: readonly CaseStatus[] = ["OPEN", "PENDING", "RESOLVED"];

const optionalId = z
  .string()
  .trim()
  .max(40)
  .optional()
  .transform((v) => v || null);

export const caseInputSchema = z.object({
  subject: z.string().trim().min(1, "Say what the case is about.").max(200),
  body: z
    .string()
    .trim()
    .max(4000)
    .optional()
    .transform((v) => v || null),
  severity: z.nativeEnum(CaseSeverity, { errorMap: () => ({ message: "Pick a severity." }) }),
  contactId: optionalId,
  ownerId: optionalId,
});
export type CaseInput = z.input<typeof caseInputSchema>;

export const moveCaseSchema = z.object({
  status: z.nativeEnum(CaseStatus, { errorMap: () => ({ message: "Pick a status." }) }),
});

/** POST /api/v1/cases: a help desk's case, named by its own id so a retry is not a new case. */
export const apiCaseSchema = z.object({
  accountId: z.string().trim().min(1, "Name the account.").max(40),
  subject: z.string().trim().min(1, "Say what the case is about.").max(200),
  body: z.string().trim().max(4000).optional(),
  severity: z.nativeEnum(CaseSeverity).optional().default("MEDIUM"),
  contactEmail: z.string().trim().toLowerCase().email().max(200).optional(),
  source: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[\w.-]+$/, "Use letters, digits, dots and dashes.")
    .optional()
    .default("api"),
  externalRef: z.string().trim().min(1).max(120).optional(),
});

export type CaseRow = {
  id: string;
  subject: string;
  body: string | null;
  severity: CaseSeverity;
  status: CaseStatus;
  openedAt: string;
  resolvedAt: string | null;
  contactId: string | null;
  contactName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  source: string;
};

export type CasesView = {
  rows: CaseRow[];
  canEdit: boolean;
  contacts: { id: string; name: string }[];
  owners: { id: string; name: string }[];
};

export type SeverityCount = { severity: CaseSeverity; count: number };

/** Why upsell waits on an account, shown on its recommendation cards. */
export type CaseHold = { label: string; why: string; caseId: string };
