// leadgen source `prospecting` (E13-33, lead engine spec section 3): the AI prospector. Searches
// the web with the organisation's lead profile, reads the pages with Brutus and suggests each
// named company that fits, with the page as its evidence. Always reviewed first.

import { LeadChannel } from "@prisma/client";

import { defineSource } from "../define";
import items from "./fixtures/items.json";
import {
  PROSPECTING_DEFAULT_CONFIG,
  PROSPECTING_INTERVAL_MINUTES,
  prospectingConfigSchema,
  type ProspectingConfig,
} from "./config";

export const source = defineSource<ProspectingConfig>({
  key: "prospecting",
  label: "AI prospector",
  channel: LeadChannel.WEB,
  mode: "poll",
  ticket: "E13-33",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: PROSPECTING_INTERVAL_MINUTES,
  built: true,
  configSchema: prospectingConfigSchema,
  defaultConfig: PROSPECTING_DEFAULT_CONFIG,
  fixtures: { items },
  load: () => import("./source"),
});
