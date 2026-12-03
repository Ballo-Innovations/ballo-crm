// leadgen source `linkedin-lead-forms` (E13-14, lead engine spec section 3). Not built yet: E13-14 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "linkedin-lead-forms",
  label: "LinkedIn lead forms",
  channel: LeadChannel.LINKEDIN,
  mode: "poll",
  ticket: "E13-14",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: 15,
  fixtures: { items },
});
