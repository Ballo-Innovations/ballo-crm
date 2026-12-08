// leadgen conversations (E13-47) - writes. A rep's reply goes out through the ConversationAdapter
// (E13-05) in the channel the person last used, which writes the outbound LeadMessage and checks
// the do-not-contact list; here the role, the lead, the reply window and the audit are checked.
// Order per AGENTS.md: role check -> zod parse -> withAudit. Tests pass `deps` to use the mocks.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertOrganisationWritable } from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import {
  getConversationAdapter,
  type ConversationDeps,
  type SendReplyResult,
} from "@/modules/integrations/conversation";

import { findVisibleLead, getLeadConversation, organisationName } from "./queries";
import { isThreadChannel, replyAddress, replyWindow } from "./service";
import { messageIdSchema, replySchema, type ReplyOutcome, type ThreadChannel } from "./types";

type Lead = NonNullable<Awaited<ReturnType<typeof findVisibleLead>>>;

/** Sends through the adapter, audited as one LeadMessage CREATE; a refusal with no row throws. */
async function sendAudited(
  user: SessionUser,
  lead: Lead,
  channel: ThreadChannel,
  body: string,
  deps: ConversationDeps,
  extra: Record<string, unknown> = {},
): Promise<ReplyOutcome> {
  const to = replyAddress(channel, lead);
  if (!to) throw new AppError("VALIDATION", "There is no address to reply to on this channel.");
  const res = await withAudit<SendReplyResult & { messageId: string }>(
    {
      actor: user,
      entity: "LeadMessage",
      entityId: (r) => r.messageId,
      action: "CREATE",
      after: (r: SendReplyResult & { messageId: string }) => ({
        leadId: lead.id,
        channel,
        direction: "OUT",
        status: r.ok ? r.status : "FAILED",
        ...extra,
      }),
    },
    async () => {
      const out = await getConversationAdapter(user.organisationId, deps).sendReply({
        leadId: lead.id,
        channel,
        to,
        body,
        sentById: user.id,
        template: extra.template === true,
      });
      if (!out.ok && !out.messageId) {
        throw new AppError(out.code === "DO_NOT_CONTACT" ? "FORBIDDEN" : "CONFLICT", out.message);
      }
      return { ...out, messageId: out.messageId } as SendReplyResult & { messageId: string };
    },
  );
  if (res.ok) await stampFirstTouch(user, lead.id);
  return {
    messageId: res.messageId,
    state: res.ok ? "sent" : "failed",
    error: res.ok ? null : res.message,
  };
}

/** The first message a person sent the lead is its first touch (time to first touch, E13-18). */
async function stampFirstTouch(user: SessionUser, leadId: string): Promise<void> {
  const db = tenantDb(user.organisationId);
  const lead = await db.lead.findFirst({
    where: { id: leadId },
    select: { firstTouchAt: true },
  });
  if (!lead || lead.firstTouchAt) return;
  const at = new Date();
  await withAudit(
    {
      actor: user,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before: { firstTouchAt: null },
      after: { firstTouchAt: at },
    },
    () =>
      db.lead.update({ where: { id: leadId }, data: { firstTouchAt: at }, select: { id: true } }),
  );
}

/**
 * A rep's reply to a lead, in the channel the person last used. Refused when the user may not
 * reply (not the owner, a manager or an admin), the person is on the do-not-contact list, or the
 * channel's reply window is closed; outside the window only the approved template may go.
 */
export async function replyToLead(
  user: SessionUser,
  raw: unknown,
  deps: ConversationDeps = {},
  now: Date = new Date(),
): Promise<ReplyOutcome> {
  assertCan(user, "records.edit");
  const input = parseInput(replySchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const view = await getLeadConversation(user, input.leadId, now);
  const lead = view && (await findVisibleLead(user, input.leadId));
  if (!view || !lead) throw new AppError("NOT_FOUND", "That lead isn't available.");
  if (view.blocked || !view.channel || !view.window) {
    throw new AppError("FORBIDDEN", view.blocked ?? "This lead can't be replied to.");
  }
  let body = input.body;
  if (input.template) {
    if (view.window.open || !view.window.template) {
      throw new AppError("CONFLICT", "There is no template to send here. Write a reply instead.");
    }
    body = view.window.template;
  } else if (!view.window.open) {
    throw new AppError("CONFLICT", view.window.reason);
  }
  return sendAudited(
    user,
    lead,
    view.channel,
    body,
    deps,
    input.template ? { template: true } : {},
  );
}

/**
 * Sends a failed outbound message again on the same channel. The new attempt is stored as the
 * message and the failed one is removed, so the thread shows one message with its latest state.
 */
export async function retryLeadMessage(
  user: SessionUser,
  raw: unknown,
  deps: ConversationDeps = {},
  now: Date = new Date(),
): Promise<ReplyOutcome> {
  assertCan(user, "records.edit");
  const { messageId } = parseInput(messageIdSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const failed = await db.leadMessage.findFirst({
    where: { id: messageId, direction: "OUT" },
    select: { id: true, leadId: true, channel: true, body: true, status: true },
  });
  const view = failed && (await getLeadConversation(user, failed.leadId, now));
  const lead = view && (await findVisibleLead(user, failed.leadId));
  if (!failed || !view || !lead) throw new AppError("NOT_FOUND", "That message isn't available.");
  if (failed.status !== "FAILED") {
    throw new AppError("CONFLICT", "Only a message that failed can be sent again.");
  }
  if (view.blocked) throw new AppError("FORBIDDEN", view.blocked);
  const channel = failed.channel;
  if (!isThreadChannel(channel)) {
    throw new AppError("CONFLICT", "Replies can't be sent on this channel.");
  }
  // The approved template may go again outside the window; a free-form reply may not.
  const window = replyWindow(channel, view.messages, now, {
    name: lead.contactName,
    organisation: await organisationName(user.organisationId),
  });
  if (!window.open && window.template !== failed.body) {
    throw new AppError("CONFLICT", window.reason);
  }
  const asTemplate = !window.open && window.template === failed.body;
  const out = await sendAudited(user, lead, channel, failed.body, deps, {
    retryOf: failed.id,
    ...(asTemplate ? { template: true } : {}),
  });
  await withAudit(
    {
      actor: user,
      entity: "LeadMessage",
      entityId: failed.id,
      action: "DELETE",
      before: { status: "FAILED", replacedBy: out.messageId },
    },
    () => db.leadMessage.delete({ where: { id: failed.id }, select: { id: true } }),
  );
  return out;
}
