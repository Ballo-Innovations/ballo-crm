// leadgen source `renewals` (E13-17, lead engine spec section 3). Not built yet: E13-17 replaces
// this stub with the source (keep `key`, add `load: () => import("./source")`, set `built: true`)
// and puts its sample payloads in fixtures/. Nothing outside this folder changes.

import { notBuilt } from "../define";
import items from "./fixtures/items.json";

export const source = notBuilt({
  key: "renewals",
  label: "Renewals",
  channel: null,
  mode: "internal",
  ticket: "E13-17",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: 1440,
  fixtures: { items },
});
