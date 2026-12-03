// leadgen source `tiktok-leads` (E13-26, lead engine spec section 3). Not built yet: E13-26 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import { TIKTOK_WEBHOOK } from "../webhook-presets";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "tiktok-leads",
  label: "TikTok lead forms",
  channel: LeadChannel.TIKTOK,
  mode: "webhook",
  ticket: "E13-26",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  fixtures: { items },
  webhook: TIKTOK_WEBHOOK,
});
