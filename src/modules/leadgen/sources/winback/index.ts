// leadgen source `winback` (E13-41, lead engine spec section 3). Not built yet: E13-41 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "winback",
  label: "Win-back",
  channel: null,
  mode: "internal",
  ticket: "E13-41",
  reviewFirst: true,
  plan: "ALL",
  defaultIntervalMinutes: 1440,
  fixtures: { items },
});
