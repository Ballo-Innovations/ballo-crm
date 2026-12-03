// leadgen source `mailbox` (E13-22, lead engine spec section 3). Not built yet: E13-22 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "mailbox",
  label: "Mailbox",
  channel: LeadChannel.EMAIL,
  mode: "poll",
  ticket: "E13-22",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: 30,
  fixtures: { items },
});
