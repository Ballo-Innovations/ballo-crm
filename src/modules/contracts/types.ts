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
  annualValue: { label: "Annual value (ZMW)", kind: "money" },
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
  /** Only for the people who send contracts: the link to pass on by hand if an email is lost. */
  link: string | null;
};

export type ContractDetail = ContractRow & {
  opportunityId: string | null;
  opportunityName: string | null;
  text: string;
  hasSignedPdf: boolean;
  signers: SignerView[];
  createdAt: string;
};

export type TemplateOption = { id: string; name: string; body: string; fields: string[] };
export type AccountOption = { id: string; name: string };

export type RenewalRow = ContractRow & {
  days: number;
  mark: RenewalMark;
  /** E19-05: the account's open support cases, oldest first. */
  openCases?: { id: string; subject: string; severity: CaseSeverity }[];
};

/** What the public signing page needs: nothing about other signers' tokens. */
export type SigningView = {
  state: "ready" | "used" | "closed";
  signer: { name: string; email: string; signedAt: string | null };
  contract: { title: string; accountName: string; annualValue: number; text: string };
  waitingOn: number;
};
