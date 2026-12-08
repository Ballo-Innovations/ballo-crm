// leadgen source `x` (E13-25, lead engine spec section 3). Reads the company account's direct
// messages and mentions, and recent posts matching the keywords in its settings, through the
// official X API v2 with the connected account's token (client.ts); in mock mode it reads the
// recorded pages in fixtures/items.json. A DM is an X lead with its conversation; a mention or
// keyword post is a suggestion with the post link and text as evidence. With no X account
// connected the source is "not set up" and a run stops with that message.

import { LeadChannel } from "@prisma/client";

import { defineSource } from "../define";
import items from "./fixtures/items.json";
import { xConfigSchema, type XConfig } from "./service";

export const source = defineSource<XConfig>({
  key: "x",
  label: "X",
  channel: LeadChannel.X,
  mode: "poll",
  ticket: "E13-25",
  reviewFirst: true,
  plan: "GROWTH",
  defaultIntervalMinutes: 60,
  built: true,
  configSchema: xConfigSchema,
  defaultConfig: { keywords: [], cursor: {} },
  fixtures: { items },
  load: () => import("./source"),
});
