// leadgen source `chat-widget` (E13-24, lead engine spec section 3). Not built yet: E13-24 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { LeadChannel } from "@prisma/client";

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "chat-widget",
  label: "Website chat",
  channel: LeadChannel.CHAT,
  mode: "webhook",
  ticket: "E13-24",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: null,
  fixtures: { items },
});
