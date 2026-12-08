// leadgen source `renewals` (E13-17, lead engine spec section 3): an internal source. Contracts
// ending within their renewal notice period (90 days by default) become one RENEWAL lead each, on
// the account and contract, owned by the account owner. The rules are in service.ts, the reads in
// source.ts. The lead's evidence links to the contract's 90/60/30 renewal insight (E7-06), and the
// insight names the lead once it exists, so a contract never shows two separate reminders.

import { defineSource, emptyConfigSchema } from "../define";
import items from "./fixtures/items.json";

export const source = defineSource({
  key: "renewals",
  label: "Renewals",
  channel: null,
  mode: "internal",
  ticket: "E13-17",
  reviewFirst: false,
  plan: "ALL",
  defaultIntervalMinutes: 1440,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items },
  load: () => import("./source"),
});
