// integrations module - the ConversationAdapter (E13-05): a reply to a person on the channel
// their lead came in on. It sits beside `getAdapter` in the registry and uses it: SMS, email and
// WhatsApp go through the BalloAds adapters in live mode (the mocks otherwise); Messenger and
// Instagram go through the Meta Send API with the organisation's connected page token in live
// mode, and through mock-integrations in mock mode. Every reply is checked against the
// organisation's do-not-contact list first (E13-46), writes one IntegrationLog row and one
// outbound LeadMessage row. Everything is read and written inside one organisation (ADR-005).

import "server-only";

import type { IdentityKind, LeadChannel } from "@prisma/client";

import { getEnv } from "@/lib/env";
import { tenantDb } from "@/lib/tenant-db";
import { connectionToken, markConnectionNeedsAttention } from "@/modules/leadgen/channels/store";
import { insideReplyWindow } from "@/modules/leadgen/sources/whatsapp/window";
import { findSuppression } from "@/modules/privacy/store";

import { createFetchHttpClient } from "./http";
import { toJson } from "./log";
import { getAdapter, type RegistryDeps } from "./registry";
import { IntegrationError, toFailure } from "./service";
import type { AdapterResult, HttpClient, HttpResponse } from "./types";

/** The channels a reply can go out on. */
export const REPLY_CHANNELS = ["WHATSAPP", "FACEBOOK", "INSTAGRAM", "SMS", "EMAIL"] as const;
export type ReplyChannel = (typeof REPLY_CHANNELS)[number];

export type SendReplyInput = {
  leadId: string;
  channel: LeadChannel;
  /** The person's address on the channel: phone number, email, or Messenger/Instagram id. */
  to: string;
  body: string;
  /** Email subject, or the WhatsApp template title. */
  subject?: string | null;
  sentById?: string | null;
  /**
   * The channel's approved template (E13-47): WhatsApp lets it go outside the 24-hour window,
   * where a free-form reply is refused.
   */
  template?: boolean;
};

export type SendReplyFailure =
  | "DO_NOT_CONTACT"
  | "UNSUPPORTED_CHANNEL"
  | "NOT_FOUND"
  | "NOT_CONNECTED"
  | "FAILED"
  /** WhatsApp only (E13-10): the person last wrote more than 24 hours ago, or never. */
  | "OUTSIDE_WINDOW";

export type SendReplyResult =
  | { ok: true; messageId: string; externalId: string | null; status: string }
  | { ok: false; code: SendReplyFailure; message: string; messageId?: string };

export interface ConversationAdapter {
  sendReply(input: SendReplyInput): Promise<SendReplyResult>;
}

export type ConversationDeps = {
  /** Passed to `getAdapter` for SMS, email and WhatsApp (tests fake the HTTP client). */
  registry?: Partial<RegistryDeps>;
  /** For the Meta Send API (live) or mock-integrations (mock). */
  http?: HttpClient;
  mode?: "mock" | "live";
  integrationsUrl?: string;
  graphUrl?: string;
  /**
   * The clock for WhatsApp's 24 hour window and for the sent time of the stored message. A caller
   * answering an inbound message (the qualify bot, E13-16) passes the time it runs at, so its
   * reply sorts after the message it answers even when that carried the provider's timestamp.
   */
  now?: () => Date;
};

const DEFAULT_GRAPH_URL = "https://graph.facebook.com/v21.0";

/** The id kind the `to` address is on each channel, for the do-not-contact check. */
const TO_IDENTITY: Record<ReplyChannel, IdentityKind> = {
  WHATSAPP: "WHATSAPP",
  FACEBOOK: "MESSENGER",
  INSTAGRAM: "INSTAGRAM",
  SMS: "PHONE",
  EMAIL: "EMAIL",
};

function isReplyChannel(c: LeadChannel): c is ReplyChannel {
  return (REPLY_CHANNELS as readonly string[]).includes(c);
}

