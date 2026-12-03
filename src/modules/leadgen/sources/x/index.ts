// leadgen source `x` (E13-25, lead engine spec section 3). Not built yet: E13-25 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "x",
  label: "X",
  channel: LeadChannel.X,
  mode: "poll",
  ticket: "E13-25",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: 60,
  fixtures: { items },
});
