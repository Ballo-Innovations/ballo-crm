// messages module - writes (E9-10). Each takes the signed-in user explicitly so it can be tested
// against a real database; actions.ts wraps them as server actions. Order per AGENTS.md: role
// check -> zod parse -> withAudit. Sends go through `getAdapter`, which logs every call to
// IntegrationLog and never throws; tests inject `deps` to fake the HTTP side.

import "server-only";

import { LeadChannel, LeadStatus, MessageDirection, Stance, type Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertOrganisationWritable } from "@/lib/organisation";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { afterReply } from "@/modules/inbox/mutations";
import { createContact } from "@/modules/accounts/mutations";
import { leadReadFilter, REVIEWED_ONLY } from "@/modules/pipeline/queries";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { getAdapter, type RegistryDeps } from "@/modules/integrations/registry";
import type { AdapterResult } from "@/modules/integrations/types";
import { sendUserEmail, type SendDeps } from "@/modules/mailsync/send";
import { findSuppression } from "@/modules/privacy/store";

import { channelsFor, markedRead, outboundTitle, resendContent, withDelivery } from "./service";
import {
  addMessageContactSchema,
  bulkSendSchema,
  type BulkOutcome,
  type BulkResult,
  CHANNEL_LABEL,
  MESSAGE_TYPES,
  OUTBOUND_TYPE,
  contactIdSchema,
  messageIdSchema,
  sendMessageSchema,
  type MessageChannel,
  type MessageStatus,
  type SendOutcome,
} from "./types";

export type MessageDeps = SendDeps;

type Recipient = { name: string; phone: string | null; email: string | null };

/**
 * E13-46: nobody on the organisation's do-not-contact list is messaged from the CRM, by a rep or
 * the bot. Checked against the address the channel would use.
 */
async function assertMayContact(
  db: ReturnType<typeof tenantDb>,
  channel: MessageChannel,
  to: { name: string; email: string | null; phone: string | null },
): Promise<void> {
  const listed = await findSuppression(
    db,
    channel === "email" ? { email: to.email } : { phone: to.phone },
  );
  if (listed) {
    throw new AppError(
      "FORBIDDEN",
      `${to.name || "This person"} is on the do-not-contact list, so ${CHANNEL_LABEL[channel]} to them is off.`,
    );
  }
}

type Delivery = { status: MessageStatus; messageId: string | null; error: string | null };

/** Sends through the channel's adapter and turns the result into a delivery outcome. */
async function deliver(
  user: SessionUser,
  channel: MessageChannel,
  to: Recipient,
  content: { subject: string | null; body: string },
  deps: MessageDeps,
): Promise<Delivery & { logId: string | null }> {
  const opts: Partial<RegistryDeps> & { organisationId: string } = {
    config: deps.config,
    http: deps.http,
    log: deps.log,
    now: deps.now,
    organisationId: user.organisationId,
  };
  const fromResult = (
    res: AdapterResult<{ id?: string; messageId?: string; status?: MessageStatus }>,
    // Email answers with an id only: the send was accepted (a refusal throws), so it is Sent.
    fallback: MessageStatus = "QUEUED",
  ): Delivery & { logId: string | null } => {
    if (!res.ok) {
      return {
        status: "FAILED",
        messageId: null,
        error: res.error.message || "The service did not answer.",
        logId: res.logId,
      };
    }
    const status = res.data.status ?? fallback;
    return {
      status,
      messageId: res.data.messageId ?? res.data.id ?? null,
      error: status === "FAILED" ? "The provider refused the message." : null,
      logId: res.logId,
    };
  };

  switch (channel) {
    case "sms":
      return fromResult(await getAdapter("sms", opts).send(to.phone ?? "", content.body));
    case "whatsapp":
      return fromResult(
        await getAdapter("whatsapp", opts).send({
          to: to.phone ?? "",
          title: content.subject ?? "",
          body: content.body,
        }),
      );
    case "email":
      return fromResult(
        // E14-10: as the user, from their own mailbox, when they connected one for sending.
        await sendUserEmail(
          user.organisationId,
          user.id,
          { to: to.email ?? "", subject: content.subject ?? "", text: content.body },
          deps,
        ),
        "SENT",
      );
  }
}

