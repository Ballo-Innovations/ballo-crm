import { z } from "zod";

// connectors module (E18-06) - team chat alerts and the accounting connector.

export const CONNECTOR_KINDS = ["CHAT", "ACCOUNTING"] as const;
export type ConnectorKind = (typeof CONNECTOR_KINDS)[number];

/** The events an organisation can post to its chat channel. */
export const CHAT_EVENTS = [
  { key: "deal.won", label: "Deal won" },
  { key: "lead.gold", label: "Gold lead arrived" },
  { key: "approval.requested", label: "Approval requested" },
  { key: "renewal.due", label: "Renewal within 30 days" },
] as const;

export type ChatEventKey = (typeof CHAT_EVENTS)[number]["key"];
export const CHAT_EVENT_KEYS = CHAT_EVENTS.map((e) => e.key) as [ChatEventKey, ...ChatEventKey[]];

/** One thing that happened, with what the message needs. Money arrives already formatted. */
export type ChatEvent =
  | {
      type: "deal.won";
      dealId: string;
      dealName: string;
      accountName: string;
      amountText: string;
      ownerName: string | null;
    }
  | {
      type: "lead.gold";
      leadId: string;
      company: string;
      contactName: string | null;
      source: string | null;
    }
  | {
      type: "approval.requested";
      dealId: string;
      quoteLabel: string;
      accountName: string;
      discountText: string;
      requesterName: string | null;
      reason: string;
    }
  | {
      type: "renewal.due";
      contractId: string;
      title: string;
      accountName: string;
      daysLeft: number;
      endsOn: string;
    };

export const CHANNEL_MAX = 80;

export const chatConnectorSchema = z.object({
  channel: z
    .string({ message: "Name the channel the alerts go to." })
    .trim()
    .min(1, "Name the channel the alerts go to.")
    .max(CHANNEL_MAX, `Keep the channel name under ${CHANNEL_MAX} characters.`),
  /** Blank keeps the address already saved. */
  webhookUrl: z.string().trim().max(500, "Keep the address under 500 characters.").optional(),
  events: z
    .array(z.enum(CHAT_EVENT_KEYS, { message: "Pick events from the list." }))
    .min(1, "Pick at least one event to post."),
  active: z.boolean(),
});
export type ChatConnectorInput = z.infer<typeof chatConnectorSchema>;

export const accountingConnectorSchema = z.object({
  /** Blank keeps the key already saved. */
  apiKey: z.string().trim().max(500, "Keep the key under 500 characters.").optional(),
  active: z.boolean(),
});
export type AccountingConnectorInput = z.infer<typeof accountingConnectorSchema>;

export const connectorKindSchema = z.object({
  kind: z.enum(CONNECTOR_KINDS, { message: "Pick a connector." }),
});

export type ConnectorRow = {
  active: boolean;
  channel: string | null;
  events: string[];
  /** The last four characters of the saved address or key; never more. */
  secretLast4: string | null;
  lastTestedAt: Date | null;
  lastError: string | null;
};

export type ConnectorsView =
  | { allowed: false }
  | {
      allowed: true;
      /** False on a server in test mode: messages go to the test service, not a real channel. */
      chatLive: boolean;
      chat: ConnectorRow | null;
      accounting: ConnectorRow | null;
      /** How many records carry an accounting reference. */
      accountingPushed: number;
    };

export type ConnectorTestResult =
  { ok: true; logId: string | null } | { ok: false; logId: string | null; error: string };

export type AccountingPushOutcome =
  | { pushed: true; invoiceRef: string; customerRef: string }
  | {
      pushed: false;
      reason: "OFF" | "ALREADY_PUSHED" | "NOT_READY" | "SAME_DEAL" | "FAILED";
      invoiceRef?: string;
    };

export type ChatPostOutcome =
  | { posted: true; logId: string | null }
  | { posted: false; reason: "OFF" | "NOT_CHOSEN" | "FAILED" };
