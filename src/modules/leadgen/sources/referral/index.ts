// leadgen source `referral` (E13-19, lead engine spec section 3). Not built yet: E13-19 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "referral",
  label: "Referrals",
  channel: LeadChannel.REFERRAL,
  mode: "webhook",
  ticket: "E13-19",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: null,
  fixtures: { items },
});
