// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import type { CaseSeverity, CaseStatus } from "@prisma/client";
import { ContractStatus, Role } from "@prisma/client";
import { z } from "zod";

/** Who creates, generates and sends contracts (E7-02, E7-04, E7-07). */
export const CONTRACT_ROLES: readonly Role[] = [Role.LEGAL, Role.MANAGER, Role.ADMIN];

/** Who may change a draft's own wording, clause by clause; everyone else fills the blanks. */
export const WORDING_ROLES: readonly Role[] = [Role.LEGAL, Role.ADMIN];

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

export const reasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Say why, in a few words.")
    .max(500, "Keep it under 500 characters."),
});

export const renewSchema = z.object({ createDeal: z.boolean().optional().default(false) });

const templateBody = z
  .string()
  .trim()
  .min(20, "Write the contract text.")
  .max(60_000, "Keep the template under 60,000 characters.");

export const updateDraftSchema = z.object({
  title: z.string().trim().max(160).optional().default(""),
  values: z.record(z.string(), z.string().max(2000)),
  /** The draft's own wording, when it was edited on the contract (Legal and admins). */
  body: templateBody.optional(),
});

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
  /** E18-06: the invoice draft's reference in the accounting system, once pushed. */
  accountingRef: string | null;
  signers: SignerView[];
  createdAt: string;
  templateId: string;
  /** The template version this contract was made from; null for the oldest ones. */
  templateVersion: number | null;
  /** The template text this contract renders from (its own copy). */
  body: string;
  /** True once the wording was edited on the contract and no longer matches its template. */
  wordingChanged: boolean;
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
};

export type TemplateOption = {
  id: string;
  name: string;
  body: string;
  fields: string[];
  /** One line on what it is for, from its first paragraph. */
  summary: string;
};
export type TemplateRow = TemplateOption & {
  version: number;
  archived: boolean;
  contracts: number;
  updatedAt: string;
};
/** One saved text of a template; `body` is null for versions saved before texts were kept. */
export type TemplateVersion = {
  version: number;
  at: string;
  by: string | null;
  body: string | null;
  current: boolean;
};
export type TemplateDetail = TemplateRow & { versions: TemplateVersion[] };
export type AccountOption = { id: string; name: string };

export type RenewalRow = ContractRow & {
  days: number;
  mark: RenewalMark;
  /** E19-05: the account's open support cases, oldest first. */
  openCases?: { id: string; subject: string; severity: CaseSeverity }[];
  renewal: { id: string; status: ContractStatus } | null;
};

// ---------- The renewals page (page review, 16 Dec 2026) ----------

/** Where a renewal has got, from the status of the renewal contract (`Contract.renewal`). */
export type RenewalStage = "none" | "draft" | "out" | "signed";
export const RENEWAL_STAGES: readonly RenewalStage[] = ["none", "draft", "out", "signed"];
export const RENEWAL_STAGE_LABEL: Record<RenewalStage, string> = {
  none: "Not started",
  draft: "Draft",
  out: "Out for signature",
  signed: "Signed",
};

/** When a contract ends, as the list groups it: lapsed, then the 30, 60 and 90 day marks. */
export type RenewalBucket = "late" | "30" | "60" | "90";
export const RENEWAL_BUCKETS: readonly RenewalBucket[] = ["late", "30", "60", "90"];

/** The list's progress filter: nothing started, a draft or out for signature, or signed. */
export type RenewalProgress = "start" | "progress" | "done";

/** One signer of a renewal draft, as the renewal modal shows them. */
export type RenewalSignerView = {
  id: string;
  name: string;
  order: number;
  state: SignerView["state"];
  sentAt: string | null;
  viewedAt: string | null;
  signedAt: string | null;
};

/** The renewal draft of a contract: the contract its `renewal` points at. */
export type RenewalDraftView = {
  id: string;
  title: string;
  status: ContractStatus;
  startDate: string;
  endDate: string;
  createdAt: string;
  /** The renewal deal made with it, when there was one. */
  dealId: string | null;
  /** When it went out for signature (the first signer's email). */
  sentAt: string | null;
  /** When the last signer signed. */
  signedAt: string | null;
  signers: RenewalSignerView[];
};

/** An open support case on the account, as the renewals page shows it. */
export type RenewalCaseView = {
  id: string;
  subject: string;
  severity: CaseSeverity;
  status: CaseStatus;
  openedAt: string;
};

/**
 * One contract on the renewals page: signed or active and ending within 90 days, or ended
 * without a signed renewal (lapsed), which stays until it is renewed.
 */
export type RenewalItem = {
  id: string;
  title: string;
  status: ContractStatus;
  accountId: string;
  accountName: string;
  templateName: string;
  /** Minor units of the organisation's currency. */
  annualValue: number;
  startDate: string;
  endDate: string;
  /** Days until it ends: 0 on its last day, negative once it has ended. */
  days: number;
  bucket: RenewalBucket;
  stage: RenewalStage;
  /** The last 90/60/30 day reminder email the account owner had about it. */
  notifiedMark: RenewalMark | null;
  /** The account owner, who gets the 90, 60 and 30 day reminder emails. */
  owner: { id: string; name: string };
  /** The customer's signatory and their title, from the contract's own values. */
  signatory: { name: string; title: string } | null;
  /** The account's open support cases, the most severe first. */
  cases: RenewalCaseView[];
  /** The renewal draft; null when none was started or the last one was voided. */
  renewal: RenewalDraftView | null;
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
