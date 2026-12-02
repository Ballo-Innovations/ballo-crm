// pipeline module - lead intake (E9-09): the database side. Every channel calls `ingestLead`;
// the website form and the API have their own entry points below. The webhooks call it from
// src/modules/integrations (email: email-inbound/handler.ts, BalloAds: webhook-store.ts).

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { FORM_CLOSED_MESSAGE, organisationAccess } from "@/lib/organisation-access";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { assertCan } from "@/lib/rbac";
import { fieldErrors, parseInput } from "@/lib/validation";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { createNotification } from "@/modules/notifications/mutations";
import { leadAssigned } from "@/modules/notifications/service";

import {
  appendNote,
  buildLeadDraft,
  createRateLimiter,
  domainMatchesWebsite,
  emailDomain,
  isFreeMail,
  type RateLimiter,
} from "./service";
import {
  apiLeadSchema,
  CHANNEL_LABEL,
  enquirySchema,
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
};

const OPEN_STATUSES = ["NEW", "CONTACTED", "QUALIFIED"] as const;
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
} as const;

function rawJson(raw: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (raw === undefined || raw === null) return Prisma.DbNull;
  const text = JSON.stringify(raw);
  if (text === undefined) return Prisma.DbNull;
  if (text.length > RAW_MAX_CHARS) return { truncated: text.slice(0, RAW_MAX_CHARS) };
  return JSON.parse(text) as Prisma.InputJsonValue;
}

/** Ways to reach the same person: their email (any case) or phone. */
function samePerson(email: string | null, phone: string | null) {
  return [
    ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
    ...(phone ? [{ phone }] : []),
  ];
}

/**
 * Who should own a new lead: the rep whose API key sent it, else the owner of the account whose
 * website matches the sender's email domain, else nobody (the unassigned pool reps pick up from).
 */
async function ownerFor(
  db: TenantClient,
  email: string | null,
  actor: SessionUser | null,
): Promise<string | null> {
  if (actor?.role === "REP") return actor.id;
  const domain = email ? emailDomain(email) : null;
  if (!domain || isFreeMail(domain)) return null;
  const labels = domain.split(".");
  const suffixes = labels.slice(0, -1).map((_, i) => labels.slice(i).join("."));
  const candidates = await db.account.findMany({
    where: {
      OR: suffixes.map((s) => ({ website: { contains: s, mode: "insensitive" as const } })),
    },
    select: { ownerId: true, website: true },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  return candidates.find((a) => domainMatchesWebsite(domain, a.website))?.ownerId ?? null;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * One item from any channel, through one set of rules:
 * 1. Build the lead fields (buildLeadDraft); refuse it with no email or phone.
 * 2. The same channel reference seen before is a DUPLICATE (webhook retries).
 * 3. A sender who is already a contact gets an engagement event on their account, not a lead.
 * 4. A sender with an open lead gets the message added to that lead (MERGED).
 * 5. Otherwise a NEW lead, with an owner when one can be found. Every write is audited.
 */
export async function ingestLead(item: IntakeItem, ctx: IntakeContext): Promise<IntakeOutcome> {
  const now = ctx.now ?? new Date();
  const organisationId = ctx.actor?.organisationId ?? ctx.organisationId;
  if (!organisationId) throw new Error("A lead needs the organisation it is for.");
  const db = tenantDb(organisationId);
  const built = buildLeadDraft(item, now);
  if (!built.ok) return { kind: "REJECTED", reason: built.reason };
  const { draft } = built;
  const channelRef = item.channelRef?.trim() || null;

  if (channelRef) {
    const seen = await db.lead.findUnique({
      where: {
        organisationId_channel_channelRef: { organisationId, channel: item.channel, channelRef },
      },
      select: { id: true },
    });
    if (seen) return { kind: "DUPLICATE", leadId: seen.id };
  }

  const person = samePerson(draft.email, draft.phone);
  const contact = await db.contact.findFirst({
    where: { OR: person },
    select: { id: true, accountId: true },
    orderBy: { id: "asc" },
  });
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
              body: item.message?.trim().slice(0, 5000) || null,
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

  const open = await db.lead.findFirst({
    where: { status: { in: [...OPEN_STATUSES] }, OR: person },
    select: LEAD_AUDIT_FIELDS,
    orderBy: { createdAt: "asc" },
  });
  if (open) {
    const data = {
      notes: appendNote(open.notes, draft.notes),
      email: open.email ?? draft.email,
      phone: open.phone ?? draft.phone,
    };
    await withAudit(
      {
        actor: ctx.actor,
        organisationId,
        entity: "Lead",
        entityId: open.id,
        action: "UPDATE",
        before: open,
        after: (l: unknown) => l,
      },
      () => db.lead.update({ where: { id: open.id }, data, select: LEAD_AUDIT_FIELDS }),
    );
    return { kind: "MERGED", leadId: open.id };
  }

  const ownerId = await ownerFor(db, draft.email, ctx.actor);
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
            ...draft,
            source: item.source?.trim() || null,
            ownerId,
            channel: item.channel,
            channelRef,
            intake: rawJson(item.raw),
          },
          select: LEAD_AUDIT_FIELDS,
        }),
    );
    await createNotification(
      organisationId,
      leadAssigned({ id: lead.id, company: draft.company, ownerId }, item.channel),
      ctx.actor?.id,
    );
    return { kind: "CREATED", leadId: lead.id };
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
}

/** 5 enquiries per 10 minutes per caller; per process, in memory (as the webhooks). */
const enquiryLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 });

/**
 * An organisation's public website form (`/enquiry?org=<slug>`; plain `/enquiry` is BalloCRM's own
 * sales form). No sign-in, so instead of a role check it has a rate
 * limit per caller and a honeypot field; a filled honeypot gets the same "thanks" as a person,
 * so a bot learns nothing. The lead itself is written and audited by `ingestLead`.
 */
export async function submitWebsiteEnquiry(
  raw: unknown,
  opts: {
    clientKey: string;
    /** Whose form it is: the organisation's slug from the form's address (`/enquiry?org=<slug>`). */
    organisationSlug: string;
    now?: Date;
    limiter?: RateLimiter;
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
  if (form.website) return { ok: true };

  // The slug names the organisation; this lookup is on the platform client because there is no
  // tenant until it resolves. An unknown or suspended one has no form to send to. One that is
  // read-only after its trial (E12-11) takes no enquiries: the visitor is told so and nothing
  // is stored, rather than leads nobody can work on piling up unseen.
  const organisation = await platformDb.organisation.findUnique({
    where: { slug: opts.organisationSlug },
    select: { id: true, status: true, plan: true, trialEndsAt: true },
  });
  const access = organisation ? organisationAccess(organisation, new Date()) : "SUSPENDED";
  if (!organisation || access === "SUSPENDED") {
    return { ok: false, code: "NOT_FOUND", message: "This form is not available." };
  }
  if (access === "READ_ONLY") {
    return { ok: false, code: "FORBIDDEN", message: FORM_CLOSED_MESSAGE };
  }

  await ingestLead(
    {
      channel: "WEB_FORM",
      company: form.company,
      contactName: form.contactName,
      email: form.email,
      phone: form.phone,
      message: form.message,
      raw: {
        company: form.company,
        contactName: form.contactName,
        email: form.email,
        phone: form.phone ?? null,
        message: form.message ?? null,
      },
    },
    { actor: null, organisationId: organisation.id, now },
  );
  return { ok: true };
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
