// leadgen source `directories` (E13-37, lead engine spec section 3). Not built yet: E13-37 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "directories",
  label: "Directories",
  channel: LeadChannel.WEB,
  mode: "poll",
  ticket: "E13-37",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: 360,
  fixtures: { items },
});
