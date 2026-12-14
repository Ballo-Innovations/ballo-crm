// leadbot module - the bot's turn after a message from a lead (E13-16, E16-04), and its
// settings. Everything is read and written inside one organisation (ADR-005). The runner never
// throws: a reply that cannot be sent is logged by the conversation adapter and the lead, which
// is already saved, is untouched.

import "server-only";

import { LeadChannel, type Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { formatDateTime, formatWeekday } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { recordGap } from "@/modules/answers/mutations";
import { groundQuestion, groundedFacts } from "@/modules/answers/queries";
import {
  acceptGrounded,
  fallbackAnswer,
  isProductQuestion,
  sourcesOf,
  type AnswerSource,
} from "@/modules/answers/service";
import { getConversationAdapter, type ConversationDeps } from "@/modules/integrations/conversation";
import { ensureLeadSources } from "@/modules/leadgen/runner";
import { createNotification } from "@/modules/notifications/mutations";
import { bookSlot } from "@/modules/publicpages/mutations";
import { slotsForOwner } from "@/modules/publicpages/queries";
import { unbackedPromise } from "@/modules/replydraft/service";

import {
  BOT_SOURCES,
  FIRST_REPLY_GAP_HOURS,
  FLOW,
  HANDOVER_LABEL,
  MAX_UNGROUNDED,
  NO_MARK,
  SLOTS_OFFERED,
  WORDS,
  askOf,
  decideMove,
  fill,
  handoverSummary,
  nextQuestion,
  passesQualifyRule,
  readBotSettings,
  readConversation,
  slotLines,
  withinWindow,
  type BotMark,
  type BotSettings,
  type BotSourceKey,
  type Fill,
  type FlowKey,
  type HandoverReason,
  type Move,
  type Silence,
} from "./service";
import { botSettingsInputSchema, killSwitchSchema } from "./types";

/** The source whose bot settings apply to a reply on each channel. */
const SOURCE_OF: Partial<Record<LeadChannel, BotSourceKey>> = {
  [LeadChannel.WHATSAPP]: "whatsapp",
  [LeadChannel.SMS]: "sms",
  [LeadChannel.FACEBOOK]: "facebook-messenger",
  [LeadChannel.INSTAGRAM]: "instagram-dm",
  [LeadChannel.EMAIL]: "email",
};

/** Where each answer is kept on the lead's enrichment, with the person's own words as proof. */
const ANSWER_KEY: Record<FlowKey, string> = {
  company: "statedCompany",
  town: "town",
  service: "serviceNeeded",
};

export type BotDeps = {
  conversation?: ConversationDeps;
  narrative?: Partial<NarrativeDeps>;
};

export type BotOutcome =
  | { replied: false; reason: Silence | "NO_LEAD" | "NO_ADDRESS" | "ERROR" }
  | {
      replied: true;
      move: Move["kind"];
      sent: boolean;
      handover: HandoverReason | null;
      messageId: string | null;
    };

const LEAD = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  ownerId: true,
  notes: true,
  fitScore: true,
  triage: true,
  enrichment: true,
  firstTouchAt: true,
  identities: { select: { kind: true, value: true } },
  messages: {
    orderBy: { sentAt: "asc" },
    take: 80,
    select: { direction: true, automated: true, meta: true, body: true },
  },
} satisfies Prisma.LeadSelect;

type LeadRow = Prisma.LeadGetPayload<{ select: typeof LEAD }>;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** The answer the lead already gave to each question. */
function answersOf(lead: LeadRow): Partial<Record<FlowKey, string>> {
  const enrichment = record(lead.enrichment);
  const out: Partial<Record<FlowKey, string>> = {};
  for (const q of FLOW) {
    const value = record(enrichment[ANSWER_KEY[q.key]]).value;
    if (typeof value === "string" && value.trim()) out[q.key] = value;
  }
  return out;
}

/** The person's address on the channel a reply goes out on. */
function addressOf(lead: LeadRow, channel: LeadChannel): string | null {
  const identity = (kind: string) => lead.identities.find((i) => i.kind === kind)?.value ?? null;
  switch (channel) {
    case LeadChannel.EMAIL:
      return lead.email;
    case LeadChannel.FACEBOOK:
      return identity("MESSENGER");
    case LeadChannel.INSTAGRAM:
      return identity("INSTAGRAM");
    case LeadChannel.WHATSAPP:
      return lead.phone ?? identity("WHATSAPP");
    default:
      return lead.phone;
  }
}

