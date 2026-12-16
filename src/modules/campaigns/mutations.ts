// campaigns module - writes. A campaign is a message on one channel to picked contacts or leads:
// each person is checked against the guardrails (consent, open case, sequence, frequency cap),
// gets the text personalised, and is sent through the messages module so the message lands on
// their timeline or lead conversation like any other. Big sends wait for a second person's
// approval; quiet hours, the daily limit and a chosen time move sends later, and the comms tick
// (scheduler.ts) sends what is due.

import "server-only";

import {
  CampaignSendStatus,
  CampaignStatus,
  EnrolmentStatus,
  LeadStatus,
  Role,
  SendTimeMode,
  TemplateChannel,
  type Prisma,
} from "@prisma/client";

import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertOrganisationWritable } from "@/lib/organisation";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { normalizePhone } from "@/modules/accounts/phone";
import { getAdapter } from "@/modules/integrations/registry";
import { sendMessage, sendToLead, type MessageDeps } from "@/modules/messages/mutations";
import { BULK_MAX } from "@/modules/messages/types";
import { materialLinkForContact } from "@/modules/materials/mutations";
import { leadReadFilter } from "@/modules/pipeline/queries";

import { createTask } from "@/modules/tasks/mutations";

import { campaignAudience } from "./queries";
import { commsSettings } from "./settings";
import { addWorkingDays, enrolInSequence } from "./sequences";
import {
  aggregateSendTimes,
  bestHour,
  isSilentLead,
  CONSENT_PLAYS,
  firstNameOf,
  holdReason,
  localClock,
  inQuietHours,
  nextSendSlot,
  personalise,
  playOf,
  STOPPED_REASON,
  UNDO_STOP_MINUTES,
  variantFor,
  type CampaignChannel,
  type CampaignKey,
  type CommsSettings,
  type MergeValues,
} from "./service";
import {
  campaignRefSchema,
  followUpMessageSchema,
  followUpSequenceSchema,
  launchSchema,
  testSendSchema,
  type LaunchOutcome,
} from "./types";

export { commsSettings };

const DAY = 86_400_000;
const APPROVERS: readonly Role[] = [Role.ADMIN, Role.MANAGER];

export const TEMPLATE_CHANNEL: Record<CampaignChannel, TemplateChannel> = {
  sms: TemplateChannel.SMS,
  email: TemplateChannel.EMAIL,
  whatsapp: TemplateChannel.WHATSAPP,
};
export const CHANNEL_OF: Record<TemplateChannel, CampaignChannel> = {
  SMS: "sms",
  EMAIL: "email",
  WHATSAPP: "whatsapp",
};

type Person = {
  id: string;
  name: string;
  address: string | null;
  fields: MergeValues;
  hold: string | null;
};

/**
 * The picked people as the user may see them, each with their address on the channel, their
 * personal fields and, when they are held back, why.
 */
