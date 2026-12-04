// campaigns module - help with replies. Brutus sorts a customer's reply (interested, not now,
// wrong person, unsubscribe, question), the rules turn the label into next steps, and Brutus
// drafts an answer from the reply and the record. Keyword rules stand in when Brutus is off; the
// draft is checked like every narrative (no number or product the facts do not have).

import "server-only";

import { TaskKind } from "@prisma/client";
import { z } from "zod";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { classifyText, generateNarrativeResult } from "@/lib/llm";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { checkFacts } from "@/modules/intelligence/narrative/service";
import { MESSAGE_TYPES } from "@/modules/messages/types";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";
import { createTask } from "@/modules/tasks/mutations";

export const REPLY_LABELS = [
  "INTERESTED",
  "NOT_NOW",
  "WRONG_PERSON",
  "UNSUBSCRIBE",
  "QUESTION",
  "OTHER",
] as const;
export type ReplyLabel = (typeof REPLY_LABELS)[number];

export const REPLY_LABEL_TEXT: Record<ReplyLabel, string> = {
  INTERESTED: "Interested",
  NOT_NOW: "Not now",
  WRONG_PERSON: "Wrong person",
  UNSUBSCRIBE: "Wants no more messages",
  QUESTION: "Has a question",
  OTHER: "Reply",
};

export type NextStep = {
  key: "meeting" | "follow_up" | "find_contact" | "answer" | "call";
  label: string;
  /** A task this step creates in one click, due in `inDays`. */
  task?: { kind: TaskKind; title: string; inDays: number };
};

/** What to do next for each kind of reply. A table, not scattered ifs. */
export const NEXT_STEPS: Record<ReplyLabel, NextStep[]> = {
  INTERESTED: [
    {
      key: "meeting",
      label: "Book a meeting",
      task: { kind: TaskKind.MEETING, title: "Book a meeting", inDays: 1 },
    },
    { key: "answer", label: "Reply now" },
  ],
  NOT_NOW: [
    {
      key: "follow_up",
      label: "Follow up in 30 days",
      task: { kind: TaskKind.CALL, title: "Follow up (asked to wait)", inDays: 30 },
    },
  ],
  WRONG_PERSON: [
    { key: "answer", label: "Ask who to talk to" },
    {
      key: "find_contact",
      label: "Find the right contact",
      task: { kind: TaskKind.TODO, title: "Find the right contact", inDays: 2 },
    },
  ],
  UNSUBSCRIBE: [],
  QUESTION: [
    { key: "answer", label: "Answer the question" },
    {
      key: "call",
      label: "Call them",
      task: { kind: TaskKind.CALL, title: "Call about their question", inDays: 1 },
    },
  ],
  OTHER: [{ key: "answer", label: "Reply" }],
};

