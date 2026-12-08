// leadgen source `instagram-dm` (E13-11, lead engine spec section 3): Instagram messages, story
// replies and message requests become leads. Webhook source on the Meta app's one callback,
// routed by the Instagram account id. The parse and the profile lookup are in source.ts;
// recorded payloads in fixtures/ drive the tests and the mock feed (`pnpm leads:feeds`).

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import { META_WEBHOOK } from "../webhook-presets";
import echoReceipts from "./fixtures/echo-receipts.json";
import items from "./fixtures/items.json";
import message from "./fixtures/message.json";

export const source = defineSource({
  key: "instagram-dm",
  label: "Instagram messages",
  channel: LeadChannel.INSTAGRAM,
  mode: "webhook",
  ticket: "E13-11",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: { items, message, "echo-receipts": echoReceipts },
  webhook: META_WEBHOOK.instagram,
  setupSteps: [
    "Link the Instagram professional account to your Facebook Page, then in Settings, Integrations, connect Meta and grant both.",
    "In the Meta app's Instagram settings, set the callback URL to the address below and the verify token to the one your BalloCRM administrator set on the server (META_VERIFY_TOKEN), and subscribe to the messages field.",
    "Turn the source on. A first message with no email or phone waits in Suggested; later messages from the same person join that lead.",
  ],
  load: () => import("./source"),
});
