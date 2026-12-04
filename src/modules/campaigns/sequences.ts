// campaigns module - follow-up sequences (E14-06). A sequence is ordered steps: send a template,
// or create a task, each after some working days. People are enrolled from the Campaigns tab or a
// record; the comms tick runs the steps that are due; a reply stops the person's sequence.

import "server-only";

import {
  EnrolmentStatus,
  Role,
  SequenceAction,
  SequenceEventKind,
  TaskKind,
  TaskSource,
} from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertOrganisationWritable } from "@/lib/organisation";
import { accountReadFilter, assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { sendMessage, sendToLead } from "@/modules/messages/mutations";
import { BULK_MAX } from "@/modules/messages/types";
import { leadReadFilter } from "@/modules/pipeline/queries";

import { actorFor, CHANNEL_OF, commsSettings } from "./mutations";
import { firstNameOf, inQuietHours, localClock, personalise, type MergeValues } from "./service";

const id = z.string().trim().min(1).max(64);
const MANAGERS: readonly Role[] = [Role.ADMIN, Role.MANAGER];

export const sequenceStepSchema = z
  .object({
    waitDays: z.coerce.number().int().min(0).max(60),
    action: z.enum(SequenceAction),
    templateId: id.nullable().catch(null).default(null),
    taskKind: z.enum(TaskKind).nullable().catch(null).default(null),
    taskTitle: z.string().trim().max(140).nullable().catch(null).default(null),
  })
  .superRefine((s, ctx) => {
    if (s.action === SequenceAction.SEND_TEMPLATE && !s.templateId)
      ctx.addIssue({ code: "custom", path: ["templateId"], message: "Pick a template to send." });
    if (s.action === SequenceAction.CREATE_TASK && !s.taskTitle)
      ctx.addIssue({ code: "custom", path: ["taskTitle"], message: "Say what the task is." });
  });

export const sequenceSchema = z.object({
  id: id.nullable().catch(null).default(null),
  name: z.string({ error: "Name the sequence." }).trim().min(1, "Name the sequence.").max(80),
  description: z.string().trim().max(300).catch("").default(""),
  steps: z.array(sequenceStepSchema).min(1, "Add at least one step.").max(10),
});

export const enrolSchema = z.object({
  sequenceId: id,
  audience: z.enum(["contacts", "leads"]),
  ids: z.array(id).min(1, "Pick at least one person.").max(BULK_MAX),
});

export type SequenceRow = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  steps: {
    order: number;
    waitDays: number;
    action: SequenceAction;
    templateName: string | null;
    channel: string | null;
    taskTitle: string | null;
    sent: number;
    failed: number;
    tasks: number;
  }[];
  enrolled: { active: number; stopped: number; done: number; replied: number };
};

/** Working days after `from`: Saturday and Sunday are skipped. */
export function addWorkingDays(from: Date, days: number): Date {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

export async function listSequences(user: RbacUser): Promise<SequenceRow[]> {
  const db = tenantDb(user.organisationId);
  const rows = await db.sequence.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      description: true,
      active: true,
      steps: {
        orderBy: { order: "asc" },
        select: {
          order: true,
          waitDays: true,
          action: true,
          taskTitle: true,
          template: { select: { name: true, channel: true } },
        },
      },
      enrolments: {
        select: {
          status: true,
          stoppedReason: true,
          events: { select: { stepOrder: true, kind: true } },
        },
      },
    },
  });
  return rows.map((r) => {
    const events = r.enrolments.flatMap((e) => e.events);
    const at = (order: number, kind: SequenceEventKind) =>
      events.filter((e) => e.stepOrder === order && e.kind === kind).length;
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      active: r.active,
      steps: r.steps.map((s) => ({
        order: s.order,
        waitDays: s.waitDays,
        action: s.action,
        templateName: s.template?.name ?? null,
        channel: s.template?.channel ?? null,
        taskTitle: s.taskTitle,
        sent: at(s.order, SequenceEventKind.SENT),
        failed: at(s.order, SequenceEventKind.FAILED),
        tasks: at(s.order, SequenceEventKind.TASK_CREATED),
      })),
      enrolled: {
        active: r.enrolments.filter((e) => e.status === EnrolmentStatus.ACTIVE).length,
        stopped: r.enrolments.filter((e) => e.status === EnrolmentStatus.STOPPED).length,
        done: r.enrolments.filter((e) => e.status === EnrolmentStatus.DONE).length,
        replied: r.enrolments.filter((e) => e.stoppedReason === "Replied").length,
      },
    };
  });
}

