// publicpages module - writes (E21-12). Admins save pages (role -> zod -> withAudit). The public
// submit has no session: a rate limit per caller and a honeypot stand in for the role check, the
// organisation comes from the address, and the lead is written and audited by lead intake, which
// also honours the do-not-contact list.

import "server-only";

import { randomBytes } from "node:crypto";

import { PublicPageKind, type PublicPage } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { FORM_CLOSED_MESSAGE } from "@/lib/organisation-access";
import {
  getOrganisationLocale,
  organisationAccessFor,
  organisationIdForSlug,
  organisationIndustryRow,
} from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { getAdapter } from "@/modules/integrations/registry";
import type { RegistryDeps } from "@/modules/integrations/registry";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { createRateLimiter, type RateLimiter } from "@/modules/pipeline/intake/service";
import { hashToken } from "@/modules/quotes/token";

import { acceptFormDraftReply, buildFormDraftPrompt, templateFormDraft } from "./draft";
import { fieldsOf, slotsFor } from "./queries";
import { answersNote, answersSchema, personalThankYou } from "./service";
import {
  COMPANY_KEY,
  draftFormSchema,
  EMAIL_KEY,
  formDraftSchema,
  NAME_KEY,
  PHONE_KEY,
  savePageSchema,
  type FormDraft,
  type PublicResult,
} from "./types";

/** Creates or changes a form or booking page. ADMIN. */
export async function savePublicPage(user: SessionUser, raw: unknown): Promise<PublicPage> {
  assertCan(user, "admin.manage");
  const input = parseInput(savePageSchema, raw);
  const db = tenantDb(user.organisationId);
  const booking = input.kind === PublicPageKind.BOOKING;

  const before = input.id ? await db.publicPage.findFirst({ where: { id: input.id } }) : null;
  if (input.id && !before)
    throw new AppError("NOT_FOUND", "That page is gone. Reload and try again.");
  const clash = await db.publicPage.findFirst({
    where: { slug: input.slug, ...(input.id ? { id: { not: input.id } } : {}) },
    select: { id: true },
  });
  if (clash) {
    throw new AppError("VALIDATION", "Check the highlighted fields.", {
      slug: "Another page already uses this address.",
    });
  }
  if (booking) {
    const members = await db.membership.findMany({
      where: { active: true, userId: { in: input.ownerIds } },
      select: { userId: true },
    });
    if (members.length !== new Set(input.ownerIds).size) {
      throw new AppError("VALIDATION", "Check the highlighted fields.", {
        ownerIds: "Pick people in your organisation.",
      });
    }
  }

  return withAudit<PublicPage>(
    {
      actor: user,
      entity: "PublicPage",
      entityId: (p) => p.id,
      action: before ? "UPDATE" : "CREATE",
      before: before ?? undefined,
      after: (p: PublicPage) => p,
    },
    () =>
      db.$transaction(async (tx) => {
        let meetingTypeId = before?.meetingTypeId ?? null;
        if (booking) {
          const data = { userId: input.ownerIds[0]!, name: input.title, minutes: input.minutes! };
          if (meetingTypeId) await tx.meetingType.update({ where: { id: meetingTypeId }, data });
          else meetingTypeId = (await tx.meetingType.create({ data })).id;
        }
        const data = {
          kind: input.kind,
          slug: input.slug,
          title: input.title,
          intro: input.intro,
          fields: input.fields,
          consentText: input.consentText,
          thankYou: input.thankYou,
          active: input.active,
          minutes: booking ? input.minutes : null,
          ownerIds: booking ? input.ownerIds : [],
          weekdays: booking ? [...new Set(input.weekdays)].sort() : [],
          startMinute: booking ? input.startMinute : null,
          endMinute: booking ? input.endMinute : null,
          meetingTypeId,
        };
        return before
          ? tx.publicPage.update({ where: { id: before.id }, data })
          : tx.publicPage.create({ data });
      }),
  );
}

/** 5 sends per 10 minutes per caller and page; per process, in memory (as the enquiry form). */
const pageLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 });

const fail = (
  code: Exclude<PublicResult, { ok: true }>["code"],
  message: string,
): PublicResult => ({
  ok: false,
  code,
  message,
});

/**
 * Someone sends a public form or books a time (`/f/<org>/<slug>`). The answers become a lead
 * (merged into an open one from the same email or phone, or logged on an existing contact), with
 * the consent answer recorded. A booking also takes the slot, makes a Booking and a task for the
 * host at that time, and emails a confirmation, unless the person is on the do-not-contact list.
 */
