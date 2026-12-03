// leadgen source `email` (E9-09, lead engine spec section 3). A built E9-09 channel: its items
// already arrive through the existing intake (its inbound webhook), so it has
// nothing to run or parse here and its behaviour is unchanged.

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import items from "./fixtures/items.json";

export const source = defineSource({
  key: "email",
  label: "Email",
  channel: LeadChannel.EMAIL,
  mode: "webhook",
  ticket: "E9-09",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: null,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items },
});
