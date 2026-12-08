// leadgen source `prospecting` - its key, schedule and settings (E13-33). Kept apart from the
// rules so the registry can load the definition without the rest of the module.

import { z } from "zod";

export const PROSPECTING_KEY = "prospecting";
/** What the lead's campaign says, so the queue and reports can tell where it came from. */
export const PROSPECTING_CAMPAIGN = "AI prospector";
/** Weekly: a prospect does not change by the hour, and searches cost money. */
export const PROSPECTING_INTERVAL_MINUTES = 7 * 24 * 60;

/** The organisation's settings for the source (LeadSource.config). */
export const prospectingConfigSchema = z.object({
  searchPhrases: z
    .array(z.string().trim().min(1).max(80))
    .max(20)
    .default([])
    .describe("More phrases to search for, on top of the lead profile"),
  regions: z
    .array(z.string().trim().min(1).max(60))
    .max(20)
    .default([])
    .describe("Places to search in, on top of the lead profile"),
  maxSearches: z.number().int().min(1).max(20).default(6).describe("Searches per run"),
  maxPages: z.number().int().min(1).max(30).default(10).describe("Pages read per run"),
  maxLeads: z.number().int().min(1).max(20).default(5).describe("Suggested leads per run"),
  windowDays: z.number().int().min(7).max(365).default(90).describe("How recent a page must be"),
});
export type ProspectingConfig = z.output<typeof prospectingConfigSchema>;
export const PROSPECTING_DEFAULT_CONFIG: ProspectingConfig = prospectingConfigSchema.parse({});
