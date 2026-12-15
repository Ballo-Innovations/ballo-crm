// leadalerts module - writes (E13-48). Tells a lead's owner in the bell and by email, sends the
// quarter-hour batches and the managers' 08:00 digest, and keeps each person's own choices.
// An email that fails is logged on the alert and by the email adapter; it never stops a lead
// being saved, and nothing here throws to its caller. Everything goes through tenantDb for one
// organisation (ADR-005).

import "server-only";

import { Grade } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { postChatAlert } from "@/modules/connectors/mutations";
import { getAdapter, type RegistryDeps } from "@/modules/integrations/registry";
import { createNotification } from "@/modules/notifications/mutations";

import {
  FIRST_RESPONSE_HOURS,
  alertEmail,
  digestDue,
  digestEmail,
  digestIsEmpty,
  digestRecipients,
  dueBatches,
  localClock,
  planAlert,
  type AlertLead,
  type AlertReason,
  type DigestFacts,
  type Email,
} from "./service";
import { preferencesSchema } from "./types";

export const DIGEST_JOB = "lead-digest";

export type AlertDeps = {
  /** Tests fake the email adapter's HTTP side; nothing else should. */
  registry?: Partial<RegistryDeps>;
  /** The app's public address, for the links. Defaults to NEXTAUTH_URL. */
  baseUrl?: string;
};

function baseUrlOf(deps: AlertDeps): string {
  const base = deps.baseUrl ?? getEnv().NEXTAUTH_URL ?? "";
  return base.replace(/\/+$/, "");
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

/** Sends one email through the adapter. False, with the reason, when it did not go. */
async function send(
  organisationId: string,
  to: string,
  email: Email,
  deps: AlertDeps,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const res = await getAdapter("email", { ...deps.registry, organisationId }).send({
      to,
      subject: email.subject,
      text: email.text,
    });
    return res.ok ? { ok: true } : { ok: false, reason: String(res.error?.message ?? res.error) };
  } catch (err) {
    return { ok: false, reason: String(err) };
  }
}

/** The member's choices and address, when they are still an active member here. */
async function recipient(db: TenantClient, userId: string) {
  return db.membership.findFirst({
    where: { userId, active: true },
    select: { leadAlertEmail: true, user: { select: { name: true, email: true } } },
  });
}

export type AlertOutcome =
  | { alerted: false; reason: "NO_OWNER" | "OWN_ACTION" | "NO_LEAD" | "ERROR" }
  | { alerted: true; userId: string; email: "sent" | "queued" | "off" | "failed" };

/**
 * A lead was created NEW, assigned, or written on by its customer: tell its owner. The bell
 * gets a row when `bell` says the caller has not written one. The email goes at once for a
 * GOLD lead or a message, and otherwise waits for the quarter-hour's batch; a person who has
 * turned email alerts off gets the bell only. Never throws.
 */
