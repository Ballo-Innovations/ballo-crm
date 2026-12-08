// leadgen source `meta-lead-ads` (E13-12, lead engine spec section 3): Facebook and Instagram
// instant forms. The Meta app's callback names each submitted form by its leadgen id; the source
// fetches it through the Graph API (META_LEAD_ADS_TOKEN; the fixture mock in mock mode) and
// makes an ADS lead. Ids it could not fetch are retried every `followUpMinutes`.
//
// Setup: in the Meta app, subscribe the Page to the `leadgen` webhook field (the callback URL is
// /api/v1/webhooks/leads/meta), connect the Page in Settings, Integrations, and set
// META_LEAD_ADS_TOKEN to a token that may read the Page's leads (leads_retrieval).

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import { META_WEBHOOK } from "../webhook-presets";
import items from "./fixtures/items.json";
import leads from "./fixtures/leads.json";
import webhook from "./fixtures/webhook.json";

export const source = defineSource({
  key: "meta-lead-ads",
  label: "Meta lead ads",
  channel: LeadChannel.ADS,
  mode: "webhook",
  ticket: "E13-12",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  followUpMinutes: 15,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items, leads, webhook },
  webhook: META_WEBHOOK.page,
  load: () => import("./source"),
});