/** A first reply already went to this person, on another lead, inside the gap. */
async function greetedRecently(db: TenantClient, lead: LeadRow, now: Date): Promise<boolean> {
  const who: Prisma.LeadWhereInput[] = [
    ...(lead.phone ? [{ phone: lead.phone }] : []),
    ...(lead.email ? [{ email: lead.email }] : []),
  ];
  if (!who.length) return false;
  const found = await db.leadMessage.findFirst({
    where: {
      automated: true,
      direction: "OUT",
      sentAt: { gte: new Date(now.getTime() - FIRST_REPLY_GAP_HOURS * 3_600_000) },
      lead: { id: { not: lead.id }, OR: who },
    },
    select: { id: true },
  });
  return found !== null;
}

/**
 * The bot's turn. `inbound` is the message that has just been stored on the lead. Decides from
 * the source's settings and the conversation so far (`decideMove`), sends on the same channel
 * through the ConversationAdapter (which checks the do-not-contact list and logs the call), and
 * keeps its place in the flow on the message it sent. Never throws.
 */
export async function runLeadBot(
  organisationId: string,
  leadId: string,
  inbound: { channel: LeadChannel; body: string; at: Date },
  deps: BotDeps = {},
  now: Date = new Date(),
): Promise<BotOutcome> {
  try {
    const sourceKey = SOURCE_OF[inbound.channel];
    if (!sourceKey) return { replied: false, reason: "NOT_A_MESSAGE_CHANNEL" };
    const db = tenantDb(organisationId);
    const source = await db.leadSource.findFirst({
      where: { key: sourceKey },
      select: { config: true, threshold: true },
    });
    const settings = readBotSettings(source?.config);
    if (settings.mode === "off") return { replied: false, reason: "OFF" };

    const [lead, org] = await Promise.all([
      db.lead.findFirst({ where: { id: leadId }, select: LEAD }),
      db.organisation.findUnique({
        where: { id: organisationId },
        select: { name: true, aiAgentOff: true, timeZone: true },
      }),
    ]);
    if (!lead || !org) return { replied: false, reason: "NO_LEAD" };

    const conversation = readConversation(lead.messages);
    const answers = answersOf(lead);
    const known = Object.fromEntries(FLOW.map((q) => [q.key, Boolean(answers[q.key])])) as Record<
      FlowKey,
      boolean
    >;
    const move = decideMove({
      settings,
      killed: org.aiAgentOff,
      channel: inbound.channel,
      inbound: inbound.body,
      conversation,
      known,
      windowOpen: withinWindow(inbound.channel, inbound.at, now),
      greetedRecently: conversation.started ? false : await greetedRecently(db, lead, now),
    });
    if (move.kind === "SILENT") return { replied: false, reason: move.reason };

    const to = addressOf(lead, inbound.channel);
    if (!to) return { replied: false, reason: "NO_ADDRESS" };

    const turn = new Turn({
      organisationId,
      db,
      lead,
      org,
      settings,
      sourceKey,
      threshold: source?.threshold ?? 70,
      channel: inbound.channel,
      to,
      inbound: inbound.body,
      mark: conversation.mark,
      started: conversation.started,
      answers,
      known,
      deps,
      now,
    });
    return await turn.play(move);
  } catch (err) {
    process.stderr.write(`[leadbot] ${leadId}: ${String(err)}\n`);
    return { replied: false, reason: "ERROR" };
  }
}

type TurnContext = {
  organisationId: string;
  db: TenantClient;
  lead: LeadRow;
  org: { name: string; aiAgentOff: boolean; timeZone: string };
  settings: BotSettings;
  sourceKey: BotSourceKey;
  threshold: number;
  channel: LeadChannel;
  to: string;
  inbound: string;
  mark: BotMark;
  started: boolean;
  answers: Partial<Record<FlowKey, string>>;
  known: Record<FlowKey, boolean>;
  deps: BotDeps;
  now: Date;
};

type Reply = {
  body: string;
  mark: BotMark;
  sources?: AnswerSource[];
  handover?: { reason: HandoverReason; slot?: string | null; bookingId?: string | null };
};

/** One turn: turns a move into a message, sends it and records what follows from it. */
class Turn {
  constructor(private readonly c: TurnContext) {}

  private get agent() {
    return this.c.settings.mode === "agent";
  }

  private words(text: string, slot?: string) {
    return fill(text, { organisation: this.c.org.name, slot });
  }

  private greeting() {
    return this.words(this.c.settings.greeting || WORDS.greeting);
  }

