// leadgen source `facebook-messenger` (E13-11, lead engine spec section 3): Facebook Page
// messages become leads. Webhook source on the Meta app's one callback, routed by the Page id.
// The parse and the profile lookup are in source.ts; recorded payloads in fixtures/ drive the
// tests and the mock feed (`pnpm leads:feeds`). Replies go out through the ConversationAdapter.

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import { META_WEBHOOK } from "../webhook-presets";
import contactDetails from "./fixtures/contact-details.json";
import echoReceipts from "./fixtures/echo-receipts.json";
import items from "./fixtures/items.json";
import message from "./fixtures/message.json";

export const source = defineSource({
  key: "facebook-messenger",
  label: "Facebook Messenger",
  channel: LeadChannel.FACEBOOK,
  mode: "webhook",
  ticket: "E13-11",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items, message, "contact-details": contactDetails, "echo-receipts": echoReceipts },
  webhook: META_WEBHOOK.page,
  setupSteps: [
    "In Settings, Integrations, connect Meta and grant the Facebook Page people message.",
    "In the Meta app's Messenger settings, set the callback URL to the address below and the verify token to the one your BalloCRM administrator set on the server (META_VERIFY_TOKEN), and subscribe the Page to the messages field.",
    "Turn the source on. A first message with no email or phone waits in Suggested; later messages from the same person join that lead.",
  ],
  load: () => import("./source"),
});
