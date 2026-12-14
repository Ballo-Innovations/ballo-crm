// sitevisits module - writes (E17-06). The public page-view endpoint, tying a visitor to the
// lead or contact they turn out to be, the organisation's tracking settings, and the nightly
// clean-up. The endpoint has no sign-in: the site key names the organisation, and from there
// every read and write goes through tenantDb for that one organisation (ADR-005). No IP
// address is stored; the caller's address is only a key in the in-memory rate limiter.

import "server-only";

import { randomBytes } from "node:crypto";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { organisationAccess } from "@/lib/organisation-access";
import { assertRole } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createRateLimiter, type RateLimiter } from "@/modules/integrations/email-inbound/service";
import { createNotification } from "@/modules/notifications/mutations";
import { findSuppression } from "@/modules/privacy/store";

import {
  TITLE_MAX,
  cleanPath,
  cleanPattern,
  isHighIntent,
  isVisitorKey,
  pageViewSchema,
  referrerHost,
  shouldAlert,
  visitCutoff,
} from "./service";
import { siteTrackingSchema, type TrackResult } from "./types";

/** 120 page views a minute per caller, and 3,000 a minute per site key. Per process. */
const callerLimiter = createRateLimiter({ limit: 120, windowMs: 60_000 });
const siteLimiter = createRateLimiter({ limit: 3_000, windowMs: 60_000 });

type Person = { leadId: string } | { contactId: string };

/** Whether the person is on the do-not-contact list: tracking is off for them. */
async function onDoNotContact(db: TenantClient, person: Person): Promise<boolean> {
  const row =
    "leadId" in person
      ? await db.lead.findFirst({
          where: { id: person.leadId },
          select: { email: true, phone: true },
        })
      : await db.contact.findFirst({
          where: { id: person.contactId },
          select: { email: true, phone: true },
        });
  return row ? (await findSuppression(db, row)) !== null : false;
}

/** Who should hear of this person coming back, and what to call them. */
async function ownerOf(db: TenantClient, person: Person) {
  if ("leadId" in person) {
    const lead = await db.lead.findFirst({
      where: { id: person.leadId },
      select: { ownerId: true, company: true, contactName: true },
    });
    return lead
      ? {
          ownerId: lead.ownerId,
          name: lead.contactName || lead.company,
          href: `/leads?open=${person.leadId}`,
        }
      : null;
  }
  const contact = await db.contact.findFirst({
    where: { id: person.contactId },
    select: {
      firstName: true,
      lastName: true,
      accountId: true,
      account: { select: { ownerId: true } },
    },
  });
  return contact
    ? {
        ownerId: contact.account.ownerId,
        name: `${contact.firstName} ${contact.lastName}`.trim(),
        href: `/accounts?open=${contact.accountId}`,
      }
    : null;
}

/**
 * One page view from the script on an organisation's website. A wrong key, a switched-off
 * site and Do Not Track all answer the same quiet way, so the script never breaks a page. A
 * view by someone on the do-not-contact list is not stored. Never throws.
 */
export async function recordPageView(
  raw: unknown,
  opts: {
    clientKey: string;
    /** The request said Do Not Track (or Global Privacy Control). */
    doNotTrack: boolean;
    now?: Date;
    limiters?: { caller: RateLimiter; site: RateLimiter };
  },
): Promise<TrackResult> {
  const now = opts.now ?? new Date();
  const parsed = pageViewSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "INVALID" };
  const input = parsed.data;
  const path = cleanPath(input.p);
  if (!path) return { ok: false, code: "INVALID" };
  const limiters = opts.limiters ?? { caller: callerLimiter, site: siteLimiter };
  for (const hit of [
    limiters.caller.hit(`${opts.clientKey}:${input.k}`, now.getTime()),
    limiters.site.hit(input.k, now.getTime()),
  ]) {
    if (!hit.ok) {
      return { ok: false, code: "RATE_LIMITED", retryAfterSeconds: hit.retryAfterSeconds };
    }
  }
  try {
    // The key names the organisation: there is no tenant until this resolves.
    const org = await platformDb.organisation.findUnique({
      where: { siteKey: input.k },
      select: {
        id: true,
        siteTracking: true,
        siteHighIntent: true,
        status: true,
        plan: true,
        trialEndsAt: true,
        paidUntil: true,
      },
    });
    if (!org) return { ok: false, code: "UNKNOWN_KEY" };
    if (!org.siteTracking || organisationAccess(org, now) !== "FULL" || opts.doNotTrack) {
      return { ok: true, stored: false };
    }
    const db = tenantDb(org.id);
    const before = await db.webVisitor.findFirst({
      where: { cookieId: input.v },
      select: { id: true, leadId: true, contactId: true, lastSeenAt: true, lastAlertAt: true },
    });
    // A tracked link names who this is, when the link belongs to a lead or contact here.
    let person: Person | null = before?.leadId
      ? { leadId: before.leadId }
      : before?.contactId
        ? { contactId: before.contactId }
        : null;
    if (!person && input.ref) {
      const link = await db.trackedLink.findFirst({
        where: { code: input.ref },
        select: { leadId: true, contactId: true },
      });
      person = link?.leadId
        ? { leadId: link.leadId }
        : link?.contactId
          ? { contactId: link.contactId }
          : null;
    }
    if (person && (await onDoNotContact(db, person))) return { ok: true, stored: false };

    const highIntent = isHighIntent(path, org.siteHighIntent);
    const visitor = before
      ? await db.webVisitor.update({
          where: { id: before.id },
          data: { lastSeenAt: now, ...(person ?? {}) },
          select: { id: true },
        })
      : await db.webVisitor.create({
          data: { cookieId: input.v, firstSeenAt: now, lastSeenAt: now, ...(person ?? {}) },
          select: { id: true },
        });
    await db.webVisit.create({
      data: {
        visitorId: visitor.id,
        page: path,
        title: input.t?.trim().slice(0, TITLE_MAX) || null,
        referrer: referrerHost(input.r, input.h ?? null),
        highIntent,
        at: now,
      },
    });
    if (
      person &&
      shouldAlert({
        known: true,
        highIntent,
        previousSeenAt: before?.lastSeenAt ?? null,
        lastAlertAt: before?.lastAlertAt ?? null,
        now,
      })
    ) {
      const who = await ownerOf(db, person);
      if (who?.ownerId) {
        await createNotification(
          org.id,
          {
            userId: who.ownerId,
            kind: "INSIGHT",
            title: `${who.name} is back on your website`,
            body: `They opened ${path}, a page you marked as showing intent.`,
            href: who.href,
          },
          null,
        );
      }
      await db.webVisitor.update({
        where: { id: visitor.id },
        data: { lastAlertAt: now },
        select: { id: true },
      });
    }
    return { ok: true, stored: true };
  } catch (err) {
    process.stderr.write(`[sitevisits] ${String(err)}\n`);
    return { ok: true, stored: false };
  }
}