const RULES: { label: ReplyLabel; words: RegExp }[] = [
  { label: "UNSUBSCRIBE", words: /\b(stop|unsubscribe|remove me|no more|leka|siya)\b/i },
  {
    label: "WRONG_PERSON",
    words:
      /\b(wrong person|not the right|no longer (work|with)|left the company|speak to|contact (my|our) )/i,
  },
  {
    label: "NOT_NOW",
    words: /\b(not now|later|next (month|quarter|year)|busy|no budget|not at the moment|after)\b/i,
  },
  {
    label: "INTERESTED",
    words:
      /\b(yes|interested|sounds good|let'?s (meet|talk)|call me|send (me )?(a )?(quote|proposal|details)|book|available)\b/i,
  },
  { label: "QUESTION", words: /\?|\b(how much|what is|price|cost|when can|do you)\b/i },
];

/** The keyword rules, used when Brutus can't sort the reply. Pure. */
export function ruleTriage(text: string): ReplyLabel {
  return RULES.find((r) => r.words.test(text))?.label ?? "OTHER";
}

const FALLBACK_REPLY: Record<ReplyLabel, string> = {
  INTERESTED: "Thank you, that is great to hear. When would suit you for a short call this week?",
  NOT_NOW: "Thank you for letting me know. I will check in again in a few weeks.",
  WRONG_PERSON: "Thank you, and sorry for the trouble. Who would be the right person to speak to?",
  UNSUBSCRIBE: "Understood. You will not get more messages from us.",
  QUESTION: "Thank you for your question. Let me check and come back to you today.",
  OTHER: "Thank you for your message. I will come back to you shortly.",
};

export type ReplyAssist = {
  label: ReplyLabel;
  labelText: string;
  ai: boolean;
  steps: NextStep[];
  suggestedReply: string;
  replyAi: boolean;
};

/**
 * Help for the latest reply in a conversation: its label, next steps and a suggested answer.
 * Null when the conversation has no reply.
 */
export async function replyAssist(
  user: SessionUser,
  contactId: string,
): Promise<ReplyAssist | null> {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const reply = await db.engagementEvent.findFirst({
    where: {
      contactId,
      type: { in: [...MESSAGE_TYPES] },
      account: accountReadFilter(user),
      meta: { path: ["direction"], equals: "IN" },
    },
    orderBy: { occurredAt: "desc" },
    select: {
      id: true,
      body: true,
      account: {
        select: {
          name: true,
          opportunities: {
            where: { stage: OPEN_STAGE_FILTER },
            take: 1,
            orderBy: { amount: "desc" },
            select: { name: true },
          },
        },
      },
      contact: { select: { firstName: true } },
    },
  });
  if (!reply?.body?.trim()) return null;
  const text = reply.body.trim().slice(0, 2000);
  const classified = await classifyText(user.organisationId, {
    kind: "reply-triage",
    labels: REPLY_LABELS,
    text,
    refId: reply.id,
  });
  const label = classified?.label ?? ruleTriage(text);
  const facts = [
    `Our company replies to: ${reply.contact?.firstName ?? "the customer"} at ${reply.account.name}`,
    `Their message: ${text}`,
    `Kind of reply: ${REPLY_LABEL_TEXT[label]}`,
    ...(reply.account.opportunities[0]
      ? [`Open deal: ${reply.account.opportunities[0].name}`]
      : []),
    `Sender: ${user.name}`,
  ];
  const fallback = FALLBACK_REPLY[label];
  const res = await generateNarrativeResult(user.organisationId, {
    kind: "CAMPAIGN_DRAFT",
    refId: `reply:${reply.id}`,
    prompt: facts.join("\n"),
    task: {
      kind: "draft",
      instructions: [
        "Write a short reply (two or three sentences, under 300 characters) from a salesperson at a connectivity provider in Zambia to the customer's message below.",
        "Answer what they said and give one clear next step. No greeting line, no sign-off, no quotation marks, no long dashes.",
        "Do not promise any price, date, discount or product that is not in the facts. If they asked something the facts do not answer, say you will check and come back.",
        "",
        ...facts,
      ].join("\n"),
    },
    fallback,
    accept: (r) =>
      checkFacts(r, {
        texts: facts,
        numbers: [],
        ownProducts: [],
        catalogue: [],
        limits: { maxChars: 320, maxSentences: 3 },
      }),
  });
  return {
    label,
    labelText: REPLY_LABEL_TEXT[label],
    ai: classified !== null,
    steps: NEXT_STEPS[label],
    suggestedReply: res.text,
    replyAi: res.source !== "fallback" && !res.template,
  };
}

/** Creates the task a next step names, on the contact's account, due in its days. */
export async function createNextStepTask(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  const input = parseInput(
    z.object({
      contactId: z.string().trim().min(1).max(64),
      label: z.enum(REPLY_LABELS),
      step: z.enum(["meeting", "follow_up", "find_contact", "answer", "call"]),
    }),
    raw,
  );
  const step = NEXT_STEPS[input.label].find((s) => s.key === input.step);
  if (!step?.task) throw new AppError("VALIDATION", "That step has no task.");
  const contact = await tenantDb(user.organisationId).contact.findFirst({
    where: { id: input.contactId, account: accountReadFilter(user) },
    select: { firstName: true, lastName: true, accountId: true },
  });
  if (!contact) throw new AppError("NOT_FOUND", "That contact is not available.");
  const due = new Date(Date.now() + step.task.inDays * 86_400_000);
  const task = await createTask(
    user,
    { type: "account", id: contact.accountId },
    {
      title: `${step.task.title}: ${contact.firstName} ${contact.lastName}`.slice(0, 140),
      kind: step.task.kind,
      dueDate: due.toISOString().slice(0, 10),
    },
  );
  return { id: task.id };
}
