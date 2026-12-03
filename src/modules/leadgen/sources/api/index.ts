// leadgen source `api` (E9-09, lead engine spec section 3). A built E9-09 channel: its items
// already arrive through the existing intake (the public form and POST /api/v1/leads), so it has
// nothing to run or parse here and its behaviour is unchanged.

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import items from "./fixtures/items.json";

export const source = defineSource({
  key: "api",
  label: "API",
  channel: LeadChannel.API,
  mode: "webhook",
  ticket: "E9-09",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items },
});