  /** The greeting in front of the first message the bot sends on a lead. */
  private opening(body: string) {
    return this.c.started ? body : `${this.greeting()}\n\n${body}`;
  }

  async play(move: Exclude<Move, { kind: "SILENT" }>): Promise<BotOutcome> {
    const reply = await this.replyFor(move);
    const fillOf = "fill" in move ? move.fill : null;
    if (fillOf) await this.keepAnswer(fillOf);

    const meta: Prisma.InputJsonObject = {
      bot: { ...reply.mark, mode: this.c.settings.mode, move: move.kind },
      ...(reply.sources?.length ? { sources: reply.sources } : {}),
    };
    const sent = await getConversationAdapter(
      this.c.organisationId,
      this.c.deps.conversation,
    ).sendReply({
      leadId: this.c.lead.id,
      channel: this.c.channel,
      to: this.c.to,
      body: reply.body,
      subject: `Your enquiry to ${this.c.org.name}`.slice(0, 60),
      automated: true,
      meta,
    });
    if (sent.ok && !this.c.lead.firstTouchAt) await this.stampFirstTouch();
    if (reply.handover) await this.handOver(reply.handover);
    return {
      replied: true,
      move: move.kind,
      sent: sent.ok,
      handover: reply.handover?.reason ?? null,
      messageId: "messageId" in sent ? (sent.messageId ?? null) : null,
    };
  }

  private closing(reason: HandoverReason, extra: Partial<Reply> = {}): Reply {
    const text =
      reason === "HUMAN_ASKED"
        ? WORDS.human
        : reason === "QUALIFIED" || reason === "UNQUALIFIED"
          ? WORDS.done
          : WORDS.handover;
    return {
      body: this.words(text),
      mark: { ...this.c.mark, asked: null, slots: [], closed: true },
      // A hand-over row belongs to the agent; the qualify bot only stops and tells the owner.
      handover: { reason },
      ...extra,
    };
  }

  private async replyFor(move: Exclude<Move, { kind: "SILENT" }>): Promise<Reply> {
    const mark = this.c.mark;
    switch (move.kind) {
      case "GREET":
        return {
          body: move.ask ? `${this.greeting()}\n\n${askOf(move.ask)}` : this.greeting(),
          mark: { ...NO_MARK, asked: move.ask, closed: move.ask === null },
        };
      case "ASK":
        return {
          body: move.retry ? `${WORDS.retry} ${askOf(move.ask)}` : askOf(move.ask),
          mark: { ...mark, asked: move.ask, misses: move.misses, slots: [] },
        };
      case "DONE":
      case "GIVE_UP":
        return {
          body: this.words(WORDS.done),
          mark: { ...mark, asked: null, slots: [], closed: true },
        };
      case "HANDOVER":
        return this.closing(move.reason);
      case "ANSWER":
        return this.answer();
      case "QUALIFY":
        return this.qualify(move.fill);
      case "BOOK":
        return this.book(move.slot);
    }
  }

  /** Agent mode: the person's question, answered from the knowledge base or handed over. */
  private async answer(): Promise<Reply> {
    const { organisationId, inbound, mark, lead, channel } = this.c;
    const pending = mark.asked && mark.asked !== "slots" ? mark.asked : nextQuestion(this.c.known);
    const ask = pending ? `\n\n${askOf(pending)}` : "";
    const ground = await groundQuestion(organisationId, inbound);
    if (ground.passages.length === 0) {
      await recordGap(
        { organisationId, askedById: null, channel: channel.toLowerCase(), leadId: lead.id },
        inbound,
        ground.asked.products[0] ?? null,
      );
      // No source for a product question: a person answers it, not the agent.
      if (isProductQuestion(ground.asked)) return this.closing("NO_SOURCE");
      const ungrounded = mark.ungrounded + 1;
      if (ungrounded >= MAX_UNGROUNDED) return this.closing("UNGROUNDED");
      return {
        body: this.opening(`${WORDS.noAnswer}${ask}`),
        mark: { ...mark, asked: pending, ungrounded, slots: [] },
      };
    }
    const facts = groundedFacts(ground);
    const texts = ground.passages.flatMap((p) => [p.title, p.text]);
    const prompt = [
      "Answer the customer's question in two or three plain sentences, using only the passages below.",
      "Do not add any number, price, product, service level or company name that is not in the passages. Do not offer a discount, a delivery date or any commitment.",
      `Question: ${inbound.trim().slice(0, 500)}`,
      "Passages:",
      ...ground.passages.map((p, i) => `[${i + 1}] ${p.title}. ${p.text.slice(0, 600)}`),
    ].join("\n");
    const result = await generateNarrativeResult(
      organisationId,
      {
        kind: "AGENT_REPLY",
        refId: ground.passages
          .map((p) => p.id)
          .join("|")
          .slice(0, 190),
        prompt,
        task: { kind: "draft", instructions: prompt },
        fallback: fallbackAnswer(ground.passages).slice(0, 700),
        accept: (reply) => {
          const grounded = acceptGrounded(reply, {
            ...facts,
            limits: { maxChars: 500, maxSentences: 4 },
          });
          if (!grounded.ok) return grounded;
          const promise = unbackedPromise(grounded.text, texts);
          return promise ? { ok: false, reason: promise } : grounded;
        },
      },
      this.c.deps.narrative,
    );
    return {
      body: this.opening(`${result.text}${ask}`),
      mark: { ...mark, asked: pending, slots: [] },
      sources: sourcesOf(ground.passages),
    };
  }