async function loadPeople(
  user: SessionUser,
  input: { audience: string; channel: CampaignChannel; ids: string[]; playKey: CampaignKey | null },
  settings: CommsSettings,
  now: Date,
  ownIds?: ReadonlySet<string>,
): Promise<Person[]> {
  const db = tenantDb(user.organisationId);
  const ids = [...new Set(input.ids)];
  const addressOf = (p: { phone: string | null; email: string | null }) =>
    (input.channel === "email" ? p.email : p.phone)?.trim() || null;
  const playFields = new Map<string, MergeValues>();
  if (input.playKey) {
    for (const m of await campaignAudience(user, input.playKey, input.channel, now))
      playFields.set(m.id, m.fields);
  }
  const lastSends = await db.campaignSend.findMany({
    where: {
      sentAt: { gte: new Date(+now - settings.capDays * DAY) },
      ...(input.audience === "leads" ? { leadId: { in: ids } } : { contactId: { in: ids } }),
    },
    orderBy: { sentAt: "desc" },
    select: { contactId: true, leadId: true, sentAt: true },
  });
  const last = new Map<string, Date>();
  for (const s of lastSends) {
    const k = s.contactId ?? s.leadId;
    if (k && s.sentAt && !last.has(k)) last.set(k, s.sentAt);
  }
  const enrolled = new Set(
    (
      await db.sequenceEnrolment.findMany({
        where: {
          status: EnrolmentStatus.ACTIVE,
          ...(input.audience === "leads" ? { leadId: { in: ids } } : { contactId: { in: ids } }),
        },
        select: { contactId: true, leadId: true },
      })
    ).map((e) => e.contactId ?? e.leadId ?? ""),
  );
  const sender = user.name?.trim() || "";
  const base = (name: string, company: string): MergeValues => ({
    contact_first_name: firstNameOf(name),
    company,
    ...(sender ? { sender_name: sender, owner_name: sender } : {}),
  });
  const needsConsent = input.playKey ? CONSENT_PLAYS.has(input.playKey) : false;

  if (input.audience === "leads") {
    const leads = await db.lead.findMany({
      where: { AND: [await leadReadFilter(user), { id: { in: ids } }] },
      select: { id: true, contactName: true, company: true, phone: true, email: true },
    });
    return leads.map((l) => ({
      id: l.id,
      name: l.contactName,
      address: addressOf(l),
      fields: { ...base(l.contactName, l.company), ...playFields.get(l.id) },
      hold: holdReason(
        {
          lastCampaignAt: last.get(l.id) ?? null,
          inSequence: enrolled.has(l.id),
          openCase: false,
          needsConsent: false,
          consent: true,
        },
        settings.capDays,
        now,
      ),
    }));
  }

  const contacts = await db.contact.findMany({
    where: { id: { in: ids }, account: accountReadFilter(user) },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      phone: true,
      email: true,
      account: {
        select: {
          id: true,
          name: true,
          lifecycle: true,
          consentMarketing: true,
          _count: { select: { supportCases: { where: { status: { not: "RESOLVED" } } } } },
        },
      },
    },
  });
  return contacts.map((c) => {
    const name = `${c.firstName} ${c.lastName}`.trim();
    const notCustomer = c.account.lifecycle === "PROSPECT" || c.account.lifecycle === "CHURNED";
    return {
      id: c.id,
      name,
      address: addressOf(c),
      fields: { ...base(name, c.account.name), ...playFields.get(c.id) },
      hold: holdReason(
        {
          lastCampaignAt: last.get(c.id) ?? null,
          inSequence: enrolled.has(c.id),
          openCase: c.account._count.supportCases > 0,
          ownMessage: ownIds?.has(c.id) ?? false,
          needsConsent: needsConsent && notCustomer,
          consent: c.account.consentMarketing,
        },
        settings.capDays,
        now,
      ),
    };
  });
}

async function bestHourFor(organisationId: string, channel: CampaignChannel): Promise<number> {
  const stats = await tenantDb(organisationId).sendTimeStat.findMany({
    where: { channel: TEMPLATE_CHANNEL[channel] },
    select: { weekday: true, hour: true, sent: true, replied: true },
  });
  return bestHour(stats);
}

/**
 * Creates the campaign and sends it now, or schedules it: quiet hours and weekends move a "now"
 * to the next working hour, "best time" picks the hour people answer most, and a send to more
 * people than the organisation's limit waits for a manager or admin to approve it.
 */