/**
 * Ties a visitor to the lead or contact they turned out to be: they sent the enquiry form or a
 * booking page with the script's id on the link. Their earlier anonymous visits now show on
 * that record. Someone on the do-not-contact list is not tied. Never throws.
 */
export async function claimVisitor(
  organisationId: string,
  visitorKey: unknown,
  person: Person,
  now: Date = new Date(),
): Promise<boolean> {
  if (!isVisitorKey(visitorKey)) return false;
  try {
    const db = tenantDb(organisationId);
    if (await onDoNotContact(db, person)) return false;
    const visitor = await db.webVisitor.findFirst({
      where: { cookieId: visitorKey },
      select: { id: true, leadId: true, contactId: true },
    });
    // A browser already tied to someone stays theirs: a shared computer does not move history.
    if (visitor?.leadId || visitor?.contactId) return false;
    if (visitor) {
      await db.webVisitor.update({
        where: { id: visitor.id },
        data: person,
        select: { id: true },
      });
    } else {
      await db.webVisitor.create({
        data: { cookieId: visitorKey, firstSeenAt: now, lastSeenAt: now, ...person },
        select: { id: true },
      });
    }
    return true;
  } catch (err) {
    process.stderr.write(`[sitevisits] claim: ${String(err)}\n`);
    return false;
  }
}

/** After a public form went through intake: ties the visitor to whoever the form made or found. */
export async function claimFromIntake(
  organisationId: string,
  visitorKey: unknown,
  outcome: { kind: string; leadId?: string; contactId?: string },
  now: Date = new Date(),
): Promise<boolean> {
  if (outcome.kind === "SUPPRESSED" || outcome.kind === "REJECTED") return false;
  const person = outcome.leadId
    ? { leadId: outcome.leadId }
    : outcome.contactId
      ? { contactId: outcome.contactId }
      : null;
  return person ? claimVisitor(organisationId, visitorKey, person, now) : false;
}

/** Switches tracking on or off and sets the banner and the high-intent pages. Admins. */
export async function saveSiteTracking(user: SessionUser, raw: unknown) {
  assertRole(user, ["ADMIN"]);
  const input = parseInput(siteTrackingSchema, raw);
  const highIntent = [
    ...new Set(input.highIntent.flatMap((p) => (p ? [cleanPattern(p)] : [])).filter(Boolean)),
  ] as string[];
  const before = await platformDb.organisation.findUniqueOrThrow({
    where: { id: user.organisationId },
    select: { siteKey: true, siteTracking: true, siteConsentBanner: true, siteHighIntent: true },
  });
  // The key is made once, the first time tracking is switched on, and kept after that so a
  // snippet already on the website goes on working.
  const siteKey =
    before.siteKey ?? (input.enabled ? `bs_${randomBytes(18).toString("base64url")}` : null);
  const data = {
    siteKey,
    siteTracking: input.enabled,
    siteConsentBanner: input.consentBanner,
    siteHighIntent: highIntent,
  };
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: { ...before, siteKey: before.siteKey ? "set" : null },
      after: { ...data, siteKey: siteKey ? "set" : null },
    },
    () =>
      platformDb.organisation.update({
        where: { id: user.organisationId },
        data,
        select: { id: true },
      }),
  );
  return { enabled: input.enabled, consentBanner: input.consentBanner, highIntent, siteKey };
}

/** The nightly clean-up: views past the retention period, then visitors left with none. */
export async function purgeOldVisits(organisationId: string, now: Date = new Date()) {
  const db = tenantDb(organisationId);
  const views = await db.webVisit.deleteMany({ where: { at: { lt: visitCutoff(now) } } });
  const visitors = await db.webVisitor.deleteMany({
    where: { lastSeenAt: { lt: visitCutoff(now) }, visits: { none: {} } },
  });
  return { views: views.count, visitors: visitors.count };
}
