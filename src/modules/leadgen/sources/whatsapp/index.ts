// leadgen source `whatsapp` (E13-10, lead engine spec section 3): WhatsApp Business messages
// become leads. Webhook source on the Meta app's one callback, routed by the WhatsApp Business
// account id. The parse is in source.ts; recorded Cloud API payloads in fixtures/ drive the tests
// and the mock feed (`pnpm leads:feeds`). Replies go out through the ConversationAdapter, which
// keeps to WhatsApp's 24 hour window (window.ts).

import { LeadChannel } from "@prisma/client";

import { defineSource, emptyConfigSchema } from "../define";
import { META_WEBHOOK } from "../webhook-presets";
import items from "./fixtures/items.json";
import messageMedia from "./fixtures/message-media.json";
import messageText from "./fixtures/message-text.json";
import status from "./fixtures/status.json";

export const source = defineSource({
  key: "whatsapp",
  label: "WhatsApp",
  channel: LeadChannel.WHATSAPP,
  mode: "webhook",
  ticket: "E13-10",
  reviewFirst: false,
  plan: "GROWTH",
  defaultIntervalMinutes: null,
  built: true,
  configSchema: emptyConfigSchema,
  defaultConfig: {},
  fixtures: {
    items,
    "message-text": messageText,
    "message-media": messageMedia,
    status,
  },
  webhook: META_WEBHOOK.whatsapp,
  setupSteps: [
    "In the Meta app (developers.facebook.com), add the WhatsApp product and register your business phone number on your WhatsApp Business account.",
    "In Settings, Integrations, connect Meta and grant the WhatsApp Business account that number belongs to.",
    "In the Meta app's WhatsApp configuration, set the callback URL to the address below and the verify token to the one your BalloCRM administrator set on the server (META_VERIFY_TOKEN).",
    "Subscribe the webhook to the messages field, then turn the source on. Each new number becomes a lead; a known contact's message is logged on their account.",
    "Replies are free-form only within 24 hours of the person's last message; after that WhatsApp needs an approved template.",
  ],
  load: () => import("./source"),
});