export async function submitPublicPage(
  orgSlug: string,
  pageSlug: string,
  raw: {
    answers?: Record<string, unknown>;
    consent?: boolean;
    startsAt?: string;
    website?: string;
  },
  opts: {
    clientKey: string;
    /** The website script's visitor id, when the page was reached from a tracked site (E17-06). */
    visitor?: string;
    now?: Date;
    limiter?: RateLimiter;
    sendDeps?: Partial<RegistryDeps>;
  },
): Promise<PublicResult> {
  const now = opts.now ?? new Date();
  const hit = (opts.limiter ?? pageLimiter).hit(
    `${opts.clientKey}:${orgSlug}/${pageSlug}`,
    now.getTime(),
  );
  if (!hit.ok)
    return fail("RATE_LIMITED", "You have sent a few already. Try again in a few minutes.");

  const organisationId = await organisationIdForSlug(orgSlug);
  if (!organisationId) return fail("NOT_FOUND", "This page is not available.");
  const db = tenantDb(organisationId);
  const page = await db.publicPage.findFirst({
    where: { slug: pageSlug.toLowerCase(), active: true },
  });
  if (!page) return fail("NOT_FOUND", "This page is not available.");
  if ((await organisationAccessFor(organisationId, now)) !== "FULL") {
    return fail("FORBIDDEN", FORM_CLOSED_MESSAGE);
  }
  // A bot fills the hidden field: it gets the same thanks and nothing is stored.
  if (raw.website) return { ok: true, message: page.thankYou };

  const fields = fieldsOf(page.fields);
  const parsed = answersSchema(fields).safeParse(raw.answers ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message;
    return {
      ok: false,
      code: "VALIDATION",
      message: "Check the highlighted fields.",
      fields: errors,
    };
  }
  const answers = parsed.data as Record<string, unknown>;
  const text = (k: string) => (typeof answers[k] === "string" ? (answers[k] as string) : null);
  const consent = Boolean(page.consentText && raw.consent === true);

  const { timeZone } = await getOrganisationLocale(organisationId);
  let slot: { startsAt: Date; hostId: string } | null = null;
  if (page.kind === PublicPageKind.BOOKING) {
    const wanted = raw.startsAt ? new Date(raw.startsAt).getTime() : NaN;
    slot =
      (await slotsFor(db, page, now, timeZone)).find((s) => s.startsAt.getTime() === wanted) ??
      null;
    if (!slot) return fail("TAKEN", "That time has just gone. Pick another.");
  }

  const outcome = await ingestLead(
    {
      channel: "WEB_FORM",
      contactName: text(NAME_KEY),
      company: text(COMPANY_KEY),
      email: text(EMAIL_KEY),
      phone: text(PHONE_KEY),
      message: answersNote(page.title, fields, answers, [
        NAME_KEY,
        EMAIL_KEY,
        PHONE_KEY,
        COMPANY_KEY,
      ]),
      campaign: page.title,
      raw: {
        page: page.slug,
        answers,
        consent: page.consentText
          ? { given: consent, text: page.consentText, at: now.toISOString() }
          : null,
      },
    },
    { actor: null, organisationId, now },
  );
  const suppressed = outcome.kind === "SUPPRESSED";
  if (opts.visitor) {
    const { claimFromIntake } = await import("@/modules/sitevisits/mutations");
    await claimFromIntake(organisationId, opts.visitor, outcome, now);
  }
  const leadId = "leadId" in outcome ? outcome.leadId : null;
  const accountId = outcome.kind === "EXISTING_CONTACT" ? outcome.accountId : null;

  // Consent is recorded where the person now lives; never for someone on the do-not-contact list.
  if (consent && !suppressed && (leadId || outcome.kind === "EXISTING_CONTACT")) {
    await withAudit(
      {
        actor: null,
        organisationId,
        entity: leadId ? "Lead" : "Contact",
        entityId: leadId ?? (outcome.kind === "EXISTING_CONTACT" ? outcome.contactId : ""),
        action: "UPDATE",
        after: { consent: true, source: `form:${page.slug}` },
      },
      async () => {
        if (leadId) {
          await db.lead.update({ where: { id: leadId }, data: { lawfulBasis: "ASKED_US" } });
        } else if (outcome.kind === "EXISTING_CONTACT") {
          await db.contact.update({
            where: { id: outcome.contactId },
            data: { consentMarketing: true, consentAt: now, consentSource: `form:${page.slug}` },
          });
        }
      },
    );
  }

  let message = page.thankYou;
  if (slot) {
    const booked = await bookSlot(organisationId, page, slot, {
      name: text(NAME_KEY) ?? "Visitor",
      email: text(EMAIL_KEY),
      phone: text(PHONE_KEY),
      leadId,
      accountId,
    });
    if (!booked) return fail("TAKEN", "That time has just gone. Pick another.");
    const when = formatDateTime(slot.startsAt, { timeZone });
    message = `${page.thankYou} Booked for ${when}.`;
    const to = text(EMAIL_KEY);
    if (to && !suppressed) {
      const org = await organisationIndustryRow(organisationId);
      await getAdapter("email", { organisationId, ...opts.sendDeps }).send({
        to,
        subject: `Booked: ${page.title} on ${when}`,
        text: [
          `Hello ${text(NAME_KEY) ?? ""},`.replace(" ,", ","),
          "",
          `Your ${page.title} with ${org.name} is booked for ${when} (${timeZone}), ${page.minutes} minutes.`,
          "Reply to this email if you need to change it.",
        ].join("\n"),
      });
    }
  }
  // A form's thank-you goes to the person at once, personal (their name, the form, the business):
  // by SMS and by email, to whichever they gave. Sent even when the form has no thank-you text.
  if (page.kind === PublicPageKind.FORM && !suppressed) {
    const email = text(EMAIL_KEY);
    const phone = text(PHONE_KEY);
    const deps = { organisationId, ...opts.sendDeps };
    const org = await db.organisation.findFirst({
      where: { id: organisationId },
      select: { name: true },
    });
    const personal = personalThankYou(page.thankYou, {
      name: text(NAME_KEY),
      company: text(COMPANY_KEY),
      form: page.title,
      business: org?.name ?? "",
    });
    // Each send is best-effort and independent: the answer is already saved.
    await Promise.allSettled([
      email
        ? (async () =>
            getAdapter("email", deps).send({ to: email, subject: page.title, text: personal }))()
        : null,
      phone ? (async () => getAdapter("sms", deps).send(phone, personal))() : null,
    ]);
  }
  await db.publicPage.update({ where: { id: page.id }, data: { submissions: { increment: 1 } } });
  return { ok: true, message, ...(slot ? { startsAt: slot.startsAt.toISOString() } : {}) };
}

