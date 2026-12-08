// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import type { CaseSeverity } from "@prisma/client";
import { ContractStatus, Role } from "@prisma/client";
import { z } from "zod";

/** Who creates, generates and sends contracts (E7-02, E7-04, E7-07). */
export const CONTRACT_ROLES: readonly Role[] = [Role.LEGAL, Role.MANAGER, Role.ADMIN];

export type MergeValues = Record<string, string>;

export type MergeFieldKind = "text" | "money" | "date" | "number";
export type MergeFieldDef = { label: string; kind: MergeFieldKind; hint?: string };

/** The merge fields the seeded templates use. `startDate`, `endDate` and `annualValue` also
 * set the contract's own dates and value, so every template carries them. */
export const MERGE_FIELD_DEFS: Record<string, MergeFieldDef> = {
  accountName: { label: "Customer name", kind: "text" },
  accountCity: { label: "Customer city", kind: "text" },
  sector: { label: "Sector", kind: "text" },
  services: { label: "Services", kind: "text", hint: "Comma separated" },
  annualValue: { label: "Annual value", kind: "money" },
  startDate: { label: "Start date", kind: "date" },
  endDate: { label: "End date", kind: "date" },
  termMonths: { label: "Term (months)", kind: "number" },
  paymentTerms: { label: "Payment terms", kind: "text" },
  uptime: { label: "Uptime commitment", kind: "text" },
  responseHours: { label: "Response time (hours)", kind: "number" },
  customerSignatory: { label: "Customer signatory", kind: "text" },
  customerTitle: { label: "Signatory title", kind: "text" },
};

/** Fields every template must use: they become the contract's columns. */
export const REQUIRED_TEMPLATE_FIELDS = ["annualValue", "startDate", "endDate"] as const;

export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  PARTIALLY_SIGNED: "Partially signed",
  SIGNED: "Signed",
  ACTIVE: "Active",
  EXPIRED: "Expired",
  TERMINATED: "Terminated",
  VOIDED: "Cancelled",
};
export const CONTRACT_STATUSES = Object.values(ContractStatus);

export type RenewalMark = 90 | 60 | 30;

// ---------- Inputs ----------

const id = z.string().trim().min(1).max(40);

export const createContractSchema = z.object({
  templateId: id.refine(Boolean, "Pick a template."),
  accountId: id.refine(Boolean, "Pick an account."),
  opportunityId: z.string().trim().max(40).optional().default(""),
  title: z.string().trim().max(160).optional().default(""),
  values: z.record(z.string(), z.string().max(2000)),
});
export type CreateContractInput = z.input<typeof createContractSchema>;

export const signerSchema = z.object({
  name: z.string().trim().min(1, "Enter the signer's name.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email.").max(200),
});

export const sendContractSchema = z.object({
  signers: z
    .array(signerSchema)
    .min(1, "Add at least one signer.")
    .max(5, "Five signers at most.")
    .refine(
      (s) => new Set(s.map((x) => x.email)).size === s.length,
      "Each signer needs a different email.",
    ),
});
export type SendContractInput = z.input<typeof sendContractSchema>;

export const updateDraftSchema = z.object({
  title: z.string().trim().max(160).optional().default(""),
  values: z.record(z.string(), z.string().max(2000)),
});

export const reasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Say why, in a few words.")
    .max(500, "Keep it under 500 characters."),
});

export const requestApprovalSchema = z.object({
  note: z.string().trim().max(500, "Keep it under 500 characters.").optional().default(""),
});

export const decideApprovalSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    comment: z.string().trim().max(500, "Keep it under 500 characters.").optional().default(""),
  })
  .refine((v) => v.decision === "APPROVE" || v.comment.length >= 3, {
    message: "Say why it is rejected, in a few words.",
    path: ["comment"],
  });

/** Settings: null turns approval off; 0 means every contract. Value in major units (ZMW). */
export const approvalRuleSchema = z.object({
  over: z.union([z.null(), z.coerce.number().min(0, "0 or more").max(1_000_000_000)]),
});