/** Creates or replaces a sequence's steps. Managers and admins. */
export async function saveSequence(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  if (!MANAGERS.includes(user.role))
    throw new AppError("FORBIDDEN", "Only a manager or admin can build sequences.");
  const input = parseInput(sequenceSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const templateIds = input.steps.map((s) => s.templateId).filter((x): x is string => !!x);
  if (templateIds.length) {
    const found = await db.messageTemplate.count({ where: { id: { in: templateIds } } });
    if (found !== new Set(templateIds).size)
      throw new AppError("VALIDATION", "A step's template is not available.");
  }
  const steps = input.steps.map((s, order) => ({
    order,
    waitDays: s.waitDays,
    action: s.action,
    templateId: s.action === SequenceAction.SEND_TEMPLATE ? s.templateId : null,
    taskKind: s.action === SequenceAction.CREATE_TASK ? (s.taskKind ?? TaskKind.CALL) : null,
    taskTitle: s.action === SequenceAction.CREATE_TASK ? s.taskTitle : null,
  }));
  return withAudit(
    {
      actor: user,
      entity: "Sequence",
      entityId: (r: { id: string }) => r.id,
      action: input.id ? "UPDATE" : "CREATE",
      after: { name: input.name, steps: steps.length },
    },
    async () => {
      if (input.id) {
        const existing = await db.sequence.findFirst({
          where: { id: input.id },
          select: { id: true },
        });
        if (!existing) throw new AppError("NOT_FOUND", "That sequence is not available.");
        await db.$transaction([
          db.sequenceStep.deleteMany({ where: { sequenceId: input.id } }),
          db.sequence.update({
            where: { id: input.id },
            data: {
              name: input.name,
              description: input.description || null,
              steps: { create: steps },
            },
          }),
        ]);
        return { id: input.id };
      }
      return db.sequence.create({
        data: {
          name: input.name,
          description: input.description || null,
          createdById: user.id,
          steps: { create: steps },
        },
        select: { id: true },
      });
    },
  );
}

/**
 * Puts people on a sequence. Someone already on an active sequence is skipped. The first step
 * runs after its wait, on the next tick.
 */
export async function enrolInSequence(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ enrolled: number; skipped: number }> {
  assertCan(user, "engagement.log");
  const input = parseInput(enrolSchema, raw);
  await assertOrganisationWritable(user.organisationId);
  const db = tenantDb(user.organisationId);
  const seq = await db.sequence.findFirst({
    where: { id: input.sequenceId, active: true },
    select: { id: true, steps: { orderBy: { order: "asc" }, take: 1, select: { waitDays: true } } },
  });
  if (!seq || !seq.steps[0]) throw new AppError("NOT_FOUND", "That sequence is not available.");
  const key = input.audience === "leads" ? "leadId" : "contactId";
  const visible =
    input.audience === "leads"
      ? (
          await db.lead.findMany({
            where: { AND: [await leadReadFilter(user), { id: { in: input.ids } }] },
            select: { id: true },
          })
        ).map((l) => l.id)
      : (
          await db.contact.findMany({
            where: { id: { in: input.ids }, account: accountReadFilter(user) },
            select: { id: true },
          })
        ).map((c) => c.id);
  const busy = new Set(
    (
      await db.sequenceEnrolment.findMany({
        where: { status: EnrolmentStatus.ACTIVE, [key]: { in: visible } },
        select: { contactId: true, leadId: true },
      })
    ).map((e) => e.contactId ?? e.leadId),
  );
  const fresh = visible.filter((v) => !busy.has(v));
  const nextRunAt = addWorkingDays(now, seq.steps[0].waitDays);
  if (fresh.length) {
    await withAudit(
      {
        actor: user,
        entity: "Sequence",
        entityId: seq.id,
        action: "UPDATE",
        after: { enrolled: fresh.length },
      },
      () =>
        db.sequenceEnrolment.createMany({
          data: fresh.map((pid) => ({
            sequenceId: seq.id,
            [key]: pid,
            nextRunAt,
            enrolledById: user.id,
          })),
        }),
    );
  }
  return { enrolled: fresh.length, skipped: input.ids.length - fresh.length };
}

/** A reply ends the person's active sequences (called by the webhook and lead replies). */
export async function stopSequencesOnReply(
  organisationId: string,
  who: { contactId?: string | null; leadId?: string | null },
  now: Date = new Date(),
): Promise<number> {
  if (!who.contactId && !who.leadId) return 0;
  const db = tenantDb(organisationId);
  const active = await db.sequenceEnrolment.findMany({
    where: {
      status: EnrolmentStatus.ACTIVE,
      ...(who.contactId ? { contactId: who.contactId } : { leadId: who.leadId }),
    },
    select: { id: true, currentStep: true },
  });
  for (const e of active) {
    await db.sequenceEnrolment.update({
      where: { id: e.id },
      data: { status: EnrolmentStatus.STOPPED, stoppedReason: "Replied", nextRunAt: null },
    });
    await db.sequenceEvent.create({
      data: {
        enrolmentId: e.id,
        stepOrder: e.currentStep,
        kind: SequenceEventKind.REPLIED,
        at: now,
      },
    });
  }
  return active.length;
}

/** Stops one person's enrolment by hand. */
export async function stopEnrolment(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  assertCan(user, "engagement.log");
  const { enrolmentId } = parseInput(z.object({ enrolmentId: id }), raw);
  const db = tenantDb(user.organisationId);
  const e = await db.sequenceEnrolment.findFirst({
    where: { id: enrolmentId, status: EnrolmentStatus.ACTIVE },
    select: { id: true, currentStep: true },
  });
  if (!e) throw new AppError("NOT_FOUND", "That enrolment is not active.");
  await withAudit(
    {
      actor: user,
      entity: "SequenceEnrolment",
      entityId: e.id,
      action: "UPDATE",
      after: { status: EnrolmentStatus.STOPPED },
    },
    () =>
      db.sequenceEnrolment.update({
        where: { id: e.id },
        data: {
          status: EnrolmentStatus.STOPPED,
          stoppedReason: "Stopped by hand",
          nextRunAt: null,
        },
      }),
  );
  return { id: e.id };
}

/**
 * The comms tick's sequence part: each due enrolment runs its current step, as the person who
 * enrolled it, then moves to the next step after its wait, or is done. Outside quiet hours only.
 */
export async function runDueSequenceSteps(
  organisationId: string,
  now: Date = new Date(),
): Promise<number> {
  const settings = await commsSettings(organisationId);
  if (inQuietHours(localClock(now, settings.timeZone).hour, settings.quietStart, settings.quietEnd))
    return 0;
  const db = tenantDb(organisationId);
  const due = await db.sequenceEnrolment.findMany({
    where: { status: EnrolmentStatus.ACTIVE, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: 50,
    select: {
      id: true,
      currentStep: true,
      contactId: true,
      leadId: true,
      enrolledById: true,
      sequence: {
        select: {
          active: true,
          steps: {
            orderBy: { order: "asc" },
            select: {
              order: true,
              waitDays: true,
              action: true,
              taskKind: true,
              taskTitle: true,
              template: { select: { channel: true, subject: true, body: true, active: true } },
            },
          },
        },
      },
    },
  });
  let ran = 0;
  for (const e of due) {
    const step = e.sequence.steps.find((s) => s.order === e.currentStep);
    const actor = e.enrolledById ? await actorFor(organisationId, e.enrolledById) : null;
    if (!step || !actor || !e.sequence.active) {
      await db.sequenceEnrolment.update({
        where: { id: e.id },
        data: {
          status: step ? EnrolmentStatus.STOPPED : EnrolmentStatus.DONE,
          stoppedReason: step ? "The sequence or its owner is no longer active" : null,
          nextRunAt: null,
        },
      });
      continue;
    }
    const outcome = await runStep(actor, e, step, now);
    await db.sequenceEvent.create({
      data: {
        enrolmentId: e.id,
        stepOrder: step.order,
        kind: outcome.kind,
        detail: outcome.detail,
        at: now,
      },
    });
    const next = e.sequence.steps.find((s) => s.order > step.order);
    await db.sequenceEnrolment.update({
      where: { id: e.id },
      data: next
        ? { currentStep: next.order, nextRunAt: addWorkingDays(now, next.waitDays) }
        : { status: EnrolmentStatus.DONE, nextRunAt: null },
    });
    ran++;
  }
  return ran;
}

async function runStep(
  actor: SessionUser,
  e: { contactId: string | null; leadId: string | null },
  step: {
    action: SequenceAction;
    taskKind: TaskKind | null;
    taskTitle: string | null;
    template: {
      channel: keyof typeof CHANNEL_OF;
      subject: string | null;
      body: string;
      active: boolean;
    } | null;
  },
  now: Date,
): Promise<{ kind: SequenceEventKind; detail: string | null }> {
  const db = tenantDb(actor.organisationId);
  const who = e.contactId
    ? await db.contact.findFirst({
        where: { id: e.contactId },
        select: {
          firstName: true,
          lastName: true,
          accountId: true,
          account: { select: { name: true } },
        },
      })
    : null;
  const lead = e.leadId
    ? await db.lead.findFirst({
        where: { id: e.leadId },
        select: { contactName: true, company: true },
      })
    : null;
  const name = who ? `${who.firstName} ${who.lastName}`.trim() : (lead?.contactName ?? "");

  if (step.action === SequenceAction.CREATE_TASK) {
    await db.task.create({
      data: {
        title: (step.taskTitle ?? "Follow up").slice(0, 120) + (name ? `: ${name}` : ""),
        kind: step.taskKind ?? TaskKind.CALL,
        dueAt: now,
        ownerId: actor.id,
        createdById: actor.id,
        source: TaskSource.SEQUENCE,
        ...(e.leadId ? { leadId: e.leadId } : who ? { accountId: who.accountId } : {}),
      },
    });
    return { kind: SequenceEventKind.TASK_CREATED, detail: null };
  }

  const t = step.template;
  if (!t || !t.active)
    return { kind: SequenceEventKind.FAILED, detail: "The template is switched off." };
  const fields: MergeValues = {
    contact_first_name: who?.firstName ?? firstNameOf(lead?.contactName ?? ""),
    company: who?.account.name ?? lead?.company ?? "",
    sender_name: actor.name,
    owner_name: actor.name,
  };
  const channel = CHANNEL_OF[t.channel];
  const subject = personalise(t.subject ?? "", fields);
  const body = personalise(t.body, fields);
  try {
    const res = e.leadId
      ? await sendToLead(actor, e.leadId, channel, { subject: subject || null, body })
      : await sendMessage(
          actor,
          channel === "email"
            ? { channel, contactId: e.contactId, subject: subject || "Following up", body }
            : channel === "whatsapp"
              ? { channel, contactId: e.contactId, title: subject || "Following up", body }
              : { channel, contactId: e.contactId, body },
        );
    return res.status === "FAILED" || res.status === "SKIPPED"
      ? { kind: SequenceEventKind.FAILED, detail: res.error }
      : { kind: SequenceEventKind.SENT, detail: null };
  } catch (err) {
    return { kind: SequenceEventKind.FAILED, detail: (err as Error).message };
  }
}
