// replydraft module - the draft for one thread (E16-03). Every read goes through tenantDb for
// the user's organisation (ADR-005) and the account read filter.

import "server-only";

import { TemplateChannel } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { formatterFor } from "@/lib/organisation";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { recordGap } from "@/modules/answers/mutations";
import { groundQuestion, groundedFacts } from "@/modules/answers/queries";
import { isProductQuestion, sourcesOf } from "@/modules/answers/service";
import { toThreadMessage } from "@/modules/messages/service";
import { MESSAGE_TYPES } from "@/modules/messages/types";
import { getStageConfig } from "@/modules/pipeline/queries";
import { stageName } from "@/modules/pipeline/service";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";
import { findSuppression } from "@/modules/privacy/store";
import { mergeContextFor, TEMPLATE_FIELDS } from "@/modules/templates/queries";
import { mergeTemplate } from "@/modules/templates/service";

import {
  HOLDING_REPLY,
  NOTE_HOLDING,
  NOTE_TEMPLATE,
  acceptDraft,
  bestTemplate,
  buildDraftPrompt,
  lastInbound,
  recentLines,
  type DraftChannel,
  type RecordFacts,
  type ThreadLine,
} from "./service";
import { draftRequestSchema, type ReplyDraft } from "./types";

const TEMPLATE_CHANNEL: Record<DraftChannel, TemplateChannel> = {
  sms: TemplateChannel.SMS,
  email: TemplateChannel.EMAIL,
  whatsapp: TemplateChannel.WHATSAPP,
};

/** True when nobody may be sent a draft: the person is on the do-not-contact list. */
export async function draftBlocked(
  user: SessionUser,
  contact: { email: string | null; phone: string | null },
): Promise<boolean> {
  const db = tenantDb(user.organisationId);
  return (await findSuppression(db, { email: contact.email, phone: contact.phone })) !== null;
}

/**
 * A reply drafted for the thread with this contact, for the rep to check and send. Brutus reads
 * the last messages, the deal's stage and products and the knowledge that answers the
 * customer's last message. A draft that fails the guards, or no Brutus, gives the best matching
 * template with a note. Never sends anything. Refused for someone on the do-not-contact list.
 */
export async function draftReply(
  user: SessionUser,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<ReplyDraft> {
  assertCan(user, "engagement.log");
  const input = parseInput(draftRequestSchema, raw);
  const db = tenantDb(user.organisationId);
  const contact = await db.contact.findFirst({
    where: { id: input.contactId, account: accountReadFilter(user) },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      account: {
        select: {
          name: true,
          opportunities: {
            where: { stage: OPEN_STAGE_FILTER },
            orderBy: { amount: "desc" },
            take: 1,
            select: { name: true, stage: true, amount: true, closeDate: true, productCodes: true },
          },
        },
      },
    },
  });
  if (!contact) throw new AppError("NOT_FOUND", "That conversation is not available.");
  if (await draftBlocked(user, contact)) {
    throw new AppError(
      "FORBIDDEN",
      `${contact.firstName} is on the do-not-contact list, so Brutus does not draft to them.`,
    );
  }

  const [events, fmt, stages, org] = await Promise.all([
    db.engagementEvent.findMany({
      where: { contactId: contact.id, type: { in: [...MESSAGE_TYPES] } },
      orderBy: { occurredAt: "desc" },
      take: 12,
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        occurredAt: true,
        meta: true,
        contactId: true,
      },
    }),
    formatterFor(user.organisationId),
    getStageConfig(db),
    db.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } }),
  ]);
  const thread: ThreadLine[] = events
    .flatMap((e) => toThreadMessage(e) ?? [])
    .reverse()
    .map((m) => ({ direction: m.direction, body: m.body }));
  const lines = recentLines(thread);
  const asked = lastInbound(thread);

  const deal = contact.account.opportunities[0] ?? null;
  const products = deal?.productCodes.length
    ? await db.product.findMany({
        where: { code: { in: deal.productCodes } },
        select: { name: true },
        orderBy: { name: "asc" },
      })
    : [];
  const record: RecordFacts = {
    firstName: contact.firstName,
    company: contact.account.name,
    sender: user.name,
    organisation: org?.name ?? "",
    deal: deal
      ? {
          name: deal.name,
          stage: stageName(stages, deal.stage),
          amount: fmt.money(deal.amount),
          closeDate: fmt.date(deal.closeDate, { year: true }),
          products: products.map((p) => p.name),
        }
      : null,
  };

  // The knowledge that answers what the customer last wrote, with the deal's products in view.
  const question = [asked ?? "", ...products.map((p) => p.name)].join(" ").trim();
  const ground = await groundQuestion(user.organisationId, asked ?? question);
  if (asked && ground.passages.length === 0 && isProductQuestion(ground.asked)) {
    await recordGap(
      { organisationId: user.organisationId, askedById: user.id, channel: "draft" },
      asked,
      ground.asked.products[0] ?? null,
    );
  }

  const fallback = await templateFallback(user, input.channel, contact.id, {
    stageKey: deal?.stage ?? null,
    lastInbound: asked,
  });
  const facts = groundedFacts(ground);
  const prompt = buildDraftPrompt({
    channel: input.channel,
    lines,
    record,
    passages: ground.passages,
  });
  const result = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "THREAD_DRAFT",
      refId: `${contact.id}:${input.channel}`,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback: fallback.body,
      regenerate: input.regenerate,
      accept: (reply) =>
        acceptDraft(reply, {
          channel: input.channel,
          lines,
          record,
          passages: ground.passages,
          catalogue: facts.catalogue,
          competitors: facts.competitors,
          currency: facts.currency,
        }),
    },
    deps,
  );
  if (result.template) {
    return {
      subject: fallback.subject,
      body: fallback.body,
      ai: false,
      note: fallback.note,
      sources: [],
    };
  }
  return {
    subject: input.channel === "sms" ? null : subjectFor(record, thread.length > 0),
    body: result.text,
    ai: true,
    note: null,
    sources: sourcesOf(ground.passages),
  };
}

/** A plain subject or title: the rep edits it like the rest of the draft. */
function subjectFor(record: RecordFacts, isReply: boolean): string {
  const about = record.deal?.name ?? record.company;
  return `${isReply ? "Re: " : ""}${about}`.slice(0, 60);
}

/** The best matching approved template, filled in for this contact, or the holding reply. */
async function templateFallback(
  user: SessionUser,
  channel: DraftChannel,
  contactId: string,
  want: { stageKey: string | null; lastInbound: string | null },
): Promise<{ subject: string | null; body: string; note: string }> {
  const rows = await tenantDb(user.organisationId).messageTemplate.findMany({
    where: { active: true, channel: TEMPLATE_CHANNEL[channel], approval: "APPROVED" },
    select: TEMPLATE_FIELDS,
  });
  const best = bestTemplate(rows, want);
  if (!best) {
    return {
      subject: channel === "sms" ? null : "Your message",
      body: HOLDING_REPLY,
      note: NOTE_HOLDING,
    };
  }
  const context = await mergeContextFor(user, { type: "contact", id: contactId });
  return {
    subject: best.subject ? mergeTemplate(best.subject, context).text : null,
    body: mergeTemplate(best.body, context).text,
    note: NOTE_TEMPLATE(best.name),
  };
}