function settings(deps: ConversationDeps) {
  if (deps.mode && deps.integrationsUrl) {
    return {
      mode: deps.mode,
      integrationsUrl: deps.integrationsUrl,
      graphUrl: deps.graphUrl ?? DEFAULT_GRAPH_URL,
    };
  }
  const env = getEnv();
  return {
    mode: deps.mode ?? env.INTEGRATION_MODE,
    integrationsUrl: deps.integrationsUrl ?? env.INTEGRATIONS_URL,
    graphUrl: deps.graphUrl ?? env.META_GRAPH_URL ?? DEFAULT_GRAPH_URL,
  };
}

type Sent = { externalId: string | null; status: string };

/** The adapter for one organisation. Never throws: every failure is a typed result. */
export function getConversationAdapter(
  organisationId: string,
  deps: ConversationDeps = {},
): ConversationAdapter {
  const db = tenantDb(organisationId);
  const registry = { ...deps.registry, organisationId };

  async function viaMeta(
    channel: "FACEBOOK" | "INSTAGRAM",
    to: string,
    body: string,
  ): Promise<Sent> {
    const s = settings(deps);
    const http = deps.http ?? createFetchHttpClient();
    const adapter = channel === "FACEBOOK" ? "MESSENGER" : "INSTAGRAM";
    const log = (status: "OK" | "FAILED", payload: Record<string, unknown>) =>
      db.integrationLog
        .create({ data: { adapter, direction: "OUT", status, payload: toJson(payload) } })
        .catch(() => undefined);
    const request = { to, body };
    let connection: Awaited<ReturnType<typeof connectionToken>> = null;
    try {
      let res: HttpResponse;
      if (s.mode === "mock") {
        res = await http({
          method: "POST",
          url: `${s.integrationsUrl.replace(/\/+$/, "")}/meta/messages`,
          body: { channel, recipient: { id: to }, message: { text: body } },
        });
      } else {
        connection = await connectionToken(organisationId, channel);
        if (!connection)
          throw new IntegrationError("CONFIG", "No connected account to reply from.");
        res = await http({
          method: "POST",
          url: `${s.graphUrl.replace(/\/+$/, "")}/me/messages?access_token=${encodeURIComponent(connection.token.accessToken)}`,
          body: { recipient: { id: to }, messaging_type: "RESPONSE", message: { text: body } },
        });
      }
      const out = (res.body ?? {}) as {
        message_id?: unknown;
        error?: { message?: unknown; code?: unknown };
      };
      if (res.status < 200 || res.status >= 300) {
        const refused = res.status === 401 || res.status === 403 || out.error?.code === 190;
        if (refused && connection)
          await markConnectionNeedsAttention(organisationId, connection.id, "REFUSED");
        throw new IntegrationError(
          "HTTP",
          typeof out.error?.message === "string" ? out.error.message : `HTTP ${res.status}`,
          res.status,
        );
      }
      const id = typeof out.message_id === "string" ? out.message_id : null;
      await log("OK", {
        op: "sendReply",
        provider: s.mode === "mock" ? "mock" : "meta",
        request,
        response: { messageId: id },
      });
      return { externalId: id, status: "SENT" };
    } catch (err) {
      await log("FAILED", {
        op: "sendReply",
        provider: s.mode === "mock" ? "mock" : "meta",
        request,
        error: toFailure(err),
      });
      throw err;
    }
  }

  /** A registry call's result as a sent message, or a thrown failure. */
  function unwrap<T>(res: AdapterResult<T>, pick: (data: T) => Sent): Sent {
    if (!res.ok)
      throw new IntegrationError(res.error.code, res.error.message, res.error.httpStatus);
    const sent = pick(res.data);
    if (sent.status === "FAILED")
      throw new IntegrationError("HTTP", "The provider refused the message.");
    return sent;
  }

  async function send(channel: ReplyChannel, input: SendReplyInput): Promise<Sent> {
    switch (channel) {
      case "SMS":
        return unwrap(await getAdapter("sms", registry).send(input.to, input.body), (d) => ({
          externalId: d.id,
          status: d.status,
        }));
      case "EMAIL":
        return unwrap(
          await getAdapter("email", registry).send({
            to: input.to,
            subject: input.subject?.trim() || "Re: your enquiry",
            text: input.body,
          }),
          (d) => ({ externalId: d.messageId, status: "SENT" }),
        );
      case "WHATSAPP":
        return unwrap(
          await getAdapter("whatsapp", registry).send({
            to: input.to,
            title: input.subject?.trim() || "Reply",
            body: input.body,
          }),
          (d) => ({ externalId: d.id, status: d.status }),
        );
      case "FACEBOOK":
      case "INSTAGRAM":
        return viaMeta(channel, input.to, input.body);
    }
  }

  return {
    async sendReply(input) {
      try {
        const channel = input.channel;
        if (!isReplyChannel(channel)) {
          return {
            ok: false,
            code: "UNSUPPORTED_CHANNEL",
            message: "Replies can't be sent on this channel.",
          };
        }
        const to = input.to.trim();
        const body = input.body.trim();
        if (!to || !body)
          return { ok: false, code: "FAILED", message: "A reply needs an address and a message." };
        const lead = await db.lead.findFirst({
          where: { id: input.leadId },
          select: {
            id: true,
            email: true,
            phone: true,
            identities: { select: { kind: true, value: true } },
          },
        });
        if (!lead) return { ok: false, code: "NOT_FOUND", message: "That lead isn't available." };
        // Do-not-contact first (E13-46): the lead's own addresses and the one replied to.
        const listed = await findSuppression(db, {
          email: lead.email,
          phone: lead.phone,
          identities: [...lead.identities, { kind: TO_IDENTITY[channel], value: to }],
        });
        if (listed) {
          return {
            ok: false,
            code: "DO_NOT_CONTACT",
            message: "This person asked not to be contacted.",
          };
        }
        // WhatsApp's window (E13-10): a free-form reply only within 24 hours of their last
        // message. Outside it the refusal is logged and nothing is sent or stored. The approved
        // template (E13-47) is the one message WhatsApp allows outside it.
        if (channel === "WHATSAPP" && !input.template) {
          const last = await db.leadMessage.findFirst({
            where: { leadId: lead.id, channel: "WHATSAPP", direction: "IN" },
            orderBy: { sentAt: "desc" },
            select: { sentAt: true },
          });
          const lastInboundAt = last?.sentAt ?? null;
          if (!insideReplyWindow(lastInboundAt, (deps.now ?? (() => new Date()))())) {
            await db.integrationLog
              .create({
                data: {
                  adapter: "WHATSAPP",
                  direction: "OUT",
                  status: "REFUSED",
                  payload: toJson({
                    op: "sendReply",
                    reason: "OUTSIDE_WINDOW",
                    leadId: lead.id,
                    lastInboundAt: lastInboundAt?.toISOString() ?? null,
                  }),
                },
              })
              .catch(() => undefined);
            return {
              ok: false,
              code: "OUTSIDE_WINDOW",
              message:
                "WhatsApp allows a reply only within 24 hours of the person's last message. Send an approved template instead.",
            };
          }
        }
        const at = deps.now ? { sentAt: deps.now() } : {};
        let sent: Sent;
        try {
          sent = await send(channel, { ...input, to, body });
        } catch (err) {
          const failure = toFailure(err);
          const row = await db.leadMessage.create({
            data: {
              leadId: lead.id,
              channel,
              direction: "OUT",
              body,
              status: "FAILED",
              sentById: input.sentById ?? null,
              ...at,
            },
            select: { id: true },
          });
          const code: SendReplyFailure = failure.code === "CONFIG" ? "NOT_CONNECTED" : "FAILED";
          return { ok: false, code, message: failure.message, messageId: row.id };
        }
        const row = await db.leadMessage.create({
          data: {
            leadId: lead.id,
            channel,
            direction: "OUT",
            externalId: sent.externalId,
            body,
            status: sent.status,
            sentById: input.sentById ?? null,
            ...at,
          },
          select: { id: true },
        });
        return { ok: true, messageId: row.id, externalId: sent.externalId, status: sent.status };
      } catch (err) {
        return { ok: false, code: "FAILED", message: toFailure(err).message };
      }
    },
  };
}
