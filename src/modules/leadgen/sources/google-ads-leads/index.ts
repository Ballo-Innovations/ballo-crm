// leadgen source `google-ads-leads` (E13-27, lead engine spec section 3). Not built yet: E13-27 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import { GOOGLE_ADS_WEBHOOK } from "../webhook-presets";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "google-ads-leads",
  label: "Google Ads lead forms",
  channel: LeadChannel.ADS,
  mode: "webhook",
  ticket: "E13-27",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  fixtures: { items },
  webhook: GOOGLE_ADS_WEBHOOK,
});
