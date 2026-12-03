// integrations module - per-organisation webhook secrets (E12-19): shared types and constants.

import { WebhookKind } from "@prisma/client";
import { z } from "zod";

export { WebhookKind };

/** The webhooks an organisation can have its own secret for, in the order Settings shows them. */
export const WEBHOOK_KINDS = [WebhookKind.EMAIL_INBOUND, WebhookKind.BALLOADS] as const;

/** Short names, also used in sentences ("Rotate the BalloAds secret?"). */
export const WEBHOOK_LABEL: Record<WebhookKind, string> = {
  EMAIL_INBOUND: "Inbound email",
  BALLOADS: "BalloAds",
};

/** One line on what each webhook receives, under its name in Settings. */
export const WEBHOOK_HINT: Record<WebhookKind, string> = {
  EMAIL_INBOUND: "Emails forwarded to BalloCRM",
  BALLOADS: "SMS and email delivery receipts and replies",
};

/** The route each secret signs, before `?org=<slug>`. */
export const WEBHOOK_PATH: Record<WebhookKind, string> = {
  EMAIL_INBOUND: "/api/v1/webhooks/email/inbound",
  BALLOADS: "/api/v1/webhooks/balloads",
};

/** The header the sender puts the signature in (`sha256=<hex HMAC-SHA256 of the raw body>`). */
export const WEBHOOK_SIGNATURE_HEADER: Record<WebhookKind, string> = {
  EMAIL_INBOUND: "x-signature",
  BALLOADS: "x-balloads-signature",
};

/**
 * After a rotation the previous secret keeps verifying for this long, so the sender can be
 * switched to the new one without dropping calls. An admin rotating because a secret leaked
 * can end it at once instead.
 */
export const ROTATION_OVERLAP_HOURS = 24;

/** What a new secret starts with, so one found in a log or a paste is recognisable. */
export const SECRET_PREFIX = "whsec_";

/** Where an organisation's calls for one webhook are verified from. */
export type WebhookSecretSource =
  /** Its own secret, made in Settings. */
  | "own"
  /** No secret of its own yet: the environment-wide one still verifies its calls. */
  | "environment"
  /** Neither: every call is refused until a secret is made. */
  | "none";

/** One webhook as Settings shows it. Never carries a secret. */
export type WebhookSecretView = {
  kind: WebhookKind;
  label: string;
  /** Full address to give the sender, with `?org=<slug>`. */
  url: string;
  header: string;
  source: WebhookSecretSource;
  /** When the current own secret was made; null without one. */
  rotatedAt: Date | null;
  /** Until when the replaced secret is still accepted; null when there is none. */
  previousValidUntil: Date | null;
  /** False when the stored secret cannot be decrypted (the key changed): make a new one. */
  readable: boolean;
};

export type WebhookSecretsTab = {
  webhooks: WebhookSecretView[];
  /** False when WEBHOOK_ENCRYPTION_KEY is not set: no organisation can make its own secret. */
  canGenerate: boolean;
};

export const generateWebhookSecretSchema = z.object({
  kind: z.enum(WebhookKind, { error: "Pick a webhook." }),
  /** On a rotation: keep the replaced secret working for ROTATION_OVERLAP_HOURS. */
  keepPrevious: z.boolean().default(true),
});

export type GenerateWebhookSecretInput = z.input<typeof generateWebhookSecretSchema>;

/** A secret as it is stored: encrypted current and previous values. */
export type StoredWebhookSecret = {
  secret: string;
  previousSecret: string | null;
  previousValidUntil: Date | null;
  rotatedAt: Date;
};
