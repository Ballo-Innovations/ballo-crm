// leadgen source `whatsapp` (E13-10, lead engine spec section 3). Not built yet: E13-10 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import { META_WEBHOOK } from "../webhook-presets";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "whatsapp",
  label: "WhatsApp",
  channel: LeadChannel.WHATSAPP,
  mode: "webhook",
  ticket: "E13-10",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  fixtures: { items },
  webhook: META_WEBHOOK.whatsapp,
});
