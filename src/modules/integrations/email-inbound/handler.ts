// integrations module - inbound email webhook (E9-03): the database side. The route in
// src/app/api/v1/webhooks/email/inbound/route.ts adds the rate limit and the secret; this file
// takes them as arguments so it is tested against a real database.

import "server-only";

import type { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import { organisationAccessFor } from "@/lib/organisation";
import { webhookRefusal } from "@/lib/organisation-access";
import { tenantDb } from "@/lib/tenant-db";
import { creditNewLead, creditReply } from "@/modules/campaigns/attribution";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { emitWebhookEvent } from "@/modules/webhooks/deliver";

import { verifyWithAny } from "../webhook-secrets/service";
import { emailTitle, senderEmail, verifySignature } from "./service";
import {
  INBOUND_STATUS,
  inboundEmailSchema,
  type InboundEmail,
  type InboundStatus,
  type WebhookResponse,
} from "./types";

/**
 * Writes one IntegrationLog row (adapter EMAIL, direction IN). A local helper on purpose: switch
 * to the shared IntegrationLog helper from the adapter registry (E9-01) once that is merged.
 */
export async function logInboundEmail(
  organisationId: string,
  status: InboundStatus,
  payload: unknown,
): Promise<void> {
  await tenantDb(organisationId).integrationLog.create({
    data: {
      adapter: "EMAIL",
      direction: "IN",
      status,
      payload: (payload ?? {}) as Prisma.InputJsonValue,
    },
  });
}

/** The lead intake's answer for an unknown sender, in the shape logged and returned. */
async function intakeUnknownSender(
  organisationId: string,
  email: InboundEmail,
  now: Date,
): Promise<{ outcome: string; leadId?: string; error?: string }> {
  try {
    const out = await ingestLead(
      {
        channel: "EMAIL",
        channelRef: email.messageId ?? null,
        from: email.from,
        message: [email.subject, email.text].filter((s) => s?.trim()).join("\n\n"),
        raw: { from: email.from, subject: email.subject, messageId: email.messageId ?? null },
      },
      { actor: null, organisationId, now },
    );
    // The campaign that reached this address last counts the new lead, or the lead's reply.
    if (out.kind === "CREATED" && out.status !== "REJECTED")
      await creditNewLead(organisationId, { email: senderEmail(email.from) }, out.leadId, now);
    else if (out.kind === "MERGED") await creditReply(organisationId, { leadId: out.leadId }, now);
    return { outcome: out.kind, ...("leadId" in out ? { leadId: out.leadId } : {}) };
  } catch (err) {
    return { outcome: "FAILED", error: err instanceof Error ? err.message : String(err) };
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * POST /api/v1/webhooks/email/inbound (TC-74). A bad or missing signature is 401 and writes
 * nothing. A signed but malformed body is logged as REJECTED (400). A sender who matches no
 * contact is logged as UNKNOWN_SENDER and creates no event (202). A signed email for an
 * organisation that is read-only after its trial is 403 and writes nothing; for a suspended one
 * it is the same 401 as a bad signature (E12-11, E12-14). Otherwise each contact with
 * that email gets an EMAIL_IN event on its account, the account engagement score is
 * recomputed, and the call is logged as PROCESSED (201). A repeated `messageId` is DUPLICATE.
 */
export async function handleInboundEmail({
  organisationId,
  rawBody,
  signature,
  secret,
  now = new Date(),
}: {
  /** The organisation the webhook URL names; null when it names none that exists. */
  organisationId: string | null;
  rawBody: string;
  signature: string | null;
  /** The secret, or every secret accepted right now for this organisation (E12-19). */
  secret: string | readonly string[];
  now?: Date;
}): Promise<WebhookResponse> {
  // An unknown organisation gets the same answer as a bad signature: nothing to learn from it.
  const signed = verifyWithAny([secret].flat(), (s) => verifySignature(s, rawBody, signature));
  if (!organisationId || !signed) {
    return {
      status: 401,
      body: { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
    };
  }
  // Signed, but the organisation may not write (E12-11, E12-14): refused, and nothing is stored.
  const refusal = webhookRefusal(await organisationAccessFor(organisationId));
  if (refusal) return refusal;
  const db = tenantDb(organisationId);
  const logInbound = (status: InboundStatus, payload: unknown) =>
    logInboundEmail(organisationId, status, payload);

  const json = parseJson(rawBody);
  const parsed = inboundEmailSchema.safeParse(json);
  const from = parsed.success ? senderEmail(parsed.data.from) : null;
  if (!parsed.success || !from) {
    await logInbound(INBOUND_STATUS.rejected, { body: json ?? rawBody.slice(0, 2000) });
    return {
      status: 400,
      body: { error: { code: "VALIDATION", message: "Expected { from, subject, text }." } },
    };
  }
  const email = parsed.data;
  const logged = { from, subject: email.subject, messageId: email.messageId ?? null };

  const contacts = await db.contact.findMany({
    where: { email: { equals: from, mode: "insensitive" } },
    select: { id: true, accountId: true },
    orderBy: { id: "asc" },
  });
  if (contacts.length === 0) {
    // E9-09: someone who is not a contact yet is a lead. The intake dedupes by messageId and by
    // an open lead from the same address. A failed intake never fails the webhook.
    const lead = await intakeUnknownSender(organisationId, email, now);
    await logInbound(INBOUND_STATUS.unknownSender, { ...logged, ...lead });
    return {
      status: 202,
      body: { data: { status: "lead", reason: "unknown sender", ...lead } },
    };
  }

  if (email.messageId) {
    const seen = await db.engagementEvent.findFirst({
      where: { type: "EMAIL_IN", meta: { path: ["messageId"], equals: email.messageId } },
      select: { id: true },
    });
    if (seen) {
      await logInbound(INBOUND_STATUS.duplicate, logged);
      return { status: 200, body: { data: { status: "duplicate", eventIds: [seen.id] } } };
    }
  }

  const occurredAt = email.receivedAt ? new Date(email.receivedAt) : now;
  const eventIds: string[] = [];
  for (const contact of contacts) {
    const event = await withAudit(
      {
        actor: null,
        organisationId,
        entity: "EngagementEvent",
        entityId: (e: { id: string }) => e.id,
        action: "CREATE",
        after: (e: unknown) => e,
      },
      () =>
        db.$transaction(async (tx) => {
          const created = await tx.engagementEvent.create({
            data: {
              accountId: contact.accountId,
              contactId: contact.id,
              type: "EMAIL_IN",
              title: emailTitle(email.subject),
              body: email.text ? email.text.slice(0, 5000) : null,
              occurredAt,
              meta: { source: "email-webhook", from, messageId: email.messageId ?? null },
            },
          });
          await recomputeAccountEngagementScore(tx, contact.accountId, { now });
          return created;
        }),
    );
    eventIds.push(event.id);
    // A reply to a campaign email counts on that campaign.
    await creditReply(organisationId, { contactId: contact.id }, occurredAt);
    await emitWebhookEvent(organisationId, "message.received", { kind: "message", id: event.id });
  }
  await logInbound(INBOUND_STATUS.processed, { ...logged, eventIds });
  return { status: 201, body: { data: { status: "created", eventIds } } };
}