export async function alertLeadOwner(
  organisationId: string,
  event: {
    leadId: string;
    reason: AlertReason;
    actorId: string | null;
    /** Write the bell row here (the caller has not). */
    bell: boolean;
  },
  deps: AlertDeps = {},
  now: Date = new Date(),
): Promise<AlertOutcome> {
  try {
    const db = tenantDb(organisationId);
    const lead = await db.lead.findFirst({
      where: { id: event.leadId },
      select: { id: true, company: true, contactName: true, grade: true, ownerId: true },
    });
    if (!lead) return { alerted: false, reason: "NO_LEAD" };
    // E18-06: a new GOLD lead goes to the team's chat channel, with or without an owner.
    if (event.reason === "NEW" && lead.grade === Grade.GOLD) {
      await postChatAlert(organisationId, { type: "lead.gold", leadId: lead.id });
    }
    const plan = planAlert({ reason: event.reason, lead, actorId: event.actorId });
    if (!plan) {
      return { alerted: false, reason: lead.ownerId ? "OWN_ACTION" : "NO_OWNER" };
    }
    if (event.bell) {
      await createNotification(
        organisationId,
        {
          userId: plan.userId,
          kind: event.reason === "MESSAGE" ? "MESSAGE_RECEIVED" : "LEAD_ASSIGNED",
          title:
            event.reason === "MESSAGE"
              ? `New message: ${lead.company}`
              : `New lead: ${lead.company}`,
          body:
            event.reason === "MESSAGE"
              ? `${lead.contactName || "The customer"} wrote on a lead of yours.`
              : "It was given to you.",
          href: `/leads?open=${lead.id}`,
        },
        event.actorId,
      );
    }
    const member = await recipient(db, plan.userId);
    if (!member?.leadAlertEmail || !member.user.email) {
      return { alerted: true, userId: plan.userId, email: "off" };
    }
    if (!plan.urgent) {
      await db.leadAlert.create({
        data: { userId: plan.userId, leadId: lead.id, reason: event.reason, createdAt: now },
      });
      return { alerted: true, userId: plan.userId, email: "queued" };
    }
    const org = await db.organisation.findUnique({
      where: { id: organisationId },
      select: { name: true },
    });
    const alert: AlertLead = { ...lead, reason: event.reason };
    const sent = await send(
      organisationId,
      member.user.email,
      alertEmail(
        { firstName: firstName(member.user.name), organisation: org?.name ?? "", leads: [alert] },
        baseUrlOf(deps),
      ),
      deps,
    );
    await db.leadAlert.create({
      data: {
        userId: plan.userId,
        leadId: lead.id,
        reason: event.reason,
        urgent: true,
        createdAt: now,
        sentAt: now,
        failure: sent.ok ? null : sent.reason.slice(0, 300),
      },
    });
    return { alerted: true, userId: plan.userId, email: sent.ok ? "sent" : "failed" };
  } catch (err) {
    process.stderr.write(`[leadalerts] ${event.leadId}: ${String(err)}\n`);
    return { alerted: false, reason: "ERROR" };
  }
}

/**
 * Sends the batches whose quarter-hour has ended: one email per person with every lead queued
 * for them. An alert is closed whether its email went or not, with the reason when it did not,
 * so a broken address is not retried for ever. Returns how many emails went. Never throws.
 */
export async function sendDueAlertBatches(
  organisationId: string,
  now: Date = new Date(),
  deps: AlertDeps = {},
): Promise<number> {
  try {
    const db = tenantDb(organisationId);
    const queued = await db.leadAlert.findMany({
      where: { sentAt: null },
      orderBy: { createdAt: "asc" },
      take: 2000,
      select: { id: true, userId: true, leadId: true, reason: true, createdAt: true },
    });
    const batches = dueBatches(
      queued.map((q) => ({ ...q, reason: q.reason as AlertReason })),
      now,
    );
    if (batches.length === 0) return 0;
    const org = await db.organisation.findUnique({
      where: { id: organisationId },
      select: { name: true },
    });
    let emails = 0;
    for (const batch of batches) {
      const close = (failure: string | null) =>
        db.leadAlert.updateMany({
          where: { id: { in: batch.alertIds } },
          data: { sentAt: now, failure },
        });
      const member = await recipient(db, batch.userId);
      if (!member?.leadAlertEmail || !member.user.email) {
        await close("alerts off");
        continue;
      }
      const leads = await db.lead.findMany({
        where: { id: { in: batch.leads.map((l) => l.leadId) }, ownerId: batch.userId },
        select: { id: true, company: true, contactName: true, grade: true },
      });
      const reasonOf = new Map(batch.leads.map((l) => [l.leadId, l.reason]));
      const lines: AlertLead[] = leads.map((l) => ({ ...l, reason: reasonOf.get(l.id) ?? "NEW" }));
      if (lines.length === 0) {
        // Every lead was given to someone else in the meantime.
        await close("no longer theirs");
        continue;
      }
      const sent = await send(
        organisationId,
        member.user.email,
        alertEmail(
          { firstName: firstName(member.user.name), organisation: org?.name ?? "", leads: lines },
          baseUrlOf(deps),
        ),
        deps,
      );
      await close(sent.ok ? null : sent.reason.slice(0, 300));
      if (sent.ok) emails += 1;
    }
    return emails;
  } catch (err) {
    process.stderr.write(`[leadalerts] batch for ${organisationId}: ${String(err)}\n`);
    return 0;
  }
}

