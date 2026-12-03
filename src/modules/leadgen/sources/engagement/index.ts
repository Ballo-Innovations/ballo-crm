// leadgen source `engagement` (E13-42, lead engine spec section 3). Not built yet: E13-42 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "engagement",
  label: "Engagement",
  channel: null,
  mode: "internal",
  ticket: "E13-42",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: 1440,
  fixtures: { items },
});
