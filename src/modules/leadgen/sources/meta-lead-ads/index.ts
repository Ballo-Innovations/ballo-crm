// leadgen source `meta-lead-ads` (E13-12, lead engine spec section 3). Not built yet: E13-12 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import { META_WEBHOOK } from "../webhook-presets";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "meta-lead-ads",
  label: "Meta lead ads",
  channel: LeadChannel.ADS,
  mode: "webhook",
  ticket: "E13-12",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  fixtures: { items },
  webhook: META_WEBHOOK.page,
});
