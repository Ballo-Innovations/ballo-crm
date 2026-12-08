// leadgen source `referral` (E13-19, lead engine spec section 3). Built: a partner's referral link
// (IntakeLink kind PARTNER, Settings > Leads > Partners) opens the public form at /link/<token>,
// which hands each referral to ingestLead itself (src/modules/leadgen/links). Like the E9-09
// channels it has nothing to run or parse here.

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import items from "./fixtures/items.json";

export const source = defineSource({
  key: "referral",
  label: "Referrals",
  channel: LeadChannel.REFERRAL,
  mode: "webhook",
  ticket: "E13-19",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: null,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items },
});