/**
 * Sends one message to a contact by SMS, email or WhatsApp and stores it as an engagement event
 * on the contact's account, so it is on the timeline and in the thread. A send the provider
 * refused, or that timed out, is stored too, as FAILED with the reason, so the rep can retry it.
 */
export async function sendMessage(
  user: SessionUser,
  raw: unknown,
  deps: MessageDeps = {},
): Promise<SendOutcome> {
  assertCan(user, "engagement.log");
  const input = parseInput(sendMessageSchema, raw);
  // Before the send, not only in withAudit: a read-only organisation must not message anyone.
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const contact = await db.contact.findFirst({
    where: { id: input.contactId, account: accountReadFilter(user) },
    select: {
      id: true,
      accountId: true,
      firstName: true,
      lastName: true,
      phone: true,
      email: true,
    },
  });
  if (!contact) throw new AppError("NOT_FOUND", "That contact is not available.");
  const name = `${contact.firstName} ${contact.lastName}`.trim();
  if (!channelsFor(contact)[input.channel]) {
    const missing = input.channel === "email" ? "an email address" : "a phone number";
    throw new AppError(
      "VALIDATION",
      `${name} has no ${missing}, so ${CHANNEL_LABEL[input.channel]} is off.`,
    );
  }

  await assertMayContact(db, input.channel, { name, ...contact });

  const subject =
    input.channel === "email" ? input.subject : input.channel === "whatsapp" ? input.title : null;
  const sent = await deliver(
    user,
    input.channel,
    { name, ...contact },
    { subject, body: input.body },
    deps,
  );

  const meta: Prisma.InputJsonObject = {
    direction: "OUT",
    channel: input.channel,
    to: input.channel === "email" ? (contact.email ?? "") : (contact.phone ?? ""),
    ...(input.channel === "email" ? { subject: input.subject } : {}),
    ...(input.channel === "whatsapp" ? { title: input.title } : {}),
    ...withDelivery(null, sent),
    integrationLogId: sent.logId,
    // E16-03: the rep checked and sent a text Brutus drafted; the sources stay with it.
    ...(input.brutusDraft ? { brutusDraft: true, sources: input.sources } : {}),
  };

  const now = new Date();
  const event = await withAudit(
    {
      actor: user,
      entity: "EngagementEvent",
      entityId: (e: { id: string }) => e.id,
      action: "CREATE",
      after: (e: Record<string, unknown>) => e,
    },
    () =>
      db.$transaction(async (tx) => {
        const created = await tx.engagementEvent.create({
          data: {
            accountId: contact.accountId,
            contactId: contact.id,
            type: OUTBOUND_TYPE[input.channel],
            title: outboundTitle(input.channel, name, subject),
            body: input.body,
            occurredAt: now,
            createdById: user.id,
            meta,
          },
        });
        await recomputeAccountEngagementScore(tx, contact.accountId, { now });
        return created;
      }),
  );
  // E14-09: a conversation nobody had becomes the sender's. Never blocks the reply.
  await afterReply(user.organisationId, user.id, contact.id, now);
  return { eventId: event.id, status: sent.status, error: sent.error, messageId: sent.messageId };
}