  /** Agent mode: the questions are answered. Offer the owner's times when the lead qualifies. */
  private async qualify(last: Fill | null): Promise<Reply> {
    const { lead, organisationId, now, threshold } = this.c;
    const known = { ...this.c.known, ...(last ? { [last.key]: true } : {}) };
    const passes = passesQualifyRule({
      known,
      fitScore: lead.fitScore,
      threshold,
      notSales: lead.triage !== null && lead.triage !== "SALES",
    });
    if (!passes) return this.closing("UNQUALIFIED");
    const offer = lead.ownerId
      ? await slotsForOwner(organisationId, lead.ownerId, now, SLOTS_OFFERED)
      : null;
    if (!offer || offer.slots.length === 0) return this.closing("QUALIFIED");
    const labels = offer.slots.map((s) => this.slotLabel(s.startsAt, offer.timeZone));
    return {
      body: `${WORDS.offer}\n${slotLines(labels)}`,
      mark: {
        ...this.c.mark,
        asked: "slots",
        closed: false,
        slots: offer.slots.map((s) => ({ startsAt: s.startsAt.toISOString(), hostId: s.hostId })),
      },
    };
  }

  private slotLabel(at: Date, timeZone: string) {
    return `${formatWeekday(at, { timeZone })}, ${formatDateTime(at, { timeZone }).split(", ").at(-1)}`;
  }

  /** Agent mode: takes the time the person picked, if it is still free. */
  private async book(slot: { startsAt: string; hostId: string }): Promise<Reply> {
    const { organisationId, lead, now } = this.c;
    const startsAt = new Date(slot.startsAt);
    const offer = lead.ownerId ? await slotsForOwner(organisationId, slot.hostId, now, 500) : null;
    const free = offer?.slots.some((s) => s.startsAt.getTime() === startsAt.getTime()) ?? false;
    const booked =
      free && offer
        ? await bookSlot(
            organisationId,
            offer.page,
            { startsAt, hostId: slot.hostId },
            {
              name: lead.contactName,
              email: lead.email,
              phone: lead.phone,
              leadId: lead.id,
              accountId: null,
            },
          )
        : false;
    if (!booked || !offer) {
      return this.closing("QUALIFIED", { body: this.words(WORDS.slotTaken) });
    }
    const label = this.slotLabel(startsAt, offer.timeZone);
    const booking = await this.c.db.booking.findFirst({
      where: { leadId: lead.id, hostId: slot.hostId, startsAt },
      select: { id: true },
    });
    return {
      body: this.words(WORDS.booked, label),
      mark: { ...this.c.mark, asked: null, slots: [], closed: true },
      handover: { reason: "BOOKED", slot: label, bookingId: booking?.id ?? null },
    };
  }

  /** Keeps an answer on the lead, with the person's own words as where it came from. */
  private async keepAnswer(answer: Fill): Promise<void> {
    const { organisationId, lead, db, now, inbound } = this.c;
    const enrichment = {
      ...record(lead.enrichment),
      [ANSWER_KEY[answer.key]]: {
        value: answer.value,
        quote: inbound.trim().slice(0, 300),
        at: now.toISOString(),
      },
    };
    const data: Prisma.LeadUpdateInput = {
      enrichment: enrichment as Prisma.InputJsonObject,
      ...(answer.key === "company" ? { company: answer.value } : {}),
      ...(answer.key === "service"
        ? { notes: [lead.notes, `Service needed: ${answer.value}`].filter(Boolean).join("\n") }
        : {}),
    };
    await withAudit(
      {
        actor: null,
        organisationId,
        entity: "Lead",
        entityId: lead.id,
        action: "UPDATE",
        before: answer.key === "company" ? { company: lead.company } : {},
        after: { [answer.key]: answer.value, via: "bot" },
      },
      () => db.lead.update({ where: { id: lead.id }, data, select: { id: true } }),
    );
    this.c.answers[answer.key] = answer.value;
    lead.enrichment = enrichment as Prisma.JsonObject;
  }

