// leadgen source `watched-pages` (E13-38, lead engine spec section 3). Not built yet: E13-38 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "watched-pages",
  label: "Watched pages",
  channel: LeadChannel.SIGNAL,
  mode: "poll",
  ticket: "E13-38",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: 360,
  fixtures: { items },
});
