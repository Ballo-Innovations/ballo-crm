// pipeline module - lead intake (E9-09): the database side. Every channel calls `ingestLead`;
// the website form and the API have their own entry points below. The webhooks call it from
// src/modules/integrations (email: email-inbound/handler.ts, BalloAds: webhook-store.ts).

import "server-only";

import { LeadChannel, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { db as platformDb } from "@/lib/db";
import { getOrganisationLocale } from "@/lib/organisation";
import { FORM_CLOSED_MESSAGE, organisationAccess } from "@/lib/organisation-access";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { assertCan } from "@/lib/rbac";
import { fieldErrors, parseInput } from "@/lib/validation";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { enquirySettings } from "@/modules/enquiry/queries";
import { enquirySchema, type EnquiryInput } from "@/modules/enquiry/schema";
import {
  AFTERNOON_GONE,
  DEFAULT_OFFICE_HOURS,
  asapSlot,
  callSlot,
  consentText,
  enquiryLeadNote,
  enquiryPhone,
  nameStandsForCompany,
  replyBy,
  sectionOfGrade,
  slotView,
} from "@/modules/enquiry/service";
import type { EnquiryReceipt } from "@/modules/enquiry/types";
import { DEFAULT_RESPONSE_MINUTES } from "@/modules/inbox/service";
import { fireLeadEvent } from "@/modules/automation/engine";
import { emitWebhookEvent } from "@/modules/webhooks/deliver";
import { alertLeadOwner } from "@/modules/leadalerts/mutations";
import { createNotification } from "@/modules/notifications/mutations";
import { leadAssigned, leadBackFromNurture } from "@/modules/notifications/service";
import { listSectorOptions } from "@/modules/sectors/queries";

import { NURTURE_RETURN_STATUS } from "../nurture";

import {
  clampConfidence,
  companySearchWord,
  evidenceToAdd,
  identitiesFor,
  idsInText,
  intakeStatus,
  lawfulBasisFor,
  lookAlikeReason,
  messagesToStore,
  sameCompany,
  signalWindowStart,
  sourceKeyFor,
  withMergeSuggestions,
} from "@/modules/leadgen/service";
import { runSteps } from "@/modules/leadgen/steps";
import type { Steps } from "@/modules/leadgen/steps/types";
import {
  findByIdentities,
  JOINABLE_STATUSES,
  matchAccount,
  matchContract,
  saveEvidence,
  saveIdentities,
  saveMessages,
  sourceThreshold,
} from "@/modules/leadgen/store";
import type { IdentityInput, MergeSuggestion } from "@/modules/leadgen/types";
import type { RegistryDeps } from "@/modules/integrations/registry";
import { isStopMessage, personalProvenance } from "@/modules/privacy/service";
import { findSuppression, recordOptOut } from "@/modules/privacy/store";

import {
  appendNote,
  buildLeadDraft,
  createRateLimiter,
  UNKNOWN_COMPANY,
  UNKNOWN_CONTACT,
  type RateLimiter,
} from "./service";
import {
  apiLeadSchema,
  CHANNEL_LABEL,
  type EnquiryResult,
  type IntakeItem,
  type IntakeOutcome,
} from "./types";

type IntakeContext = {
  /** Who sent it: an API key's owner, or null for a public form or a webhook. */
  actor: SessionUser | null;
  /** The organisation the lead is for, when there is no actor to take it from (ADR-005). */
  organisationId?: string;
  now?: Date;
  /** The steps to run (tests pass their own); the shipped ones by default. */
  steps?: Steps;
  /** Tests fake the adapters that send an opt-out confirmation; nothing else should. */
  sendDeps?: Partial<RegistryDeps>;
};

/** The raw item kept on the lead is capped, so a large email cannot bloat the table. */
const RAW_MAX_CHARS = 10_000;

const LEAD_AUDIT_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  sector: true,
  status: true,
  notes: true,
  ownerId: true,
  channel: true,
  channelRef: true,
  kind: true,
  sourceKey: true,
  confidence: true,
  accountId: true,
  contractId: true,
} as const;

