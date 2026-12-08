// leadgen source `telephony` (E13-23, lead engine spec section 3). Call events from the
// telephony adapter arrive at /api/v1/webhooks/leads/telephony?org=<slug>, signed with the
// organisation's own secret (the default verifier). In mock mode the mock adapter posts the
// recorded events in fixtures/items.json. An inbound or missed call from a number that is no
// contact becomes a PHONE lead; a contact's call is logged on their account; repeat calls join
// the open lead; withheld numbers make nothing (service.ts).

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import items from "./fixtures/items.json";

export const source = defineSource({
  key: "telephony",
  label: "Phone calls",
  channel: LeadChannel.PHONE,
  mode: "webhook",
  ticket: "E13-23",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items },
  load: () => import("./source"),
});
