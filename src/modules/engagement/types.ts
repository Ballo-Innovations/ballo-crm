// engagement module - Engagement events (DC tours, demos, events) and the unified timeline.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import { EngagementType } from "@prisma/client";
import { z } from "zod";

/** What the log form offers (E3-01); calls, emails, SMS and notes come from elsewhere. */
export const LOGGABLE_TYPES = [
  EngagementType.DC_TOUR,
  EngagementType.DEMO,
  EngagementType.EVENT,
  EngagementType.MEETING,
] as const;
export type LoggableType = (typeof LOGGABLE_TYPES)[number];

export const ENGAGEMENT_TYPES = Object.values(EngagementType);

export const ENGAGEMENT_TYPE_LABEL: Record<EngagementType, string> = {
  DC_TOUR: "Site visit",
  DEMO: "Demo",
  EVENT: "Event",
  MEETING: "Meeting",
  CALL: "Call",
  EMAIL_IN: "Email received",
  EMAIL_OUT: "Email sent",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
  NOTE: "Note",
};

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optionalId = z.preprocess(blankToNull, z.string().trim().max(64).nullable().default(null));
const TITLE_HINT = 'Say what it was, like "DRaaS demo for IT".';

/**
 * The log form. `date` is the calendar day in Lusaka (yyyy-mm-dd); the mutation turns it into
 * a UTC instant with `occurredAtFromDate`, since that needs "now".
 */
export const logEventInputSchema = z.object({
  type: z.enum(LOGGABLE_TYPES, { error: "Pick what happened from the list." }),
  accountId: z.string({ error: "Pick the account." }).trim().min(1, "Pick the account."),
  contactId: optionalId,
  opportunityId: optionalId,
  title: z
    .string({ error: TITLE_HINT })
    .trim()
    .min(1, TITLE_HINT)
    .max(120, "Keep it under 120 characters."),
  productCode: z.preprocess(
    blankToNull,
    z.string().trim().max(40, "Keep the product code short.").nullable().default(null),
  ),
  date: z
    .string({ error: "Pick the date it happened." })
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date it happened."),
  body: z.preprocess(
    blankToNull,
    z.string().max(2000, "Keep notes under 2,000 characters.").nullable().default(null),
  ),
});
export type LogEventInput = z.output<typeof logEventInputSchema>;

export const ENGAGEMENT_PAGE_SIZE = 20;

export type EngagementListParams = { q: string; types: EngagementType[]; page: number };

export type EngagementRow = {
  id: string;
  type: EngagementType;
  title: string;
  body: string | null;
  productCode: string | null;
  occurredAt: Date;
  accountId: string;
  accountName: string;
  contact: string | null;
  opportunity: string | null;
  createdBy: string | null;
  /** What this event adds to the account engagement score. */
  points: number;
};

export type EngagementListResult = {
  rows: EngagementRow[];
  /** Rows matching the filters. */
  total: number;
  /** Every event the user may see, filters ignored: zero means the empty state. */
  grandTotal: number;
  page: number;
  pageCount: number;
};

/** What the form needs to offer: visible accounts with their contacts and open deals. */
export type AccountChoice = {
  id: string;
  name: string;
  contacts: { id: string; name: string }[];
  opportunities: { id: string; name: string }[];
};

// ---------- Events per month (E3-06) ----------

/**
 * The chart's series. The design system allows four monochrome series (ink, grey, hatch, light),
 * so the nine event types are shown in four groups; the table view lists every type.
 */
export const ENGAGEMENT_CHART_GROUPS = [
  { key: "tours", label: "Tours and demos", types: [EngagementType.DC_TOUR, EngagementType.DEMO] },
  {
    key: "meetings",
    label: "Events and meetings",
    types: [EngagementType.EVENT, EngagementType.MEETING],
  },
  {
    key: "contact",
    label: "Calls and messages",
    types: [
      EngagementType.CALL,
      EngagementType.EMAIL_IN,
      EngagementType.EMAIL_OUT,
      EngagementType.SMS,
      EngagementType.WHATSAPP,
    ],
  },
  { key: "notes", label: "Notes", types: [EngagementType.NOTE] },
] as const;
export type EngagementChartGroup = (typeof ENGAGEMENT_CHART_GROUPS)[number]["key"];

/** How many months the chart covers, the current one included. */
export const ENGAGEMENT_CHART_MONTHS = 12;

/** One month of the chart: events per type and per group, and the total. */
export type EngagementMonth = {
  /** "2026-11", the month in Lusaka. */
  key: string;
  /** "Nov", or "Nov 25" when the chart spans two years and the month is in the earlier one. */
  label: string;
  total: number;
  byType: Record<EngagementType, number>;
  byGroup: Record<EngagementChartGroup, number>;
};

// ---------- Engagement and won deals (PRD "Experiential engagement analytics") ----------

/** How far before a deal's close date its account's engagement counts towards that deal. */
export const CONVERSION_LOOKBACK_DAYS = 180;
/** Closed deals from this many days back are in the analysis. */
export const CONVERSION_WINDOW_DAYS = 365;
/** Fewer closed deals than this in a group and the takeaway does not lean on it. */
export const CONVERSION_MIN_DEALS = 3;

/** Touches in the lookback window, bucketed. Every engagement type counts as a touch. */
export const TOUCH_BUCKETS = [
  { key: "none", label: "No touches", min: 0, max: 0 },
  { key: "few", label: "1 to 2", min: 1, max: 2 },
  { key: "some", label: "3 to 5", min: 3, max: 5 },
  { key: "many", label: "6 or more", min: 6, max: Number.POSITIVE_INFINITY },
] as const;
export type TouchBucket = (typeof TOUCH_BUCKETS)[number]["key"];

/** Won, lost and won share of closed deals; `rate` is null when none closed. */
export type ConversionRate = { won: number; lost: number; rate: number | null };

export type EngagementConversion = {
  /** Closed deals analysed. */
  closed: number;
  /** Win rate of closed deals whose account had that kind of experience before close. */
  byType: { type: LoggableType; rate: ConversionRate }[];
  /** Closed deals whose account had none of the experiences (tour, demo, event, meeting). */
  noExperience: ConversionRate;
  /** Win rate by the number of touches of any kind before close. */
  byTouches: { bucket: TouchBucket; label: string; rate: ConversionRate }[];
  /** The experience with the highest win rate on enough deals, and how it compares. */
  best: { type: LoggableType; rate: number; multiple: number | null } | null;
};