/** Sends a FAILED outbound message again and records the new outcome on the same message. */
export async function retryMessage(
  user: SessionUser,
  raw: unknown,
  deps: MessageDeps = {},
): Promise<SendOutcome> {
  assertCan(user, "engagement.log");
  const { eventId } = parseInput(messageIdSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const event = await db.engagementEvent.findFirst({
    where: { id: eventId, type: { in: [...MESSAGE_TYPES] }, account: accountReadFilter(user) },
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      occurredAt: true,
      meta: true,
      contactId: true,
      contact: { select: { firstName: true, lastName: true, phone: true, email: true } },
    },
  });
  if (!event || !event.contact) throw new AppError("NOT_FOUND", "That message is not available.");
  const content = resendContent(event);
  const status = (event.meta as { status?: unknown } | null)?.status;
  if (!content || status !== "FAILED") {
    throw new AppError("CONFLICT", "Only a message that failed can be sent again.");
  }
  const contact = event.contact;
  const name = `${contact.firstName} ${contact.lastName}`.trim();
  if (!channelsFor(contact)[content.channel]) {
    throw new AppError(
      "VALIDATION",
      `${name} can no longer receive ${CHANNEL_LABEL[content.channel]}.`,
    );
  }
  await assertMayContact(db, content.channel, { name, ...contact });
  const sent = await deliver(user, content.channel, { name, ...contact }, content, deps);
  const before = event.meta;
  const after = {
    ...withDelivery(event.meta, sent),
    integrationLogId: sent.logId,
    retriedAt: new Date().toISOString(),
  };
  await withAudit(
    {
      actor: user,
      entity: "EngagementEvent",
      entityId: event.id,
      action: "UPDATE",
      before: { meta: before },
      after: { meta: after },
    },
    () =>
      db.engagementEvent.update({
        where: { id: event.id },
        data: { meta: after },
        select: { id: true },
      }),
  );
  return { eventId: event.id, status: sent.status, error: sent.error };
}

/**
 * Marks a conversation's replies as read when someone opens it. Read state is shared by the
 * team (it lives on the message). Audited only when something changed. Returns how many messages
 * it marked.
 */
export async function markConversationRead(user: SessionUser, raw: unknown): Promise<number> {
  assertCan(user, "records.view");
  const { contactId } = parseInput(contactIdSchema, raw);
  const db = tenantDb(user.organisationId);
  const unread = await db.engagementEvent.findMany({
    where: {
      contactId,
      type: { in: [...MESSAGE_TYPES] },
      account: accountReadFilter(user),
      meta: { path: ["unread"], equals: true },
    },
    select: { id: true, meta: true },
  });
  if (unread.length === 0) return 0;
  await withAudit(
    {
      actor: user,
      entity: "Contact",
      entityId: contactId,
      action: "UPDATE",
      before: { unreadMessages: unread.length },
      after: { unreadMessages: 0 },
    },
    () =>
      db.$transaction(
        unread.map((e) =>
          db.engagementEvent.update({ where: { id: e.id }, data: { meta: markedRead(e.meta) } }),
        ),
      ),
  );
  return unread.length;
}

/**
 * Adds a contact from the New message picker, so a rep can message someone who is not on file yet
 * without leaving the page. Goes through the accounts module's audited createContact (records.edit
 * on the account, phone to E.164, email checked); influence and stance start neutral and can be
 * set on the account later. Returns the new contact's id.
 */
export async function addMessageContact(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  assertCan(user, "engagement.log");
  const input = parseInput(addMessageContactSchema, raw);
  const contact = await createContact(user, input.accountId, {
    firstName: input.firstName,
    lastName: input.lastName,
    phone: input.phone,
    email: input.email,
    title: null,
    influence: 3,
    stance: Stance.NEUTRAL,
  });
  return { id: contact.id };
}

const LEAD_CHANNEL: Record<MessageChannel, LeadChannel> = {
  sms: LeadChannel.SMS,
  email: LeadChannel.EMAIL,
  whatsapp: LeadChannel.WHATSAPP,
};

/**
 * Sends one message to a lead and stores it on the lead's conversation (LeadMessage), audited.
 * Same rules as a contact: the channel's address must be on file and not on the do-not-contact list.
 */
