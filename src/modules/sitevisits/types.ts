// sitevisits module - forms and views (E17-06).

import { z } from "zod";

import { HIGH_INTENT_MAX, type Session } from "./service";

export const siteTrackingSchema = z.object({
  enabled: z.boolean({ error: "Choose on or off." }),
  consentBanner: z.boolean({ error: "Choose on or off." }),
  /** One path per entry, like /pricing. */
  highIntent: z
    .array(z.string().trim().max(200))
    .max(HIGH_INTENT_MAX, `Keep it to ${HIGH_INTENT_MAX} pages.`),
});

export type SiteTrackingView = {
  enabled: boolean;
  consentBanner: boolean;
  highIntent: string[];
  /** Null until tracking is first switched on. */
  siteKey: string | null;
  snippet: string | null;
  /** Where the script is served from: this app's own address. */
  appUrl: string;
  /** The last 30 days. Anonymous visitors are only ever shown as these counts. */
  counts: { visitors: number; anonymous: number; known: number; views: number };
};

export type PersonVisits = {
  sessions: Session[];
  /** Views in the last 30 days. */
  recentViews: number;
  lastSeenAt: Date | null;
};

export type TrackResult =
  | { ok: true; stored: boolean }
  | { ok: false; code: "INVALID" | "UNKNOWN_KEY" | "RATE_LIMITED"; retryAfterSeconds?: number };
