// integrations module - inbound email webhook (E9-03). Owner: Dev C.
// Kept in its own folder so it does not collide with the adapter registry (E9-01).

import { z } from "zod";

/**
 * The JSON body of POST /api/v1/webhooks/email/inbound. `from` may be a bare address or
 * "Name <address>". `messageId`, when sent, makes retries safe: a message is logged once.
 */
export const inboundEmailSchema = z.object({
  from: z.string().trim().min(3).max(320),
  subject: z.string().trim().max(500).optional().default(""),
  text: z.string().max(100_000).optional(),
  messageId: z.string().trim().min(1).max(500).optional(),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
});
export type InboundEmail = z.output<typeof inboundEmailSchema>;

/** IntegrationLog `status` values this webhook writes. */
export const INBOUND_STATUS = {
  processed: "PROCESSED",
  unknownSender: "UNKNOWN_SENDER",
  duplicate: "DUPLICATE",
  rejected: "REJECTED",
} as const;
export type InboundStatus = (typeof INBOUND_STATUS)[keyof typeof INBOUND_STATUS];

export type WebhookResponse = { status: number; body: unknown; headers?: Record<string, string> };