export async function sendToLead(
  user: SessionUser,
  leadId: string,
  channel: MessageChannel,
  content: { subject: string | null; body: string },
  deps: MessageDeps = {},
): Promise<BulkResult & { messageId?: string | null }> {
  const db = tenantDb(user.organisationId);
  const lead = await db.lead.findFirst({
    where: { AND: [{ id: leadId }, await leadReadFilter(user), REVIEWED_ONLY] },
    select: {
      id: true,
      contactName: true,
      phone: true,
      email: true,
      status: true,
      firstTouchAt: true,
    },
  });
  if (!lead)
    return { id: leadId, name: "", status: "SKIPPED", error: "That lead is not available." };
  const to = { name: lead.contactName, phone: lead.phone, email: lead.email };
  if (!channelsFor(to)[channel]) {
    const missing = channel === "email" ? "no email address" : "no phone number";
    return { id: lead.id, name: to.name, status: "SKIPPED", error: `Has ${missing}.` };
  }
  try {
    await assertMayContact(db, channel, to);
  } catch (err) {
    return { id: lead.id, name: to.name, status: "SKIPPED", error: (err as Error).message };
  }
  const sent = await deliver(user, channel, to, content, deps);
  const body =
    content.subject && channel !== "sms" ? `${content.subject}\n\n${content.body}` : content.body;
  await withAudit(
    {
      actor: user,
      entity: "LeadMessage",
      entityId: (m: { id: string }) => m.id,
      action: "CREATE",
      after: (m: Record<string, unknown>) => m,
    },
    () =>
      db.leadMessage.create({
        data: {
          leadId: lead.id,
          channel: LEAD_CHANNEL[channel],
          direction: MessageDirection.OUT,
          externalId: sent.messageId,
          body,
          status: sent.status,
          sentById: user.id,
        },
      }),
  );
  if (sent.status !== "FAILED") await markLeadContacted(user, lead);
  return {
    id: lead.id,
    name: to.name,
    status: sent.status,
    error: sent.error,
    messageId: sent.messageId,
  };
}

/**
 * A new lead that has been messaged is contacted: it moves from New to Contacted and its first
 * touch is stamped, so the funnel's time-to-first-touch counts it. Audited; a lead past New keeps
 * its status.
 */
async function markLeadContacted(
  user: SessionUser,
  lead: { id: string; status: LeadStatus; firstTouchAt: Date | null },
): Promise<void> {
  const toContacted = lead.status === LeadStatus.NEW;
  if (!toContacted && lead.firstTouchAt) return;
  const now = new Date();
  const data = {
    ...(toContacted ? { status: LeadStatus.CONTACTED } : {}),
    ...(lead.firstTouchAt ? {} : { firstTouchAt: now }),
  };
  await withAudit(
    {
      actor: user,
      entity: "Lead",
      entityId: lead.id,
      action: "UPDATE",
      before: { status: lead.status, firstTouchAt: lead.firstTouchAt },
      after: data,
    },
    () =>
      tenantDb(user.organisationId).lead.update({
        where: { id: lead.id },
        data,
        select: { id: true },
      }),
  );
}

/**
 * Compose once, send to many: the message goes to each picked contact or lead, one at a time, and
 * is stored like a single send (contacts on the account timeline and in /messages, leads on the
 * lead's conversation). Someone who cannot get it (no address, do-not-contact, gone) is skipped,
 * not a failure of the whole send.
 */
export async function sendBulkMessage(
  user: SessionUser,
  raw: unknown,
  deps: MessageDeps = {},
): Promise<BulkOutcome> {
  assertCan(user, "engagement.log");
  const input = parseInput(bulkSendSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const subject =
    input.channel === "email" ? input.subject : input.channel === "whatsapp" ? input.title : null;
  const results: BulkResult[] = [];
  for (const id of [...new Set(input.ids)]) {
    if (input.audience === "leads") {
      results.push(await sendToLead(user, id, input.channel, { subject, body: input.body }, deps));
      continue;
    }
    const single =
      input.channel === "email"
        ? { channel: "email", contactId: id, subject: input.subject, body: input.body }
        : input.channel === "whatsapp"
          ? { channel: "whatsapp", contactId: id, title: input.title, body: input.body }
          : { channel: "sms", contactId: id, body: input.body };
    try {
      const out = await sendMessage(user, single, deps);
      results.push({ id, name: "", status: out.status, error: out.error });
    } catch (err) {
      results.push({ id, name: "", status: "SKIPPED", error: (err as Error).message });
    }
  }
  return {
    sent: results.filter((r) => r.status !== "FAILED" && r.status !== "SKIPPED").length,
    failed: results.filter((r) => r.status === "FAILED").length,
    skipped: results.filter((r) => r.status === "SKIPPED").length,
    results,
  };
}