/** Who may approve a contract before it is sent. */
export const CONTRACT_APPROVER_ROLES: readonly Role[] = [Role.MANAGER, Role.ADMIN];

export const renewSchema = z.object({ createDeal: z.boolean().optional().default(false) });

const templateBody = z
  .string()
  .trim()
  .min(20, "Write the contract text.")
  .max(60_000, "Keep the template under 60,000 characters.");

export const templateSchema = z.object({
  name: z.string().trim().min(2, "Name the template.").max(80, "Keep it under 80 characters."),
  body: templateBody,
});

export const emailTemplatesSchema = z.record(
  z.string(),
  z
    .string()
    .trim()
    .regex(/^\d{0,10}$/, "Use the number of the template in BalloAds."),
);

export const signSchema = z.object({
  token: z.string().trim().min(20).max(100),
  signature: z.string().min(1, "Add a signature to continue.").max(700_100),
  consent: z.literal(true, { message: "Tick the box to agree to sign electronically." }),
});

// ---------- Rows ----------

export type ContractRow = {
  id: string;
  title: string;
  status: ContractStatus;
  accountId: string;
  accountName: string;
  templateName: string;
  annualValue: number;
  startDate: string;
  endDate: string;
  hasPdf: boolean;
  updatedAt: string;
};

export type SignerView = {
  id: string;
  name: string;
  email: string;
  order: number;
  signedAt: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  expiresAt: string | null;
  reminderCount: number;
  /** "ready" to sign, "waiting" for an earlier signer, "expired", or "used"/"closed". */
  state: "ready" | "used" | "closed" | "waiting" | "expired";
  /** Only for the people who send contracts: the link to pass on by hand if an email is lost. */
  link: string | null;
};

export type ContractEvent = { at: string; text: string };

export type ContractDetail = ContractRow & {
  opportunityId: string | null;
  opportunityName: string | null;
  text: string;
  hasSignedPdf: boolean;
  signers: SignerView[];
  createdAt: string;
  templateId: string;
  /** The template text this contract renders from (its own copy). */
  body: string;
  values: MergeValues;
  fields: string[];
  terminatedAt: string | null;
  terminationReason: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  renewedFrom: { id: string; title: string } | null;
  renewal: { id: string; title: string; status: ContractStatus } | null;
  risks: { key: string; level: "high" | "medium"; text: string }[];
  events: ContractEvent[];
  approval: {
    state: "NOT_NEEDED" | "NEEDED" | "PENDING" | "APPROVED" | "REJECTED";
    requestedBy: string | null;
    note: string | null;
    decidedBy: string | null;
    comment: string | null;
    /** The viewer may approve or reject the open request. */
    canDecide: boolean;
  } | null;
};

export type TemplateOption = { id: string; name: string; body: string; fields: string[] };
export type TemplateRow = TemplateOption & {
  version: number;
  archived: boolean;
  contracts: number;
  updatedAt: string;
};
export type AccountOption = { id: string; name: string };

export type RenewalRow = ContractRow & {
  days: number;
  mark: RenewalMark;
  /** E19-05: the account's open support cases, oldest first. */
  openCases?: { id: string; subject: string; severity: CaseSeverity }[];
  renewal: { id: string; status: ContractStatus } | null;
};

/** What the public signing page needs: nothing about other signers' tokens. */
export type SigningView = {
  state: "ready" | "used" | "closed" | "waiting" | "expired";
  /** Once everyone has signed, a signer can download the signed copy with their link. */
  signedPdf: boolean;
  /** Who sent it: the organisation's name, shown in the header. */
  orgName: string;
  signer: { name: string; email: string; signedAt: string | null };
  contract: {
    title: string;
    accountName: string;
    /** Minor units of `currency`, the organisation's (E12-16). */
    annualValue: number;
    currency: string;
    /** The organisation's time zone, for the signing time. */
    timeZone: string;
    text: string;
  };
  waitingOn: number;
};