function rawJson(raw: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (raw === undefined || raw === null) return Prisma.DbNull;
  const text = JSON.stringify(raw);
  if (text === undefined) return Prisma.DbNull;
  if (text.length > RAW_MAX_CHARS) return { truncated: text.slice(0, RAW_MAX_CHARS) };
  return JSON.parse(text) as Prisma.InputJsonValue;
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/** Ways to reach the same person: their email (any case) or phone. */
function samePerson(email: string | null, phone: string | null) {
  return [
    ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
    ...(phone ? [{ phone }] : []),
  ];
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * The first-reply time an item brings to the lead it joins: only when that lead has none and
 * nobody has answered it yet, so an earlier promise is never pushed back.
 */
async function replyByFor(
  db: TenantClient,
  leadId: string,
  item: IntakeItem,
): Promise<{ slaDueAt?: Date }> {
  if (!item.replyBy) return {};
  const lead = await db.lead.findUnique({
    where: { id: leadId },
    select: { slaDueAt: true, firstTouchAt: true },
  });
  return lead && !lead.slaDueAt && !lead.firstTouchAt ? { slaDueAt: item.replyBy } : {};
}

/** Adds what a second item brings to the lead it joins: note, evidence, messages, ids. */
async function joinLead(
  db: TenantClient,
  leadId: string,
  ctx: { actor: SessionUser | null; organisationId: string; now: Date },
  add: {
    item: IntakeItem;
    notes: string;
    email: string | null;
    phone: string | null;
    identities: IdentityInput[];
  },
): Promise<IntakeOutcome> {
  const before = await db.lead.findUniqueOrThrow({
    where: { id: leadId },
    select: LEAD_AUDIT_FIELDS,
  });
  const data = {
    notes: appendNote(before.notes, add.notes),
    email: before.email ?? add.email,
    phone: before.phone ?? add.phone,
    ...(await replyByFor(db, leadId, add.item)),
  };
  await withAudit(
    {
      actor: ctx.actor,
      organisationId: ctx.organisationId,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before,
      after: (l: unknown) => l,
    },
    () => db.lead.update({ where: { id: leadId }, data, select: LEAD_AUDIT_FIELDS }),
  );
  await saveEvidence(db, leadId, add.item.evidence ?? [], ctx.now);
  await saveMessages(db, leadId, add.item.channel, messagesToStore(add.item, ctx.now));
  await saveIdentities(db, leadId, add.identities);
  return { kind: "MERGED", leadId };
}

/**
 * Open leads that look like the same person as this one (same name and company, or one of
 * their ids written in the message). The merge is suggested on both leads, never done.
 */
async function suggestLookAlikes(
  db: TenantClient,
  lead: { id: string; contactName: string; company: string },
  message: string | null | undefined,
  now: Date,
): Promise<void> {
  const placeholders = { company: UNKNOWN_COMPANY, contactName: UNKNOWN_CONTACT };
  const found = new Map<string, MergeSuggestion["reason"]>();
  const word = companySearchWord(lead.company);
  if (word && lead.contactName.trim()) {
    const named = await db.lead.findMany({
      where: {
        id: { not: lead.id },
        status: { in: [...JOINABLE_STATUSES] },
        contactName: { equals: lead.contactName.trim(), mode: "insensitive" },
        company: { contains: word, mode: "insensitive" },
      },
      select: { id: true, contactName: true, company: true },
      take: 10,
    });
    for (const other of named) {
      const reason = lookAlikeReason(lead, other, placeholders);
      if (reason) found.set(other.id, reason);
    }
  }
  const written = idsInText(message);
  if (written.length) {
    const held = await db.leadIdentity.findMany({
      where: {
        OR: written.map((i) => ({ kind: i.kind, value: i.value })),
        leadId: { not: lead.id },
        lead: { status: { in: [...JOINABLE_STATUSES] } },
      },
      select: { leadId: true },
    });
    for (const h of held)
      if (h.leadId && !found.has(h.leadId)) found.set(h.leadId, "ID_IN_MESSAGE");
  }
  if (!found.size) return;
  const pairs: [string, MergeSuggestion[]][] = [
    [lead.id, [...found].map(([leadId, reason]) => ({ leadId, reason }))],
    ...[...found].map(([other, reason]): [string, MergeSuggestion[]] => [
      other,
      [{ leadId: lead.id, reason }],
    ]),
  ];
  for (const [id, add] of pairs) {
    const row = await db.lead.findUniqueOrThrow({ where: { id }, select: { enrichment: true } });
    await db.lead.update({
      where: { id },
      data: { enrichment: json(withMergeSuggestions(row.enrichment, add, now)) },
    });
  }
}

/** Steps that failed are logged on the organisation's integration log; the lead is kept. */
async function logStepFailures(
  db: TenantClient,
  leadId: string,
  failures: { step: string; error: string }[],
): Promise<void> {
  if (!failures.length) return;
  await db.integrationLog.createMany({
    data: failures.map((f) => ({
      adapter: "LEADGEN",
      direction: "IN",
      status: "STEP_SKIPPED",
      payload: { leadId, step: f.step, error: f.error.slice(0, 500) },
    })),
  });
}

/**
 * One item from any channel, through one set of rules:
 * 1. Build the lead fields (buildLeadDraft); refuse it with no email or phone (and no evidence).
 * 2. The same channel reference seen before is a DUPLICATE (webhook retries).
 * 3. A sender who is already a contact (by email, phone or a channel id) gets an engagement
 *    event on their account, not a lead.
 * 4. A sender with an open or suggested lead (by email, phone or a channel id) joins that lead
 *    (MERGED); so does a signal about the same company and kind from the last 30 days.
 * 5. Otherwise a new lead: linked to the account it matches (named, website domain or name)
 *    and owned by that account's owner; SUGGESTED when the source is review-first or the
 *    confidence is under the source's threshold, else NEW. The steps (triage, enrich, score,
 *    assign) run before it is saved; one that fails is logged and skipped. Every write is
 *    audited, and everything is read and written inside the organisation only (ADR-005).
 */
export async function ingestLead(item: IntakeItem, ctx: IntakeContext): Promise<IntakeOutcome> {
  const outcome = await ingestLeadOnce(item, ctx);
  // Rules run after the lead is saved and never block it (E14-05).
  const organisationId = ctx.actor?.organisationId ?? ctx.organisationId;
  if (organisationId && outcome.kind === "CREATED") {
    await fireLeadEvent(organisationId, "LEAD_CREATED", outcome.leadId);
    await emitWebhookEvent(organisationId, "lead.created", { kind: "lead", id: outcome.leadId });
    // E13-48: the owner's email alert; the bell row was written with the lead.
    if (outcome.status === "NEW") {
      await alertLeadOwner(organisationId, {
        leadId: outcome.leadId,
        reason: "NEW",
        actorId: ctx.actor?.id ?? null,
        bell: false,
      });
    }
  } else if (organisationId && outcome.kind === "MERGED") {
    await fireLeadEvent(organisationId, "MESSAGE_RECEIVED", outcome.leadId);
    await emitWebhookEvent(organisationId, "message.received", {
      kind: "lead",
      id: outcome.leadId,
    });
  }
  // E13-48: a customer's message on a lead that has an owner reaches the owner.
  if (organisationId && outcome.kind === "MERGED" && item.message?.trim()) {
    await alertLeadOwner(organisationId, {
      leadId: outcome.leadId,
      reason: "MESSAGE",
      actorId: ctx.actor?.id ?? null,
      bell: true,
    });
  }
  await botTurn(organisationId, item, ctx, outcome);
  return outcome;
}

/** The channel a reply goes back on: BalloAds delivers a WhatsApp reply as a phone message. */
function replyChannel(item: IntakeItem): LeadChannel {
  const raw = item.raw as { channel?: unknown } | null | undefined;
  return raw && typeof raw === "object" && raw.channel === "whatsapp"
    ? LeadChannel.WHATSAPP
    : item.channel;
}

/**
 * E13-16, E16-04: after a message from a lead is saved, the source's bot (when it is on) sends
 * the first reply, asks its next question, or the agent answers and hands over. A failure here
 * is logged and never undoes the lead.
 */
async function botTurn(
  organisationId: string | undefined,
  item: IntakeItem,
  ctx: IntakeContext,
  outcome: IntakeOutcome,
): Promise<void> {
  const body = item.message?.trim();
  if (!organisationId || !body) return;
  if (outcome.kind !== "CREATED" && outcome.kind !== "MERGED") return;
  if (outcome.kind === "CREATED" && outcome.status === "REJECTED") return;
  try {
    // Loaded here: the bot reaches the booking pages, which themselves take leads in.
    const { runLeadBot } = await import("@/modules/leadbot/mutations");
    // `ctx.now` is when the message was sent; the reply window is measured from it to now.
    const at = ctx.now ?? new Date();
    await runLeadBot(
      organisationId,
      outcome.leadId,
      { channel: replyChannel(item), body, at },
      ctx.sendDeps ? { conversation: { registry: ctx.sendDeps } } : {},
    );
  } catch (err) {
    process.stderr.write(`[intake] bot turn failed for ${outcome.leadId}: ${String(err)}\n`);
  }
}

async function ingestLeadOnce(item: IntakeItem, ctx: IntakeContext): Promise<IntakeOutcome> {
  const now = ctx.now ?? new Date();
  const organisationId = ctx.actor?.organisationId ?? ctx.organisationId;
  if (!organisationId) throw new Error("A lead needs the organisation it is for.");
  const db = tenantDb(organisationId);
  const built = buildLeadDraft(
    item,
    now,
    await listSectorOptions(db),
    (await getOrganisationLocale(db.organisationId)).timeZone,
  );
  if (!built.ok) return { kind: "REJECTED", reason: built.reason };
  const { draft } = built;
  const channelRef = item.channelRef?.trim() || null;
  const kind = item.kind ?? "NEW_BUSINESS";
  const identities = identitiesFor(draft, item.identities);
  const audit = { actor: ctx.actor, organisationId, now };

  // Do-not-contact first (E13-46, spec section 1 step 3): a listed person gets no lead and no
  // reply; a message that is itself an opt-out lists them and gets one confirmation.
  const person = { email: draft.email, phone: draft.phone, identities };
  if (await findSuppression(db, person)) return { kind: "SUPPRESSED", reason: "DO_NOT_CONTACT" };
  if (isStopMessage(item.message)) {
    await recordOptOut(
      db,
      organisationId,
      {
        channel: item.channel,
        address: item.channel === "EMAIL" ? draft.email : draft.phone,
        ...person,
      },
      ctx.sendDeps,
    );
    return { kind: "SUPPRESSED", reason: "OPTED_OUT" };
  }

  if (channelRef) {
    const seen = await db.lead.findUnique({
      where: {
        organisationId_channel_channelRef: { organisationId, channel: item.channel, channelRef },
      },
      select: { id: true },
    });
    if (seen) return { kind: "DUPLICATE", leadId: seen.id };
  }

  const sameAs = samePerson(draft.email, draft.phone);
  const byId = await findByIdentities(db, identities);
  const contact = sameAs.length
    ? ((await db.contact.findFirst({
        where: { OR: sameAs },
        select: { id: true, accountId: true },
        orderBy: { id: "asc" },
      })) ?? byId.contact)
    : byId.contact;
  if (contact) {
    const event = await withAudit(
      {
        actor: ctx.actor,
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
              type: "NOTE",
              title: `${CHANNEL_LABEL[item.channel]} enquiry`,
              body:
                [item.message?.trim(), item.note?.trim()]
                  .filter(Boolean)
                  .join("\n\n")
                  .slice(0, 5000) || null,
              occurredAt: now,
              createdById: ctx.actor?.id ?? null,
              meta: { source: "lead-intake", channel: item.channel, channelRef },
            },
          });
          await recomputeAccountEngagementScore(tx, contact.accountId, { now });
          return created;
        }),
    );
    return {
      kind: "EXISTING_CONTACT",
      accountId: contact.accountId,
      contactId: contact.id,
      eventId: event.id,
    };
  }

  const open = sameAs.length
    ? await db.lead.findFirst({
        where: { status: { in: [...JOINABLE_STATUSES] }, OR: sameAs },
        select: { id: true },
        orderBy: { createdAt: "asc" },
      })
    : null;
  const joinId = open?.id ?? byId.lead?.id;
  const join = { item, notes: draft.notes, email: draft.email, phone: draft.phone, identities };
  if (joinId) return joinLead(db, joinId, audit, join);

  // A second signal (an item with evidence) about the same company and kind within 30 days.
  if (item.evidence?.length) {
    const word = companySearchWord(draft.company);
    const recent = word
      ? await db.lead.findMany({
          where: {
            status: { in: [...JOINABLE_STATUSES] },
            kind,
            createdAt: { gte: signalWindowStart(now) },
            company: { contains: word, mode: "insensitive" },
          },
          select: { id: true, company: true },
          orderBy: { createdAt: "asc" },
          take: 50,
        })
      : [];
    const same = recent.find((l) => sameCompany(draft.company, l.company, UNKNOWN_COMPANY));
    if (same) return joinLead(db, same.id, audit, join);
  }

  // Someone being nurtured wrote in: the wait is over, the lead goes back to its owner (E14-08).
  const parked = sameAs.length
    ? await db.lead.findFirst({
        where: { status: "NURTURE", OR: sameAs },
        select: { ...LEAD_AUDIT_FIELDS, revisitAt: true, nurtureReason: true },
        orderBy: { createdAt: "asc" },
      })
    : null;
  if (parked) {
    const data = {
      status: NURTURE_RETURN_STATUS,
      revisitAt: null,
      notes: appendNote(parked.notes, draft.notes),
      email: parked.email ?? draft.email,
      phone: parked.phone ?? draft.phone,
      ...(await replyByFor(db, parked.id, item)),
    };
    await withAudit(
      {
        actor: ctx.actor,
        organisationId,
        entity: "Lead",
        entityId: parked.id,
        action: "UPDATE",
        before: parked,
        after: (l: unknown) => l,
      },
      () =>
        db.lead.update({
          where: { id: parked.id },
          data,
          select: { ...LEAD_AUDIT_FIELDS, revisitAt: true },
        }),
    );
    await createNotification(organisationId, leadBackFromNurture(parked, "reply"), ctx.actor?.id);
    return { kind: "MERGED", leadId: parked.id };
  }

  const account = await matchAccount(db, {
    accountId: item.accountId,
    email: draft.email,
    company: draft.company,
    placeholder: UNKNOWN_COMPANY,
  });
  const sourceKey = sourceKeyFor(item.channel, item.sourceKey);
  const confidence = clampConfidence(item.confidence);
  const status = intakeStatus({
    sourceKey,
    confidence,
    threshold: await sourceThreshold(db, sourceKey),
  });
  const { lead: stepped, failures } = await runSteps(
    {
      ...draft,
      // A signal about a known account with no company of its own takes the account's name.
      company: draft.company === UNKNOWN_COMPANY && account ? account.name : draft.company,
      channel: item.channel,
      kind,
      status,
      sourceKey,
      campaign: item.campaign?.trim().slice(0, 200) || null,
      confidence,
      accountId: account?.id ?? null,
      contractId: await matchContract(db, item.contractId, account?.id ?? null),
      // The account's owner (E13-18 rules: account owner, then the sending rep), else the pool.
      ownerId: account?.ownerId ?? (ctx.actor?.role === "REP" ? ctx.actor.id : null),
      triage: null,
      rejectedReason: null,
      fitScore: null,
      grade: null,
      fitFactors: null,
      enrichment: item.enrichment ? { ...item.enrichment } : {},
      // The website form promises a reply by the team's response time (page review).
      slaDueAt: item.replyBy ?? null,
      evidence: evidenceToAdd([], item.evidence, now),
      messages: messagesToStore(item, now),
      identities,
    },
    { organisationId, db, now, actorId: ctx.actor?.id ?? null },
    ctx.steps,
  );

  let leadId: string;
  try {
    const lead = await withAudit(
      {
        actor: ctx.actor,
        organisationId,
        entity: "Lead",
        entityId: (l: { id: string }) => l.id,
        action: "CREATE",
        after: (l: unknown) => l,
      },
      () =>
        db.lead.create({
          data: {
            company: stepped.company,
            contactName: stepped.contactName,
            email: stepped.email,
            phone: stepped.phone,
            sector: stepped.sector,
            notes: stepped.notes,
            source: item.source?.trim() || null,
            ownerId: stepped.ownerId,
            channel: item.channel,
            channelRef,
            intake: rawJson(item.raw),
            kind: stepped.kind,
            status: stepped.status,
            sourceKey: stepped.sourceKey,
            campaign: stepped.campaign,
            confidence: stepped.confidence,
            accountId: stepped.accountId,
            contractId: stepped.contractId,
            lawfulBasis: lawfulBasisFor(item.channel, stepped.kind),
            triage: stepped.triage,
            rejectedReason: stepped.rejectedReason,
            fitScore: stepped.fitScore,
            grade: stepped.grade,
            fitFactors: stepped.fitFactors ? json(stepped.fitFactors) : Prisma.DbNull,
            // Where each personal field came from (spec section 9); an enricher's own wins.
            enrichment: json({
              ...personalProvenance(
                stepped,
                {
                  channel: item.channel,
                  sourceKey: stepped.sourceKey,
                  url: item.evidence?.[0]?.url ?? null,
                  at: now,
                },
                UNKNOWN_CONTACT,
              ),
              ...stepped.enrichment,
            }),
            assignedAt: stepped.ownerId ? now : null,
            slaDueAt: stepped.slaDueAt,
            createdAt: now,
          },
          select: LEAD_AUDIT_FIELDS,
        }),
    );
    leadId = lead.id;
  } catch (err) {
    // Two copies of the same item at once: the second loses the race on (channel, channelRef).
    if (channelRef && isUniqueViolation(err)) {
      const seen = await db.lead.findUniqueOrThrow({
        where: {
          organisationId_channel_channelRef: { organisationId, channel: item.channel, channelRef },
        },
        select: { id: true },
      });
      return { kind: "DUPLICATE", leadId: seen.id };
    }
    throw err;
  }

  await saveEvidence(db, leadId, stepped.evidence, now);
  await saveMessages(db, leadId, item.channel, stepped.messages);
  await saveIdentities(db, leadId, stepped.identities);
  await logStepFailures(db, leadId, failures);
  if (stepped.status !== "REJECTED") {
    await suggestLookAlikes(
      db,
      { id: leadId, contactName: stepped.contactName, company: stepped.company },
      item.message,
      now,
    );
  }
  // Suggested and rejected leads wait for review: nobody is told about them yet (E13-08).
  if (stepped.status === "NEW") {
    await createNotification(
      organisationId,
      leadAssigned(
        { id: leadId, company: stepped.company, ownerId: stepped.ownerId },
        item.channel,
      ),
      ctx.actor?.id,
    );
  }
  return { kind: "CREATED", leadId, status: stepped.status };
}

