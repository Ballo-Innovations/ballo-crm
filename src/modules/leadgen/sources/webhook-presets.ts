// leadgen module - the webhook verifiers and tenancies sources declare (E13-05). Pure and
// client-safe. A source folder picks one in its index.ts (`webhook: META_WEBHOOK.page`); a
// webhook source that declares none gets DEFAULT_WEBHOOK.

import { ChannelProvider } from "@prisma/client";

import type { WebhookSpec } from "./types";

/** `x-signature: sha256=<hex HMAC-SHA256 of the raw body>`, the organisation's own secret. */
export const DEFAULT_WEBHOOK: WebhookSpec = {
  verifier: { kind: "hmac-sha256", header: "x-signature", prefix: "sha256=", encoding: "hex" },
  tenancy: { kind: "org-slug" },
};

/**
 * The Meta app's one callback (WhatsApp, Messenger, Instagram, comments, lead ads): signed with
 * the platform app secret, routed by the payload's account id. `provider` is the account kind
 * the source's own entries carry.
 */
export const META_WEBHOOK = {
  whatsapp: {
    verifier: { kind: "meta" },
    tenancy: { kind: "platform", app: "META", provider: ChannelProvider.WHATSAPP },
  },
  page: {
    verifier: { kind: "meta" },
    tenancy: { kind: "platform", app: "META", provider: ChannelProvider.FACEBOOK },
  },
  instagram: {
    verifier: { kind: "meta" },
    tenancy: { kind: "platform", app: "META", provider: ChannelProvider.INSTAGRAM },
  },
} as const satisfies Record<string, WebhookSpec>;

/** TikTok lead forms: the TikTok app's signature, routed by `advertiser_id`. */
export const TIKTOK_WEBHOOK: WebhookSpec = {
  verifier: { kind: "tiktok", header: "tiktok-signature" },
  tenancy: { kind: "platform", app: "TIKTOK", provider: ChannelProvider.TIKTOK },
};

/** Google Ads lead form extensions: the key set on the form, sent as `google_key` in the body. */
export const GOOGLE_ADS_WEBHOOK: WebhookSpec = {
  verifier: { kind: "body-key", field: "google_key" },
  tenancy: { kind: "org-slug" },
};