/** What the digest reports, for one organisation. */
export async function digestFacts(db: TenantClient, now: Date): Promise<DigestFacts> {
  const cutoff = new Date(now.getTime() - FIRST_RESPONSE_HOURS * 3_600_000);
  const [suggested, overdue, failed] = await Promise.all([
    db.lead.count({ where: { status: "SUGGESTED" } }),
    db.lead.findMany({
      where: { status: "NEW", firstTouchAt: null, createdAt: { lte: cutoff } },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: { company: true, createdAt: true, ownerId: true },
    }),
    db.leadSource.findMany({
      where: { enabled: true, lastStatus: "FAILED" },
      orderBy: { key: "asc" },
      select: { key: true },
    }),
  ]);
  const ownerIds = [...new Set(overdue.flatMap((l) => (l.ownerId ? [l.ownerId] : [])))];
  const owners = ownerIds.length
    ? await db.membership.findMany({
        where: { userId: { in: ownerIds } },
        select: { userId: true, user: { select: { name: true } } },
      })
    : [];
  const nameOf = new Map(owners.map((m) => [m.userId, m.user.name]));
  return {
    suggested,
    overdue: overdue.map((l) => ({
      company: l.company,
      ownerName: (l.ownerId && nameOf.get(l.ownerId)) || null,
      hours: Math.floor((now.getTime() - l.createdAt.getTime()) / 3_600_000),
    })),
    failedSources: failed.map((s) => s.key),
  };
}

/** The local day the digest last went for, from its audit rows. */
async function lastDigestDay(db: TenantClient): Promise<string | null> {
  const row = await db.auditLog.findFirst({
    where: { entity: "Job", entityId: DIGEST_JOB },
    orderBy: { at: "desc" },
    select: { after: true },
  });
  const after = row?.after as { day?: unknown } | null | undefined;
  return typeof after?.day === "string" ? after.day : null;
}

export type DigestResult = { sent: number; day: string } | { sent: 0; skipped: "not due" };

/**
 * The managers' daily digest: at 08:00 organisation time, once a day, to every active manager
 * and admin who has not turned it off: suggested leads waiting, overdue first responses and
 * sources that failed. A morning with nothing to report sends nothing, and still counts as the
 * day's run. Never throws.
 */
export async function sendDueDigest(
  organisationId: string,
  now: Date = new Date(),
  deps: AlertDeps = {},
): Promise<DigestResult> {
  try {
    const db = tenantDb(organisationId);
    const { timeZone } = await getOrganisationLocale(organisationId);
    if (!digestDue(now, timeZone, await lastDigestDay(db))) return { sent: 0, skipped: "not due" };
    const day = localClock(now, timeZone).day;
    return await withAudit<DigestResult>(
      {
        actor: null,
        organisationId,
        entity: "Job",
        entityId: DIGEST_JOB,
        action: "UPDATE",
        after: (r: DigestResult) => ({ ...r, day }),
      },
      async () => {
        const facts = await digestFacts(db, now);
        if (digestIsEmpty(facts)) return { sent: 0, day };
        const [org, members] = await Promise.all([
          db.organisation.findUnique({ where: { id: organisationId }, select: { name: true } }),
          db.membership.findMany({
            select: {
              role: true,
              active: true,
              leadDigest: true,
              user: { select: { name: true, email: true } },
            },
          }),
        ]);
        let sent = 0;
        for (const m of digestRecipients(members)) {
          if (!m.user.email) continue;
          const out = await send(
            organisationId,
            m.user.email,
            digestEmail(
              { firstName: firstName(m.user.name), organisation: org?.name ?? "", facts },
              baseUrlOf(deps),
            ),
            deps,
          );
          if (out.ok) sent += 1;
        }
        return { sent, day };
      },
    );
  } catch (err) {
    process.stderr.write(`[leadalerts] digest for ${organisationId}: ${String(err)}\n`);
    return { sent: 0, skipped: "not due" };
  }
}

/** A person's own choices: email alerts for their leads, and the digest. Audited. */
export async function saveAlertPreferences(user: SessionUser, raw: unknown) {
  const input = parseInput(preferencesSchema, raw);
  const db = tenantDb(user.organisationId);
  const member = await db.membership.findFirst({
    where: { userId: user.id },
    select: { id: true, leadAlertEmail: true, leadDigest: true },
  });
  if (!member) throw new AppError("NOT_FOUND", "Your membership isn't available.");
  await withAudit(
    {
      actor: user,
      entity: "Membership",
      entityId: member.id,
      action: "UPDATE",
      before: { leadAlertEmail: member.leadAlertEmail, leadDigest: member.leadDigest },
      after: input,
    },
    () => db.membership.update({ where: { id: member.id }, data: input, select: { id: true } }),
  );
  return input;
}
