// leadgen module - the lead webhook receiver (E13-05): shared types and constants. Pure and
// client-safe (the Integrations tab reads the labels and the view types).

import type { ChannelProvider, ConnectionStatus } from "@prisma/client";
import { z } from "zod";

/** The receiver's address, before the source key (or `meta`, the Meta app's one callback). */
export const LEAD_WEBHOOK_PATH = "/api/v1/webhooks/leads";

/** The key the Meta app's one callback is registered under: it routes to the Meta sources. */
export const META_HUB = "meta";

/** Calls per minute per caller address and source, per process (as the email webhook). */
export const LEAD_WEBHOOK_RATE = { limit: 300, windowMs: 60_000 } as const;

/** Larger bodies are refused before they are read further (413). */
export const LEAD_WEBHOOK_MAX_BYTES = 1024 * 1024;

/** A TikTok signature older than this is refused (replay protection). */
export const TIKTOK_SIGNATURE_MAX_AGE_SECONDS = 300;

/** What a lead source secret starts with, so one found in a paste is recognisable. */
export const LEAD_SECRET_PREFIX = "lsec_";

/** The IntegrationLog adapter name of every lead webhook call. */
export const LEAD_WEBHOOK_LOG_ADAPTER = "LEAD_WEBHOOK";

/** IntegrationLog status of one delivery to one organisation. "OK" is the only success. */
export type LeadWebhookLogStatus =
  | "OK"
  /** The source is registered but its parse is not built yet: verified and dropped. */
  | "NOT_BUILT"
  /** The organisation switched the source off, or its plan does not include it. */
  | "DISABLED"
  | "NEEDS_UPGRADE"
  /** The source could not read the payload. */
  | "REJECTED";

/** The answer every call that cannot be proved genuine gets, whatever the reason. */
export const UNAUTHENTICATED_BODY = {
  error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." },
} as const;

/** The answer when the source has no secret to check against. */
export const NOT_SET_UP_BODY = {
  error: { code: "NOT_SET_UP", message: "This lead source is not set up yet." },
} as const;

export type LeadWebhookResponse = {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
  /** A plain-text body instead of JSON (the GET challenge echo). */
  text?: string;
};

/** How a webhook source shows on the Integrations tab. */
export type LeadWebhookState =
  /** Has its secret (or the platform app is configured and an account is connected). */
  | "READY"
  /** No secret yet: every call answers 503. */
  | "NOT_SET_UP"
  /** Platform app configured but no account connected: calls answer 401. */
  | "NOT_CONNECTED"
  /** The source's parse is not built yet: calls are verified, logged and dropped. */
  | "NOT_BUILT";

export type LeadWebhookView = {
  key: string;
  label: string;
  url: string;
  /** How calls are signed, in a few words. */
  signing: string;
  state: LeadWebhookState;
  /** True when the organisation makes its own secret for it; false for a platform app. */
  ownSecret: boolean;
  built: boolean;
  /** When the current own secret was made (LeadSource.updatedAt at the time); null without. */
  hasSecret: boolean;
  /** The stored secret cannot be decrypted with the server's key: make a new one. */
  unreadable: boolean;
};

/** The OAuth providers an organisation connects in Settings, Integrations. */
export const OAUTH_PROVIDERS = ["meta", "linkedin", "tiktok"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export const OAUTH_PROVIDER_LABEL: Record<OAuthProvider, string> = {
  meta: "Meta (Facebook, Instagram, WhatsApp)",
  linkedin: "LinkedIn",
  tiktok: "TikTok",
};

export type ChannelConnectionView = {
  id: string;
  provider: ChannelProvider;
  externalAccountId: string;
  label: string | null;
  status: ConnectionStatus;
  tokenExpiresAt: Date | null;
  createdAt: Date;
};

export type ChannelProviderView = {
  provider: OAuthProvider;
  label: string;
  /** False when the platform app is not configured on this server (live mode). */
  available: boolean;
  connections: ChannelConnectionView[];
};

export type LeadWebhooksTab = {
  webhooks: LeadWebhookView[];
  channels: ChannelProviderView[];
  /** False when LEADGEN_ENCRYPTION_KEY is not set: no secret can be made, no channel connected. */
  canStoreSecrets: boolean;
};

export const leadSourceKeySchema = z.object({
  key: z.string({ error: "Pick a lead source." }).trim().min(1, "Pick a lead source.").max(60),
});

export const connectionIdSchema = z.object({
  id: z.string({ error: "That connection isn't available." }).trim().min(1).max(40),
});
