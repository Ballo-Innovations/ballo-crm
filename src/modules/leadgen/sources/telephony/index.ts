// leadgen source `telephony` (E13-23, lead engine spec section 3). Not built yet: E13-23 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "telephony",
  label: "Phone calls",
  channel: LeadChannel.PHONE,
  mode: "webhook",
  ticket: "E13-23",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  fixtures: { items },
});
