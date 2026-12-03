// leadgen source `tenders` (E13-31, lead engine spec section 3). Not built yet: E13-31 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "tenders",
  label: "Tenders",
  channel: LeadChannel.TENDER,
  mode: "poll",
  ticket: "E13-31",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: 360,
  fixtures: { items },
});
