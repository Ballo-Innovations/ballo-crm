// reports module - types (E17-07): self-service reports built from fixed sources and fields.
// Every source, field, filter and measure is a table here; nothing free-form reaches the
// database. Client-safe.

import {
  ContractStatus,
  EngagementType,
  Grade,
  LeadChannel,
  LeadStatus,
  Lifecycle,
  QuoteStatus,
  Tier,
} from "@prisma/client";
import { z } from "zod";

export const REPORT_SOURCES = [
  "leads",
  "deals",
  "accounts",
  "activities",
  "contracts",
  "quotes",
] as const;
export type ReportSource = (typeof REPORT_SOURCES)[number];

export const SOURCE_LABEL: Record<ReportSource, string> = {
  leads: "Leads",
  deals: "Deals",
  accounts: "Accounts",
  activities: "Activities",
  contracts: "Contracts",
  quotes: "Quotes",
};

export type FieldKind = "text" | "enum" | "number" | "money" | "date";

export type ReportField = {
  key: string;
  label: string;
  kind: FieldKind;
  /** The values an enum field takes, for filters. */
  values?: readonly string[];
  /** E21-02: a deal's value, a count instead of money when the organisation has a unit. */
  deal?: true;
};

const owner: ReportField = { key: "owner", label: "Owner", kind: "text" };
/** The organisation's own sector name (E12-15). */
const sector: ReportField = { key: "sector", label: "Sector", kind: "text" };
const account: ReportField = { key: "account", label: "Account", kind: "text" };

/** The fields of each source, in the order the builder lists them. */
export const SOURCE_FIELDS: Record<ReportSource, readonly ReportField[]> = {
  leads: [
    { key: "company", label: "Company", kind: "text" },
    { key: "contactName", label: "Contact", kind: "text" },
    { key: "status", label: "Status", kind: "enum", values: Object.values(LeadStatus) },
    sector,
    { key: "channel", label: "Came in via", kind: "enum", values: Object.values(LeadChannel) },
    { key: "source", label: "Source", kind: "text" },
    owner,
    { key: "createdAt", label: "Created", kind: "date" },
  ],
  deals: [
    { key: "name", label: "Deal", kind: "text" },
    account,
    // The stage key (E12-17): each organisation has its own stages, so any key, as text.
    { key: "stage", label: "Stage", kind: "text" },
    { key: "grade", label: "Grade", kind: "enum", values: Object.values(Grade) },
    sector,
    { key: "amount", label: "Amount", kind: "money", deal: true },
    { key: "weightedValue", label: "Weighted value", kind: "money", deal: true },
    { key: "score", label: "Score", kind: "number" },
    owner,
    { key: "closeDate", label: "Close date", kind: "date" },
    { key: "createdAt", label: "Created", kind: "date" },
  ],
  accounts: [
    { key: "name", label: "Account", kind: "text" },
    sector,
    { key: "tier", label: "Tier", kind: "enum", values: Object.values(Tier) },
    { key: "lifecycle", label: "Lifecycle", kind: "enum", values: Object.values(Lifecycle) },
    { key: "city", label: "City", kind: "text" },
    owner,
    { key: "engagementScore", label: "Engagement score", kind: "number" },
    { key: "createdAt", label: "Created", kind: "date" },
  ],
  activities: [
    { key: "title", label: "Activity", kind: "text" },
    { key: "type", label: "Type", kind: "enum", values: Object.values(EngagementType) },
    account,
    sector,
    { key: "occurredAt", label: "When", kind: "date" },
  ],
  contracts: [
    { key: "title", label: "Contract", kind: "text" },
    account,
    { key: "status", label: "Status", kind: "enum", values: Object.values(ContractStatus) },
    { key: "annualValue", label: "Annual value", kind: "money" },
    { key: "startDate", label: "Starts", kind: "date" },
    { key: "endDate", label: "Ends", kind: "date" },
  ],
  quotes: [
    { key: "number", label: "Quote", kind: "number" },
    { key: "deal", label: "Deal", kind: "text" },
    account,
    { key: "status", label: "Status", kind: "enum", values: Object.values(QuoteStatus) },
    { key: "total", label: "Total", kind: "money" },
    { key: "createdAt", label: "Created", kind: "date" },
  ],
};

export const FILTER_OPS = ["is", "not", "contains", "gte", "lte"] as const;
export type FilterOp = (typeof FILTER_OPS)[number];
export const FILTER_OP_LABEL: Record<FilterOp, string> = {
  is: "is",
  not: "is not",
  contains: "contains",
  gte: "is at least",
  lte: "is at most",
};

export const MEASURES = ["count", "sum", "avg"] as const;
export type MeasureFn = (typeof MEASURES)[number];
export const MEASURE_LABEL: Record<MeasureFn, string> = {
  count: "Count",
  sum: "Sum",
  avg: "Average",
};

export const VIEWS = ["table", "bar", "line"] as const;
export type ReportView = (typeof VIEWS)[number];

export const MAX_COLUMNS = 12;
export const MAX_FILTERS = 10;
/** Records a run reads at most; the result says when it was capped. */
export const ROW_CAP = 5000;
export const PAGE_SIZE = 50;
export const MAX_GROUPS = 50;

/** The shape of a definition; `checkDefinition` then checks it against the source's fields. */
export const definitionSchema = z.object({
  source: z.enum(REPORT_SOURCES, { message: "Pick what the report is about." }),
  columns: z
    .array(z.string().max(40))
    .max(MAX_COLUMNS, `Up to ${MAX_COLUMNS} columns.`)
    .default([]),
  filters: z
    .array(
      z.object({
        field: z.string().max(40),
        op: z.enum(FILTER_OPS),
        value: z.string().trim().max(120),
      }),
    )
    .max(MAX_FILTERS, `Up to ${MAX_FILTERS} filters.`)
    .default([]),
  groupBy: z.string().max(40).nullable().default(null),
  measure: z
    .object({ fn: z.enum(MEASURES), field: z.string().max(40).nullable().default(null) })
    .default({ fn: "count", field: null }),
  view: z.enum(VIEWS).default("table"),
  pinned: z.boolean().default(false),
});
export type ReportDefinition = z.output<typeof definitionSchema>;

export const reportSaveSchema = z.object({
  name: z.string().trim().min(1, "Name the report.").max(80, "Keep the name under 80 characters."),
  definition: definitionSchema,
});

export type ReportCell = string | number | null;
export type ReportRow = Record<string, ReportCell>;

export type ReportGroup = { key: string; label: string; value: number; count: number };

/**
 * Page review: the organisation's names for the keys a source stores, by field: a deal's stage
 * key to its stage name, an activity type to the organisation's word for it.
 */
export type ReportLabels = Readonly<Record<string, Readonly<Record<string, string>>>>;

export type ReportResult = {
  columns: ReportField[];
  /** One page of rows (table view without a group). */
  rows: ReportRow[];
  /** Groups when the report groups (any view). */
  groups: ReportGroup[] | null;
  total: number;
  page: number;
  pageCount: number;
  /** More records matched than a run reads: the figures cover the first ROW_CAP. */
  capped: boolean;
};

export type SavedReportRow = {
  id: string;
  name: string;
  shared: boolean;
  mine: boolean;
  owner: string;
  definition: ReportDefinition;
  updatedAt: Date;
};
