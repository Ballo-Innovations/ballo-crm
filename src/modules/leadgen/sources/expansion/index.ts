// leadgen source `expansion` (E13-40, lead engine spec section 3). Not built yet: E13-40 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "expansion",
  label: "Expansion",
  channel: null,
  mode: "internal",
  ticket: "E13-40",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: 1440,
  fixtures: { items },
});