/** 5 enquiries per 10 minutes per caller; per process, in memory (as the webhooks). */
const enquiryLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 });

/** What a bot that filled the honeypot is told: a person's kind of answer, with nothing behind it. */
function decoyReceipt(form: EnquiryInput, now: Date): EnquiryReceipt {
  const [minutes, hours, zone] = [
    DEFAULT_RESPONSE_MINUTES,
    DEFAULT_OFFICE_HOURS,
    DEFAULT_TIME_ZONE,
  ];
  if (form.path === "email") {
    return {
      path: "email",
      replyBy: replyBy(now, minutes, hours, zone).toISOString(),
      email: form.email ?? "",
    };
  }
  const slot =
    callSlot(form.when, now, minutes, hours, zone) ?? asapSlot(now, minutes, hours, zone);
  return {
    path: "call",
    slot: slotView(slot),
    phone: (form.phone && enquiryPhone(form.phone)) || "",
    name: form.contactName,
    token: null,
  };
}

/**
 * An organisation's public website form (`/enquiry?org=<slug>`; plain `/enquiry` is BalloCRM's own
 * sales form), page review option C. No sign-in, so instead of a role check it has a rate limit
 * per caller and a honeypot field; a filled honeypot gets the same kind of answer as a person,
 * so a bot learns nothing. The lead itself is written and audited by `ingestLead`, its first
 * reply due by the team's response time counted in opening hours (Lead.slaDueAt). "Call me back"
 * also books a CALL task for the lead's owner at the time they picked, and answers with a token
 * that lets them add a note, change the number or cancel (src/modules/enquiry). An organisation
 * that switched its website form off (Settings, Lead sources) takes nothing, as a read-only one.
 */
