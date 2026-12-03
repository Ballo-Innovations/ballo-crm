// leadgen source `csv-import` (E13-21, lead engine spec section 3). Not built yet: E13-21 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "csv-import",
  label: "CSV import",
  channel: LeadChannel.IMPORT,
  mode: "poll",
  ticket: "E13-21",
  reviewFirst: true,
  plan: "ALL",
  defaultIntervalMinutes: 15,
  fixtures: { items },
});
