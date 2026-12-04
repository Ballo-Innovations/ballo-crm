import { z } from "zod";

// webhooks module (E18-05) - the record events an organisation can send to its own systems.

/** Every event an endpoint can subscribe to. The key is the `type` in the payload. */
export const WEBHOOK_EVENTS = [
  { key: "lead.created", label: "Lead created" },
  { key: "lead.converted", label: "Lead converted" },
  { key: "deal.created", label: "Deal created" },
  { key: "deal.stage_changed", label: "Deal stage changed" },
  { key: "deal.won", label: "Deal won" },
  { key: "deal.lost", label: "Deal lost" },
  { key: "quote.accepted", label: "Quote accepted" },
  { key: "contract.signed", label: "Contract signed" },
  { key: "message.received", label: "Message received" },
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]["key"];
export const WEBHOOK_EVENT_KEYS = WEBHOOK_EVENTS.map((e) => e.key) as [
  WebhookEvent,
  ...WebhookEvent[],
];
/** Sent by Send test event; every endpoint gets it, whatever it subscribes to. */
export const TEST_EVENT = "webhook.test";

export const EVENT_LABEL: Record<string, string> = {
  ...Object.fromEntries(WEBHOOK_EVENTS.map((e) => [e.key, e.label])),
  [TEST_EVENT]: "Test event",
};

/** The record an event is about: the payload carries it as the API would describe it. */
export type RecordRef =
  | { kind: "lead"; id: string }
  | { kind: "deal"; id: string }
  | { kind: "quote"; id: string }
  | { kind: "contract"; id: string }
  | { kind: "message"; id: string };

/** What a receiver gets, as JSON. Signed with HMAC-SHA256 in `X-BalloCRM-Signature`. */
export type WebhookPayload = {
  id: string;
  type: string;
  time: string;
  data: Record<string, unknown>;
};

export const endpointInputSchema = z.object({
  url: z
    .string({ message: "Enter the address to send events to." })
    .trim()
    .min(1, "Enter the address to send events to.")
    .max(500, "Keep the address under 500 characters."),
  events: z
    .array(z.enum(WEBHOOK_EVENT_KEYS, { message: "Pick events from the list." }))
    .min(1, "Pick at least one event."),
});
export type EndpointInput = z.infer<typeof endpointInputSchema>;

export const endpointChangeSchema = z.object({
  active: z.boolean().optional(),
  events: endpointInputSchema.shape.events.optional(),
});

export type DeliveryRow = {
  id: string;
  event: string;
  eventId: string;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  attempts: number;
  responseCode: number | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
  nextAttemptAt: Date | null;
};

export type EndpointRow = {
  id: string;
  url: string;
  secretLast4: string;
  events: string[];
  active: boolean;
  failingSince: Date | null;
  createdAt: Date;
  deliveries: DeliveryRow[];
};

export type WebhooksView = { allowed: false } | { allowed: true; endpoints: EndpointRow[] };