export async function submitWebsiteEnquiry(
  raw: unknown,
  opts: {
    clientKey: string;
    /** Whose form it is: the organisation's slug from the form's address (`/enquiry?org=<slug>`). */
    organisationSlug: string;
    /** The website script's visitor id, when the form was reached from a tracked site (E17-06). */
    visitor?: string;
    now?: Date;
    limiter?: RateLimiter;
    /** Signs a call request's token; the app's AUTH_SECRET by default. */
    secret?: string;
  },
): Promise<EnquiryResult> {
  const now = opts.now ?? new Date();
  const limit = (opts.limiter ?? enquiryLimiter).hit(opts.clientKey, now.getTime());
  if (!limit.ok) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: "You have sent a few already. Try again in a few minutes.",
    };
  }

  const parsed = enquirySchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "Check the highlighted fields.",
      fields: fieldErrors(parsed.error),
    };
  }
  const form = parsed.data;
  if (form.website) return { ok: true, receipt: decoyReceipt(form, now) };

  // The slug names the organisation; this lookup is on the platform client because there is no
  // tenant until it resolves. An unknown or suspended one has no form to send to. One that is
  // read-only after its trial (E12-11) takes no enquiries: the visitor is told so and nothing
  // is stored, rather than leads nobody can work on piling up unseen.
  const organisation = await platformDb.organisation.findUnique({
    where: { slug: opts.organisationSlug },
    select: { id: true, status: true, plan: true, trialEndsAt: true, paidUntil: true },
  });
  const access = organisation ? organisationAccess(organisation, new Date()) : "SUSPENDED";
  if (!organisation || access === "SUSPENDED") {
    return { ok: false, code: "NOT_FOUND", message: "This form is not available." };
  }
  if (access === "READ_ONLY") {
    return { ok: false, code: "FORBIDDEN", message: FORM_CLOSED_MESSAGE };
  }
  const settings = await enquirySettings(organisation.id);
  if (!settings.formOn) return { ok: false, code: "FORBIDDEN", message: FORM_CLOSED_MESSAGE };

  const { timeZone, responseMinutes, hours } = settings;
  const replyAt = replyBy(now, responseMinutes, hours, timeZone);
  const slot =
    form.path === "call" ? callSlot(form.when, now, responseMinutes, hours, timeZone) : null;
  if (form.path === "call" && !slot) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "Check the highlighted fields.",
      fields: { when: AFTERNOON_GONE },
    };
  }
  // A call they asked for later than the response time is when the reply is due.
  const due = slot && slot.dueAt > replyAt ? slot.dueAt : replyAt;
  const phone = form.phone ? enquiryPhone(form.phone) : null;
  const section = sectionOfGrade(form.grade)?.toLowerCase();
  const sector = section
    ? (settings.sectors.find((s) => !s.archived && s.name.toLowerCase() === section)?.key ?? null)
    : null;
  const consent = {
    given: form.consent,
    text: consentText(settings.words, settings.name),
    at: now.toISOString(),
  };

  const outcome = await ingestLead(
    {
      channel: "WEB_FORM",
      // A parent writing to a school, or anyone the page asks for no company, writes for
      // themselves: their name stands for the company, by the page's own rule for its words.
      company:
        form.company ??
        (nameStandsForCompany(settings.words, settings.serves) ? form.contactName : null),
      contactName: form.contactName,
      email: form.email ?? null,
      phone,
      message: form.message ?? null,
      note: enquiryLeadNote({ slot, grade: form.grade, timeZone }),
      replyBy: due,
      sector,
      raw: {
        form: "enquiry",
        reply: slot ? "CALL" : "EMAIL",
        contactName: form.contactName,
        company: form.company ?? null,
        email: form.email ?? null,
        phone,
        message: form.message ?? null,
        grade: form.grade ?? null,
        consent,
        replyBy: due.toISOString(),
        ...(slot ? { call: { ...slotView(slot), status: "REQUESTED" } } : {}),
      },
    },
    { actor: null, organisationId: organisation.id, now },
  );
  if (opts.visitor) {
    // Their earlier visits to the website now show on the lead. Loaded here: that module
    // reads leads through this one's filters.
    const { claimFromIntake } = await import("@/modules/sitevisits/mutations");
    await claimFromIntake(organisation.id, opts.visitor, outcome, now);
  }
  // A lead keeps the consent in its intake; a contact gets it on their record. Never for
  // someone on the do-not-contact list (they get no lead and no contact change).
  if (form.consent && outcome.kind === "EXISTING_CONTACT") {
    await withAudit(
      {
        actor: null,
        organisationId: organisation.id,
        entity: "Contact",
        entityId: outcome.contactId,
        action: "UPDATE",
        after: { consentMarketing: true, consentSource: "form:enquiry" },
      },
      () =>
        tenantDb(organisation.id).contact.update({
          where: { id: outcome.contactId },
          data: { consentMarketing: true, consentAt: now, consentSource: "form:enquiry" },
        }),
    );
  }
  if (slot && phone) {
    // Loaded here: booking the call goes through the tasks module, which reaches this one.
    const { bookCallback } = await import("@/modules/enquiry/mutations");
    const token = await bookCallback(
      organisation.id,
      outcome,
      { name: form.contactName, phone, slot, timeZone },
      { now, secret: opts.secret },
    );
    return {
      ok: true,
      receipt: { path: "call", slot: slotView(slot), phone, name: form.contactName, token },
    };
  }
  return {
    ok: true,
    receipt: { path: "email", replyBy: due.toISOString(), email: form.email ?? "" },
  };
}

/**
 * POST /api/v1/leads: another system (a website backend, a partner CRM) sends a lead with an API
 * key. The key's owner must be able to edit records; a rep's lead is theirs.
 */
export async function createLeadFromApi(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<IntakeOutcome> {
  assertCan(user, "records.edit");
  const input = parseInput(apiLeadSchema, raw);
  return ingestLead(
    {
      channel: input.channel,
      channelRef: input.externalId,
      company: input.company,
      contactName: input.contactName,
      email: input.email,
      phone: input.phone,
      sector: input.sector,
      message: input.message,
      source: input.source,
      raw: input,
    },
    { actor: user, now },
  );
}