/** Takes the slot for the host, rechecked inside the transaction so two visitors can't share it. */
export async function bookSlot(
  organisationId: string,
  page: PublicPage,
  slot: { startsAt: Date; hostId: string },
  who: {
    name: string;
    email: string | null;
    phone: string | null;
    leadId: string | null;
    accountId: string | null;
  },
): Promise<boolean> {
  const db = tenantDb(organisationId);
  const endsAt = new Date(slot.startsAt.getTime() + page.minutes! * 60_000);
  return withAudit<boolean>(
    {
      actor: null,
      organisationId,
      entity: "Booking",
      entityId: () => page.id,
      action: "CREATE",
      after: () => ({ page: page.slug, startsAt: slot.startsAt, hostId: slot.hostId }),
    },
    () =>
      db.$transaction(async (tx) => {
        const clash = await tx.booking.findFirst({
          where: {
            hostId: slot.hostId,
            status: "CONFIRMED",
            startsAt: { lt: endsAt },
            endsAt: { gt: slot.startsAt },
          },
          select: { id: true },
        });
        if (clash || !page.meetingTypeId) return false;
        await tx.booking.create({
          data: {
            meetingTypeId: page.meetingTypeId,
            hostId: slot.hostId,
            startsAt: slot.startsAt,
            endsAt,
            name: who.name,
            email: who.email,
            phone: who.phone,
            leadId: who.leadId,
            manageTokenHash: hashToken(randomBytes(24).toString("base64url")),
          },
        });
        if (who.leadId || who.accountId) {
          await tx.task.create({
            data: {
              title: `${page.title} with ${who.name}`,
              kind: "MEETING",
              note: [who.email, who.phone].filter(Boolean).join(", ") || null,
              dueAt: slot.startsAt,
              ownerId: slot.hostId,
              leadId: who.leadId,
              accountId: who.leadId ? null : who.accountId,
            },
          });
        }
        return true;
      }),
  );
}

/** Brutus answers a form draft within this, or the template is used. */
export const FORM_DRAFT_TIMEOUT_MS = 20_000;

/**
 * Drafts a form from what the admin says it is for. ADMIN. Saves nothing: the draft fills the
 * editor and the admin saves it with the normal Save (role -> zod -> withAudit). Brutus on the
 * Growth plan and up; otherwise, or when Brutus is off, slow or sends something
 * `acceptFormDraftReply` refuses, the template for the purpose. Never throws for Brutus.
 */
export async function draftPublicPage(
  user: SessionUser,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<{ draft: FormDraft; source: "ai" | "template" }> {
  assertCan(user, "admin.manage");
  const { purpose } = parseInput(draftFormSchema, raw);
  const org = await organisationIndustryRow(user.organisationId);
  const prompt = buildFormDraftPrompt({ purpose, organisation: org?.name ?? "the organisation" });
  const fallback = templateFormDraft(purpose);
  const out = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "FORM_DRAFT",
      refId: `form:${purpose.slice(0, 60)}`,
      prompt,
      task: { kind: "structured", name: "lead-form", instructions: prompt },
      fallback: JSON.stringify(fallback),
      accept: acceptFormDraftReply,
    },
    { timeoutMs: FORM_DRAFT_TIMEOUT_MS, ...deps },
  );
  // The cache holds text this module wrote; check it again all the same.
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(out.text);
  } catch {
    parsed = null;
  }
  const draft = formDraftSchema.safeParse(parsed);
  if (out.template || !draft.success) return { draft: fallback, source: "template" };
  return { draft: draft.data, source: "ai" };
}