export async function launchCampaign(
  user: SessionUser,
  raw: unknown,
  deps: MessageDeps = {},
  now: Date = new Date(),
): Promise<LaunchOutcome> {
  assertCan(user, "engagement.log");
  const input = parseInput(launchSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const settings = await commsSettings(user.organisationId);
  const people = await loadPeople(user, input, settings, now, new Set(input.own.map((o) => o.id)));
  if (people.length === 0) throw new AppError("NOT_FOUND", "None of those people are available.");

  let scheduledAt: Date;
  if (input.sendTime === SendTimeMode.SCHEDULED && input.scheduledAt) {
    scheduledAt = nextSendSlot(input.scheduledAt < now ? now : input.scheduledAt, settings);
  } else if (input.sendTime === SendTimeMode.BEST_TIME) {
    scheduledAt = nextSendSlot(now, settings, {
      hour: await bestHourFor(user.organisationId, input.channel),
    });
  } else {
    scheduledAt = nextSendSlot(now, settings);
  }
  const due = +scheduledAt <= +now;
  const reachable = people.filter((p) => p.address && !p.hold).length;
  const needsApproval = reachable > settings.approvalOver && !APPROVERS.includes(user.role);
  const status = needsApproval
    ? CampaignStatus.PENDING_APPROVAL
    : due
      ? CampaignStatus.SENDING
      : CampaignStatus.SCHEDULED;
  const seed = `${now.getTime()}`;
  const name =
    input.name ||
    (input.playKey ? playOf(input.playKey).title : `Message to ${people.length} people`);

  const db = tenantDb(user.organisationId);
  const fillLink = (t: string) =>
    input.meetingLink ? t.replaceAll("{{meeting_link}}", input.meetingLink) : t;
  const own = new Map(input.own.map((o) => [o.id, o]));
  const variants = input.variantB
    ? ([
        { key: "A", subject: input.subject, body: input.body },
        { key: "B", subject: input.variantB.subject || input.subject, body: input.variantB.body },
      ] satisfies Prisma.InputJsonArray)
    : undefined;
  const campaign = await withAudit(
    {
      actor: user,
      entity: "Campaign",
      entityId: (c: { id: string }) => c.id,
      action: "CREATE",
      after: (c: Record<string, unknown>) => c,
    },
    () =>
      db.campaign.create({
        data: {
          name,
          channel: TEMPLATE_CHANNEL[input.channel],
          templateId: input.templateId,
          status,
          sendTime: input.sendTime,
          scheduledAt: due ? null : scheduledAt,
          variants,
          splitSeed: variants ? seed : null,
          playKey: input.playKey,
          audience: input.audience,
          subject: input.meetingLink
            ? input.subject.replaceAll("{{meeting_link}}", input.meetingLink)
            : input.subject || null,
          body: input.meetingLink
            ? input.body.replaceAll("{{meeting_link}}", input.meetingLink)
            : input.body,
          materialId: input.materialId,
          createdById: user.id,
          sends: {
            create: people.map((p) => {
              const skip = !p.address
                ? `No ${input.channel === "email" ? "email" : "phone"} on file`
                : p.hold;
              return {
                ...(input.audience === "leads" ? { leadId: p.id } : { contactId: p.id }),
                address: p.address ?? "",
                variant: variants && !own.has(p.id) ? variantFor(seed, p.id) : null,
                subject: own.has(p.id) ? fillLink(own.get(p.id)!.subject) || null : null,
                body: own.has(p.id) ? fillLink(own.get(p.id)!.body) : null,
                status: skip ? CampaignSendStatus.SKIPPED : CampaignSendStatus.QUEUED,
                reason: skip,
              };
            }),
          },
        },
        select: { id: true, name: true, status: true },
      }),
  );

  const sent =
    status === CampaignStatus.SENDING ? await dispatchCampaign(user, campaign.id, deps, now) : null;
  return outcome(user.organisationId, campaign.id, people, due ? null : scheduledAt, sent?.status);
}

async function outcome(
  organisationId: string,
  campaignId: string,
  people: Person[],
  scheduledAt: Date | null,
  status?: CampaignStatus,
): Promise<LaunchOutcome> {
  const db = tenantDb(organisationId);
  const [c, sends] = await Promise.all([
    db.campaign.findFirst({ where: { id: campaignId }, select: { status: true } }),
    db.campaignSend.findMany({
      where: { campaignId },
      select: { contactId: true, leadId: true, status: true, reason: true },
    }),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const count = (s: CampaignSendStatus) => sends.filter((x) => x.status === s).length;
  return {
    campaignId,
    status: status ?? c?.status ?? CampaignStatus.DRAFT,
    sent: count(CampaignSendStatus.SENT) + count(CampaignSendStatus.DELIVERED),
    failed: count(CampaignSendStatus.FAILED),
    skipped: count(CampaignSendStatus.SKIPPED),
    queued: count(CampaignSendStatus.QUEUED),
    scheduledAt,
    results: sends.map((s) => {
      const id = s.contactId ?? s.leadId ?? "";
      return { id, name: names.get(id) ?? "", status: s.status, reason: s.reason };
    }),
  };
}

/**
 * Sends a campaign's queued messages, up to what is left of today's limit, outside quiet hours.
 * Each person's text is personalised from their fields; the version (A or B) is theirs. What is
 * left stays queued for the next tick. Returns the campaign's status after.
 */
export async function dispatchCampaign(
  user: SessionUser,
  campaignId: string,
  deps: MessageDeps = {},
  now: Date = new Date(),
): Promise<{ status: CampaignStatus; sent: number }> {
  const db = tenantDb(user.organisationId);
  const settings = await commsSettings(user.organisationId);
  const campaign = await db.campaign.findFirst({
    where: { id: campaignId },
    select: {
      id: true,
      status: true,
      channel: true,
      audience: true,
      playKey: true,
      subject: true,
      body: true,
      variants: true,
      materialId: true,
      sends: {
        where: { status: CampaignSendStatus.QUEUED },
        select: {
          id: true,
          contactId: true,
          leadId: true,
          variant: true,
          subject: true,
          body: true,
        },
      },
    },
  });
  if (!campaign) throw new AppError("NOT_FOUND", "That campaign is not available.");
  if (campaign.status === CampaignStatus.CANCELLED || campaign.status === CampaignStatus.SENT)
    return { status: campaign.status, sent: 0 };
  if (inQuietHours(localClock(now, settings.timeZone).hour, settings.quietStart, settings.quietEnd))
    return { status: campaign.status, sent: 0 };

  const sentToday = await db.campaignSend.count({
    where: { sentAt: { gte: new Date(+now - DAY) } },
  });
  const room = Math.max(0, settings.dailyLimit - sentToday);
  const batch = campaign.sends.slice(0, room);
  const channel = CHANNEL_OF[campaign.channel];
  const ids = batch.map((s) => s.contactId ?? s.leadId ?? "");
  const people = await loadPeople(
    user,
    {
      audience: campaign.audience ?? "contacts",
      channel,
      ids,
      playKey: (campaign.playKey as CampaignKey | null) ?? null,
    },
    // The holds were checked when it was created; here only the fields and addresses matter.
    { ...settings, capDays: 0 },
    now,
  );
  const byId = new Map(people.map((p) => [p.id, p]));
  const variants = Array.isArray(campaign.variants)
    ? (campaign.variants as { key: string; subject: string; body: string }[])
    : null;

  let sent = 0;
  for (const s of batch) {
    const pid = s.contactId ?? s.leadId ?? "";
    const person = byId.get(pid);
    const content = (s.body
      ? { subject: s.subject ?? campaign.subject ?? "", body: s.body }
      : null) ??
      variants?.find((v) => v.key === s.variant) ?? {
        subject: campaign.subject ?? "",
        body: campaign.body ?? "",
      };
    const fields = person?.fields ?? {};
    const subject = personalise(content.subject, fields);
    let body = personalise(content.body, fields);
    if (campaign.materialId && s.contactId && person) {
      try {
        const { link } = await materialLinkForContact(user, campaign.materialId, s.contactId);
        body = `${body}\n\n${link}`;
      } catch {
        // A retired or removed item: the message still goes, without the link.
      }
    }
    let result: { status: string; error: string | null; messageId?: string | null };
    if (!person) {
      result = { status: "SKIPPED", error: "No longer available." };
    } else if (s.leadId) {
      result = await sendToLead(user, s.leadId, channel, { subject: subject || null, body }, deps);
    } else {
      const single =
        channel === "email"
          ? { channel, contactId: pid, subject, body }
          : channel === "whatsapp"
            ? { channel, contactId: pid, title: subject, body }
            : { channel, contactId: pid, body };
      try {
        result = await sendMessage(user, single, deps);
      } catch (err) {
        result = { status: "SKIPPED", error: (err as Error).message };
      }
    }
    const status =
      result.status === "FAILED"
        ? CampaignSendStatus.FAILED
        : result.status === "SKIPPED"
          ? CampaignSendStatus.SKIPPED
          : result.status === "DELIVERED"
            ? CampaignSendStatus.DELIVERED
            : CampaignSendStatus.SENT;
    if (status === CampaignSendStatus.SENT || status === CampaignSendStatus.DELIVERED) sent++;
    await db.campaignSend.update({
      where: { id: s.id },
      data: {
        status,
        reason: result.error,
        messageId: result.messageId ?? null,
        sentAt: status === CampaignSendStatus.SKIPPED ? null : now,
        ...(status === CampaignSendStatus.DELIVERED ? { deliveredAt: now } : {}),
      },
    });
  }

  const left = campaign.sends.length - batch.length;
  const next = left > 0 ? CampaignStatus.SENDING : CampaignStatus.SENT;
  await db.campaign.update({
    where: { id: campaign.id },
    data: { status: next, ...(next === CampaignStatus.SENT ? { sentAt: now } : {}) },
  });
  return { status: next, sent };
}

/** A manager or admin, not the person who wrote it, approves a big campaign; it then goes. */
export async function approveCampaign(
  user: SessionUser,
  raw: unknown,
  deps: MessageDeps = {},
  now: Date = new Date(),
): Promise<{ status: CampaignStatus }> {
  if (!APPROVERS.includes(user.role))
    throw new AppError("FORBIDDEN", "Only a manager or admin can approve a campaign.");
  const { campaignId } = parseInput(campaignRefSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({
    where: { id: campaignId },
    select: { id: true, status: true, createdById: true, scheduledAt: true },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  if (c.status !== CampaignStatus.PENDING_APPROVAL)
    throw new AppError("CONFLICT", "That campaign is not waiting for approval.");
  if (c.createdById === user.id)
    throw new AppError("FORBIDDEN", "Someone other than its author must approve it.");
  const due = !c.scheduledAt || +c.scheduledAt <= +now;
  const status = due ? CampaignStatus.SENDING : CampaignStatus.SCHEDULED;
  await withAudit(
    {
      actor: user,
      entity: "Campaign",
      entityId: c.id,
      action: "UPDATE",
      before: { status: c.status },
      after: { status, approvedById: user.id },
    },
    () =>
      db.campaign.update({
        where: { id: c.id },
        data: { status, approvedById: user.id, approvedAt: now },
        select: { id: true },
      }),
  );
  if (!due) return { status };
  const author = await actorFor(user.organisationId, c.createdById);
  return { status: (await dispatchCampaign(author ?? user, c.id, deps, now)).status };
}

/** Stops a campaign that has not finished: what is still queued is not sent. */
export async function cancelCampaign(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  assertCan(user, "engagement.log");
  const { campaignId } = parseInput(campaignRefSchema, raw);
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({
    where: { id: campaignId },
    select: { id: true, status: true, createdById: true },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  if (c.createdById !== user.id && !APPROVERS.includes(user.role))
    throw new AppError("FORBIDDEN", "Only its author, a manager or an admin can stop it.");
  if (c.status === CampaignStatus.SENT || c.status === CampaignStatus.CANCELLED)
    throw new AppError("CONFLICT", "That campaign has finished.");
  await withAudit(
    {
      actor: user,
      entity: "Campaign",
      entityId: c.id,
      action: "UPDATE",
      before: { status: c.status },
      after: { status: CampaignStatus.CANCELLED },
    },
    () =>
      db.$transaction([
        db.campaign.update({ where: { id: c.id }, data: { status: CampaignStatus.CANCELLED } }),
        db.campaignSend.updateMany({
          where: { campaignId: c.id, status: CampaignSendStatus.QUEUED },
          data: { status: CampaignSendStatus.SKIPPED, reason: STOPPED_REASON },
        }),
      ]),
  );
  return { id: c.id };
}

/** Picks the A/B winner by hand; nothing switches by itself. */
export async function pickWinner(
  user: SessionUser,
  raw: unknown,
): Promise<{ id: string; winner: string }> {
  assertCan(user, "engagement.log");
  const { campaignId, winner } = parseInput(
    campaignRefSchema.extend({ winner: z.enum(["A", "B"]) }),
    raw,
  );
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({ where: { id: campaignId }, select: { id: true } });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  await withAudit(
    { actor: user, entity: "Campaign", entityId: c.id, action: "UPDATE", after: { winner } },
    () => db.campaign.update({ where: { id: c.id }, data: { winner }, select: { id: true } }),
  );
  return { id: c.id, winner };
}

/**
 * Undo for Stop: within a few minutes of the stop, the campaign goes back to the status it had
 * (waiting for approval, scheduled or sending, read from the stop's audit row, never from the
 * caller) and the messages the stop held back are queued again.
 */
export async function resumeCampaign(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ id: string; status: CampaignStatus }> {
  assertCan(user, "engagement.log");
  const { campaignId } = parseInput(campaignRefSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({
    where: { id: campaignId },
    select: { id: true, status: true, createdById: true },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  if (c.createdById !== user.id && !APPROVERS.includes(user.role))
    throw new AppError("FORBIDDEN", "Only its author, a manager or an admin can restart it.");
  if (c.status !== CampaignStatus.CANCELLED)
    throw new AppError("CONFLICT", "That campaign is not stopped.");
  const stop = await db.auditLog.findFirst({
    where: {
      entity: "Campaign",
      entityId: c.id,
      action: "UPDATE",
      after: { path: ["status"], equals: CampaignStatus.CANCELLED },
    },
    orderBy: { at: "desc" },
    select: { at: true, before: true },
  });
  const before =
    stop?.before && typeof stop.before === "object" && !Array.isArray(stop.before)
      ? (stop.before as Record<string, unknown>).status
      : null;
  const back = (
    [CampaignStatus.PENDING_APPROVAL, CampaignStatus.SCHEDULED, CampaignStatus.SENDING] as const
  ).find((st) => st === before);
  if (!stop || !back || +now - +stop.at > UNDO_STOP_MINUTES * 60_000)
    throw new AppError(
      "CONFLICT",
      "It was stopped too long ago to undo. Start a new campaign to send it.",
    );
  await withAudit(
    {
      actor: user,
      entity: "Campaign",
      entityId: c.id,
      action: "UPDATE",
      before: { status: CampaignStatus.CANCELLED },
      after: { status: back, undo: "stop" },
    },
    () =>
      db.$transaction([
        db.campaign.update({ where: { id: c.id }, data: { status: back } }),
        db.campaignSend.updateMany({
          where: {
            campaignId: c.id,
            status: CampaignSendStatus.SKIPPED,
            reason: STOPPED_REASON,
          },
          data: { status: CampaignSendStatus.QUEUED, reason: null },
        }),
      ]),
  );
  return { id: c.id, status: back };
}

/** A minute between tests of one campaign, so a double click sends one. */
const TEST_GAP_MS = 60_000;

/**
 * "Send me a test": the message as the first person in it would get it, marked [Test], to the
 * user's own email, or for SMS and WhatsApp to the phone they type (users have no phone on
 * file). Only before it goes; the campaign records when.
 */
export async function sendCampaignTest(
  user: SessionUser,
  raw: unknown,
  deps: MessageDeps = {},
  now: Date = new Date(),
): Promise<{ to: string; at: Date }> {
  assertCan(user, "engagement.log");
  const { campaignId, to } = parseInput(testSendSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({
    where: { id: campaignId },
    select: {
      id: true,
      name: true,
      status: true,
      channel: true,
      audience: true,
      playKey: true,
      createdById: true,
      subject: true,
      body: true,
      variants: true,
      testSentAt: true,
      sends: {
        where: { status: CampaignSendStatus.QUEUED },
        orderBy: { id: "asc" },
        take: 1,
        select: { contactId: true, leadId: true, variant: true, subject: true, body: true },
      },
    },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  if (c.createdById !== user.id && !APPROVERS.includes(user.role))
    throw new AppError("FORBIDDEN", "Only its author, a manager or an admin can send a test.");
  if (c.status !== CampaignStatus.PENDING_APPROVAL && c.status !== CampaignStatus.SCHEDULED)
    throw new AppError("CONFLICT", "A test goes before the campaign does, and this one has gone.");
  if (c.testSentAt && +now - +c.testSentAt < TEST_GAP_MS)
    throw new AppError(
      "CONFLICT",
      "A test went a moment ago. Check for it before sending another.",
    );
  const channel = CHANNEL_OF[c.channel];
  let address = user.email;
  if (channel !== "email") {
    const phone = normalizePhone(to);
    if (!phone)
      throw new AppError("VALIDATION", "Type the phone number to send the test to.", {
        to: "Type a phone number, for example 097 123 4567.",
      });
    address = phone;
  }

  const first = c.sends[0];
  const versions = Array.isArray(c.variants)
    ? (c.variants as { key: string; subject: string; body: string }[])
    : null;
  const content = first?.body
    ? { subject: first.subject ?? c.subject ?? "", body: first.body }
    : (versions?.find((v) => v.key === (first?.variant ?? "A")) ?? {
        subject: c.subject ?? "",
        body: c.body ?? "",
      });
  const settings = await commsSettings(user.organisationId);
  const [person] = first
    ? await loadPeople(
        user,
        {
          audience: c.audience ?? "contacts",
          channel,
          ids: [first.contactId ?? first.leadId ?? ""],
          playKey: (c.playKey as CampaignKey | null) ?? null,
        },
        { ...settings, capDays: 0 },
        now,
      )
    : [];
  const fields = person?.fields ?? {};
  const subject = `[Test] ${personalise(content.subject, fields) || c.name}`;
  const body = personalise(content.body, fields);
  const opts = { ...deps, organisationId: user.organisationId };
  const res =
    channel === "sms"
      ? await getAdapter("sms", opts).send(address, body)
      : channel === "whatsapp"
        ? await getAdapter("whatsapp", opts).send({ to: address, title: subject, body })
        : await getAdapter("email", opts).send({ to: address, subject, text: body });
  if (!res.ok)
    throw new AppError(
      "INTERNAL",
      "The test did not go: the messaging service did not answer. Try again in a moment.",
    );
  await withAudit(
    {
      actor: user,
      entity: "Campaign",
      entityId: c.id,
      action: "UPDATE",
      after: { testSentAt: now, testChannel: channel },
    },
    () =>
      db.campaign.update({ where: { id: c.id }, data: { testSentAt: now }, select: { id: true } }),
  );
  return { to: address, at: now };
}

/** Lead statuses a follow-up still goes to: not closed, converted or parked. */
const FOLLOW_UP_LEADS: readonly string[] = [
  LeadStatus.NEW,
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
];

/**
 * The people a sent campaign reached who neither replied nor opted out, as the follow-ups take
 * them: open leads only, at most a bulk send's worth. Its author, a manager or an admin.
 */
async function noReplyPeople(user: SessionUser, campaignId: string) {
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({
    where: { id: campaignId, ...(APPROVERS.includes(user.role) ? {} : { createdById: user.id }) },
    select: {
      id: true,
      name: true,
      status: true,
      channel: true,
      audience: true,
      sends: {
        where: {
          status: { in: [CampaignSendStatus.SENT, CampaignSendStatus.DELIVERED] },
          repliedAt: null,
          optedOutAt: null,
        },
        select: { contactId: true, leadId: true, lead: { select: { status: true } } },
      },
    },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  if (c.status !== CampaignStatus.SENT)
    throw new AppError("CONFLICT", "Follow up once it has finished sending.");
  const audience: "contacts" | "leads" = c.audience === "leads" ? "leads" : "contacts";
  const ids = c.sends
    .filter((x) =>
      audience === "leads"
        ? !!x.leadId && FOLLOW_UP_LEADS.includes(x.lead?.status ?? "")
        : !!x.contactId,
    )
    .map((x) => (x.contactId ?? x.leadId)!)
    .slice(0, BULK_MAX);
  if (!ids.length)
    throw new AppError("CONFLICT", "Everyone it reached has replied, opted out or been closed.");
  return { name: c.name, channel: CHANNEL_OF[c.channel], audience, ids };
}

/**
 * A follow-up campaign to the people who did not reply: a new campaign named after this one,
 * through the same guardrails (the frequency cap, quiet hours, approval).
 */
export async function followUpCampaign(
  user: SessionUser,
  raw: unknown,
  deps: MessageDeps = {},
  now: Date = new Date(),
): Promise<LaunchOutcome> {
  assertCan(user, "engagement.log");
  const input = parseInput(followUpMessageSchema, raw);
  const from = await noReplyPeople(user, input.campaignId);
  return launchCampaign(
    user,
    {
      name: `Follow-up: ${from.name}`.slice(0, 120),
      playKey: null,
      audience: from.audience,
      channel: from.channel,
      ids: from.ids,
      subject: input.subject,
      body: input.body,
      templateId: input.templateId,
      sendTime: input.sendTime,
      scheduledAt: input.scheduledAt,
    },
    deps,
    now,
  );
}

/** The people who did not reply go on a follow-up sequence (anyone already on one is skipped). */
export async function followUpSequence(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ enrolled: number; skipped: number }> {
  assertCan(user, "engagement.log");
  const input = parseInput(followUpSequenceSchema, raw);
  const from = await noReplyPeople(user, input.campaignId);
  return enrolInSequence(
    user,
    { sequenceId: input.sequenceId, audience: from.audience, ids: from.ids },
    now,
  );
}

/** The member a scheduled send acts as: its author, with their role in the organisation. */
export async function actorFor(
  organisationId: string,
  userId: string,
): Promise<SessionUser | null> {
  const m = await tenantDb(organisationId).membership.findFirst({
    where: { organisationId, userId, active: true },
    select: { role: true, teamId: true, user: { select: { id: true, email: true, name: true } } },
  });
  if (!m) return null;
  return {
    id: m.user.id,
    email: m.user.email,
    name: m.user.name ?? "",
    organisationId,
    role: m.role,
    teamId: m.teamId,
  };
}

/** The comms tick's campaign part: scheduled campaigns that are due, and unfinished ones. */
export async function runDueCampaigns(
  organisationId: string,
  now: Date = new Date(),
  deps: MessageDeps = {},
): Promise<number> {
  const db = tenantDb(organisationId);
  const due = await db.campaign.findMany({
    where: {
      OR: [
        { status: CampaignStatus.SCHEDULED, scheduledAt: { lte: now } },
        { status: CampaignStatus.SENDING },
      ],
    },
    select: { id: true, createdById: true },
    take: 20,
  });
  let sent = 0;
  for (const c of due) {
    const actor = await actorFor(organisationId, c.createdById);
    if (!actor) {
      await db.campaign.update({ where: { id: c.id }, data: { status: CampaignStatus.CANCELLED } });
      continue;
    }
    sent += (await dispatchCampaign(actor, c.id, deps, now)).sent;
  }
  return sent;
}

/**
 * Leads from a lead campaign who never replied in a week: disqualified in one go, with the
 * campaign named as the reason, so the list stays about people who might buy.
 */
export async function disqualifySilentLeads(
  user: SessionUser,
  rawId: unknown,
  now: Date = new Date(),
): Promise<{ disqualified: number }> {
  assertCan(user, "engagement.log");
  const { campaignId: id } = parseInput(campaignRefSchema, { campaignId: rawId });
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({
    where: {
      id,
      ...(user.role === "ADMIN" || user.role === "MANAGER" ? {} : { createdById: user.id }),
    },
    select: {
      id: true,
      name: true,
      sends: {
        where: { leadId: { not: null } },
        select: {
          sentAt: true,
          repliedAt: true,
          optedOutAt: true,
          lead: { select: { id: true, status: true } },
        },
      },
    },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  const ids = c.sends
    .filter((s) =>
      isSilentLead(
        {
          sentAt: s.sentAt,
          repliedAt: s.repliedAt,
          optedOutAt: s.optedOutAt,
          leadStatus: s.lead?.status ?? null,
        },
        now,
      ),
    )
    .map((s) => s.lead!.id);
  for (const leadId of ids) {
    await withAudit(
      {
        actor: user,
        entity: "Lead",
        entityId: leadId,
        action: "UPDATE",
        after: { status: LeadStatus.DISQUALIFIED, reason: `No reply to ${c.name}` },
      },
      () =>
        db.lead.update({
          where: { id: leadId },
          data: {
            status: LeadStatus.DISQUALIFIED,
            rejectedReason: `No reply to "${c.name}"`.slice(0, 200),
          },
          select: { id: true },
        }),
    );
  }
  return { disqualified: ids.length };
}

/**
 * After a send: a follow-up task, due in a few working days, for each account or lead in the
 * campaign that has not replied by then (capped, so a big send does not flood the task list).
 */
export async function createFollowUpTasks(
  user: SessionUser,
  rawId: unknown,
  rawDays: unknown,
): Promise<{ created: number; due: string }> {
  assertCan(user, "engagement.log");
  const { campaignId: id } = parseInput(campaignRefSchema, { campaignId: rawId });
  const days = parseInput(z.coerce.number().int().min(1).max(30), rawDays);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const c = await db.campaign.findFirst({
    where: { id, createdById: user.id },
    select: {
      name: true,
      sends: {
        where: {
          // Queued too: the compose step offers the reminder as soon as a campaign is booked.
          status: {
            in: [CampaignSendStatus.SENT, CampaignSendStatus.DELIVERED, CampaignSendStatus.QUEUED],
          },
          repliedAt: null,
          optedOutAt: null,
        },
        select: {
          leadId: true,
          lead: { select: { company: true } },
          contact: { select: { accountId: true, account: { select: { name: true } } } },
        },
      },
    },
  });
  if (!c) throw new AppError("NOT_FOUND", "That campaign is not available.");
  const subjects = new Map<string, { type: "lead" | "account"; id: string; name: string }>();
  for (const s of c.sends) {
    if (s.leadId)
      subjects.set(`l${s.leadId}`, { type: "lead", id: s.leadId, name: s.lead?.company ?? "" });
    else if (s.contact)
      subjects.set(`a${s.contact.accountId}`, {
        type: "account",
        id: s.contact.accountId,
        name: s.contact.account.name,
      });
  }
  const due = addWorkingDays(new Date(), days).toISOString().slice(0, 10);
  let created = 0;
  for (const s of [...subjects.values()].slice(0, FOLLOW_UP_MAX)) {
    await createTask(
      user,
      { type: s.type, id: s.id },
      {
        title: `Follow up "${c.name}": ${s.name}`.slice(0, 140),
        kind: "CALL",
        dueDate: due,
      },
    );
    created++;
  }
  return { created, due };
}

export const FOLLOW_UP_MAX = 50;

/** Nightly: rebuilds the organisation's best-time table from the last 90 days of campaign sends. */
export async function refreshSendTimeStats(
  organisationId: string,
  now: Date = new Date(),
): Promise<number> {
  const db = tenantDb(organisationId);
  const settings = await commsSettings(organisationId);
  const sends = await db.campaignSend.findMany({
    where: { sentAt: { gte: new Date(+now - 90 * 86_400_000) } },
    select: { sentAt: true, repliedAt: true, campaign: { select: { channel: true } } },
  });
  const cells = aggregateSendTimes(
    sends.map((s) => ({ channel: s.campaign.channel, sentAt: s.sentAt!, repliedAt: s.repliedAt })),
    settings.timeZone,
  );
  await db.sendTimeStat.deleteMany({ where: {} });
  if (cells.length)
    await db.sendTimeStat.createMany({
      data: cells.map((c) => ({ ...c, channel: c.channel as TemplateChannel, computedAt: now })),
    });
  return cells.length;
}