  private async stampFirstTouch(): Promise<void> {
    const { organisationId, lead, db, now } = this.c;
    await withAudit(
      {
        actor: null,
        organisationId,
        entity: "Lead",
        entityId: lead.id,
        action: "UPDATE",
        before: { firstTouchAt: null },
        after: { firstTouchAt: now, via: "bot" },
      },
      () =>
        db.lead.update({
          where: { id: lead.id },
          data: { firstTouchAt: now },
          select: { id: true },
        }),
    );
  }

  /** Records the hand-over (agent mode) and tells the lead's owner. */
  private async handOver(h: NonNullable<Reply["handover"]>): Promise<void> {
    const { organisationId, lead, db, inbound } = this.c;
    const summary = handoverSummary({
      reason: h.reason,
      answers: this.c.answers,
      // The message being answered is already stored on the lead; if it is not, add it.
      turns: lead.messages.some((m) => m.direction === "IN" && m.body.includes(inbound.trim()))
        ? lead.messages
        : [...lead.messages, { direction: "IN" as const, automated: false, body: inbound }],
      slot: h.slot ?? null,
    });
    if (this.agent) {
      await db.agentHandover.create({
        data: {
          leadId: lead.id,
          summary,
          reason: h.reason,
          sourceKey: this.c.sourceKey,
          bookingId: h.bookingId ?? null,
          at: this.c.now,
        },
      });
    }
    if (lead.ownerId) {
      await createNotification(
        organisationId,
        {
          userId: lead.ownerId,
          kind: h.reason === "BOOKED" ? "MEETING_BOOKED" : "MESSAGE_RECEIVED",
          title:
            h.reason === "BOOKED"
              ? `Meeting booked: ${lead.contactName}`
              : `Over to you: ${lead.contactName}`,
          body: `${HANDOVER_LABEL[h.reason]}. ${lead.company}`,
          href: `/leads?open=${lead.id}`,
        },
        null,
      );
    }
  }
}

// ---------- Settings ----------

/** Sets a source's bot: off, the three questions, or the agent, and its first reply. ADMIN. */
export async function saveBotSettings(user: SessionUser, raw: unknown): Promise<BotSettings> {
  assertCan(user, "admin.manage");
  const input = parseInput(botSettingsInputSchema, raw);
  const db = tenantDb(user.organisationId);
  await ensureLeadSources(db);
  const source = await db.leadSource.findFirst({
    where: { key: input.sourceKey },
    select: { id: true, config: true },
  });
  if (!source) throw new AppError("NOT_FOUND", "That source isn't available.");
  const before = readBotSettings(source.config);
  const next: BotSettings = { mode: input.mode, greeting: input.greeting };
  const label = BOT_SOURCES.find((s) => s.key === input.sourceKey)?.label ?? input.sourceKey;
  await withAudit(
    {
      actor: user,
      entity: "LeadSource",
      entityId: source.id,
      action: "UPDATE",
      before: { bot: before },
      after: { bot: next, source: label },
    },
    () =>
      db.leadSource.update({
        where: { id: source.id },
        data: { config: { ...record(source.config), bot: next } as Prisma.InputJsonObject },
        select: { id: true },
      }),
  );
  return next;
}

/** The kill switch: stops every agent reply in the organisation at once, or lets them resume. */
export async function setAgentKillSwitch(user: SessionUser, raw: unknown): Promise<boolean> {
  assertCan(user, "admin.manage");
  const { off } = parseInput(killSwitchSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await db.organisation.findUnique({
    where: { id: user.organisationId },
    select: { aiAgentOff: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That organisation isn't available.");
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: { aiAgentOff: before.aiAgentOff },
      after: { aiAgentOff: off },
    },
    () =>
      db.organisation.update({
        where: { id: user.organisationId },
        data: { aiAgentOff: off },
        select: { id: true },
      }),
  );
  return off;
}
