// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import { LeadStatus, Sector } from "@prisma/client";
import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";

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
