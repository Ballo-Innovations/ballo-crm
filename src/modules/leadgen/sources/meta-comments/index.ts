// leadgen source `meta-comments` (E13-13, lead engine spec section 3). Not built yet: E13-13 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import { META_WEBHOOK } from "../webhook-presets";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "meta-comments",
  label: "Meta comments",
  channel: LeadChannel.FACEBOOK,
  mode: "webhook",
  ticket: "E13-13",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  fixtures: { items },
  webhook: META_WEBHOOK.page,
});
