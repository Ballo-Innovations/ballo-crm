// leadgen source `intent` (E13-43, lead engine spec section 3). Not built yet: E13-43 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "intent",
  label: "Intent",
  channel: LeadChannel.SIGNAL,
  mode: "poll",
  ticket: "E13-43",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: 360,
  fixtures: { items },
});
