// tasks module - writes. Each takes the signed-in user explicitly so it can be tested against a
// real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { TaskKind, TaskSource } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createNotification, createNotifications } from "@/modules/notifications/mutations";
import { taskAssigned, taskDue } from "@/modules/notifications/service";
import { logActivity } from "@/modules/pipeline/mutations";

import { findSubject, subjectWhere, TASK_SELECT, taskReadFilter, type TaskRow } from "./queries";
import {
  activityTypeFor,
  canChangeTask,
  canWorkTasks,
  cleanTaskTitle,
  resolveTaskOwner,
} from "./service";
import {
  completeTaskSchema,
  moveTasksSchema,
  taskIdSchema,
  taskInputSchemaFor,
  taskSubjectSchema,
  type TaskSubject,
} from "./types";

const NOT_FOUND = "That task isn't available.";

function assertWorks(user: SessionUser) {
  if (!canWorkTasks(user)) throw new AppError("FORBIDDEN", "You do not have access to this.");
}

/** A task goes to an active member of the organisation who sells. */
async function assertCanOwnTask(db: TenantClient, ownerId: string) {
  const owner = await db.user.findFirst({
    where: {
      id: ownerId,
      memberships: {
        some: {
          organisationId: db.organisationId,
          active: true,
          role: { in: ["REP", "MANAGER", "ADMIN"] },
        },
      },
    },
    select: { id: true },
  });
  if (!owner) {
    throw new AppError("VALIDATION", "Pick an active user to own the task.", {
      ownerId: "Pick an active user to own the task.",
    });
  }
}

/** The task, if the user can open its record; then whether they may change it. */
async function changeableTask(user: SessionUser, rawId: unknown): Promise<TaskRow> {
  const db = tenantDb(user.organisationId);
  assertWorks(user);
  const id = parseInput(taskIdSchema, rawId);
  const task = await db.task.findFirst({
    where: { AND: [await taskReadFilter(user), { id }] },
    select: TASK_SELECT,
  });
  if (!task) throw new AppError("NOT_FOUND", NOT_FOUND);
  if (!canChangeTask(user, task)) {
    throw new AppError("FORBIDDEN", "Only the task's owner or a manager can change it.");
  }
  return task;
}

/** What the audit log keeps of a task: enough to put a deleted one back (Undo). */
const audited = (row: TaskRow) => ({
  id: row.id,
  title: row.title,
  kind: row.kind,
  note: row.note,
  dueAt: row.dueAt,
  doneAt: row.doneAt,
  ownerId: row.ownerId,
  createdById: row.createdById,
  source: row.source,
  createdAt: row.createdAt,
  leadId: row.lead?.id ?? null,
  opportunityId: row.opportunity?.id ?? null,
  accountId: row.account?.id ?? null,
});

/** The organisation's time zone: the form's date and time are read on its clock. */
async function timeZoneOf(user: SessionUser): Promise<string> {
  return (await getOrganisationLocale(user.organisationId)).timeZone;
}

export async function createTask(user: SessionUser, rawSubject: unknown, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertWorks(user);
  const subject: TaskSubject = parseInput(taskSubjectSchema, rawSubject);
  const found = await findSubject(db, user, subject);
  if (!found) throw new AppError("NOT_FOUND", "That record isn't available.");
  if (!found.canAdd) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can add a task here.");
  }
  const timeZone = await timeZoneOf(user);
  const { ownerId: requested, ...data } = parseInput(taskInputSchemaFor(timeZone), raw);
  const ownerId = resolveTaskOwner(user, undefined, requested);
  if (ownerId !== user.id) await assertCanOwnTask(db, ownerId);
  const task = await withAudit<TaskRow>(
    {
      actor: user,
      entity: "Task",
      entityId: (t) => t.id,
      action: "CREATE",
      after: (t: TaskRow) => audited(t),
    },
    () =>
      db.task.create({
        data: { ...data, ownerId, createdById: user.id, ...subjectWhere(subject) },
        select: TASK_SELECT,
      }),
  );
  await createNotification(user.organisationId, taskAssigned(task, user, timeZone), user.id);
  return task;
}

export async function updateTask(user: SessionUser, rawId: unknown, raw: unknown) {
  const db = tenantDb(user.organisationId);
  const before = await changeableTask(user, rawId);
  const timeZone = await timeZoneOf(user);
  const { ownerId: requested, ...data } = parseInput(taskInputSchemaFor(timeZone), raw);
  const ownerId = resolveTaskOwner(user, before.ownerId, requested);
  if (ownerId !== before.ownerId) await assertCanOwnTask(db, ownerId);
  // A new due time is a new reminder.
  const moved = data.dueAt.getTime() !== before.dueAt.getTime();
  const task = await withAudit<TaskRow>(
    {
      actor: user,
      entity: "Task",
      entityId: before.id,
      action: "UPDATE",
      before: audited(before),
      after: (t: TaskRow) => audited(t),
    },
    () =>
      db.task.update({
        where: { id: before.id },
        data: { ...data, ownerId, ...(moved ? { dueNotifiedAt: null } : {}) },
        select: TASK_SELECT,
      }),
  );
  if (ownerId !== before.ownerId) {
    await createNotification(user.organisationId, taskAssigned(task, user, timeZone), user.id);
  }
  return task;
}

/**
 * Gives tasks new due times: snooze, Reschedule all, a card dragged to another day, and Undo of
 * any of them. Every task must be one the user may change; finished ones stay as they are.
 */
export async function moveTasks(user: SessionUser, raw: unknown): Promise<TaskRow[]> {
  const db = tenantDb(user.organisationId);
  assertWorks(user);
  const { moves } = parseInput(moveTasksSchema, raw);
  const to = new Map(moves.map((m) => [m.id, m.dueAt]));
  const rows = await db.task.findMany({
    where: { AND: [await taskReadFilter(user), { id: { in: [...to.keys()] } }] },
    select: TASK_SELECT,
  });
  if (rows.length !== to.size) throw new AppError("NOT_FOUND", NOT_FOUND);
  if (!rows.every((row) => canChangeTask(user, row))) {
    throw new AppError("FORBIDDEN", "Only the task's owner or a manager can change it.");
  }
  const moved: TaskRow[] = [];
  for (const before of rows) {
    const dueAt = to.get(before.id)!;
    if (before.doneAt || dueAt.getTime() === before.dueAt.getTime()) continue;
    moved.push(
      await withAudit<TaskRow>(
        {
          actor: user,
          entity: "Task",
          entityId: before.id,
          action: "UPDATE",
          before: audited(before),
          after: (t: TaskRow) => audited(t),
        },
        () =>
          db.task.update({
            where: { id: before.id },
            // A new due time is a new reminder.
            data: { dueAt, dueNotifiedAt: null },
            select: TASK_SELECT,
          }),
      ),
    );
  }
  return moved;
}

/**
 * Marks a task done. With `logActivity` on a deal the user can edit, the same step is logged
 * on the deal's timeline as a call, meeting or note, so finishing the task is the logging.
 */
export async function completeTask(user: SessionUser, rawId: unknown, raw: unknown = {}) {
  const db = tenantDb(user.organisationId);
  const before = await changeableTask(user, rawId);
  const input = parseInput(completeTaskSchema, raw);
  if (before.doneAt) return before;
  const task = await withAudit<TaskRow>(
    {
      actor: user,
      entity: "Task",
      entityId: before.id,
      action: "UPDATE",
      before: audited(before),
      after: (t: TaskRow) => audited(t),
    },
    () =>
      db.task.update({
        where: { id: before.id },
        data: { doneAt: new Date() },
        select: TASK_SELECT,
      }),
  );
  if (input.logActivity && before.opportunity) {
    const found = await findSubject(db, user, { type: "opportunity", id: before.opportunity.id });
    if (found?.canLogActivity) {
      await logActivity(user, before.opportunity.id, {
        type: activityTypeFor(before.kind),
        title: before.title,
        body: input.outcome ?? before.note ?? "",
      });
    }
  }
  return task;
}

export async function reopenTask(user: SessionUser, rawId: unknown) {
  const db = tenantDb(user.organisationId);
  const before = await changeableTask(user, rawId);
  if (!before.doneAt) return before;
  return withAudit<TaskRow>(
    {
      actor: user,
      entity: "Task",
      entityId: before.id,
      action: "UPDATE",
      before: audited(before),
      after: (t: TaskRow) => audited(t),
    },
    () => db.task.update({ where: { id: before.id }, data: { doneAt: null }, select: TASK_SELECT }),
  );
}

export async function deleteTask(user: SessionUser, rawId: unknown) {
  const db = tenantDb(user.organisationId);
  const before = await changeableTask(user, rawId);
  await withAudit(
    { actor: user, entity: "Task", entityId: before.id, action: "DELETE", before: audited(before) },
    () => db.task.delete({ where: { id: before.id } }),
  );
  return { id: before.id };
}

/** How long a deleted task can still be put back with Undo. */
export const RESTORE_WINDOW_MS = 30 * 60_000;

const GONE = "That task can't be brought back any more.";

/** A deleted task as the audit log kept it. */
const deletedTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(TaskKind),
  note: z.string().nullable(),
  dueAt: z.coerce.date(),
  doneAt: z.coerce.date().nullable(),
  ownerId: z.string(),
  createdById: z.string().nullable().optional(),
  source: z.enum(TaskSource).optional(),
  createdAt: z.coerce.date().optional(),
  leadId: z.string().nullable(),
  opportunityId: z.string().nullable(),
  accountId: z.string().nullable(),
});

/**
 * Undo of a delete: puts the task back as it was, with the same id. Only the person who deleted
 * it, within half an hour, and only while they may still change it on a record they can open.
 * The task comes from the audit log, never from what the browser sends.
 */
export async function restoreTask(
  user: SessionUser,
  rawId: unknown,
  now: Date = new Date(),
): Promise<TaskRow> {
  const db = tenantDb(user.organisationId);
  assertWorks(user);
  const id = parseInput(taskIdSchema, rawId);
  const readFilter = await taskReadFilter(user);
  const existing = await db.task.findFirst({ where: { AND: [readFilter, { id }] }, select: TASK_SELECT });
  if (existing) return existing;
  const deleted = await db.auditLog.findFirst({
    where: {
      entity: "Task",
      entityId: id,
      action: "DELETE",
      actorId: user.id,
      at: { gte: new Date(now.getTime() - RESTORE_WINDOW_MS) },
    },
    orderBy: { at: "desc" },
    select: { before: true },
  });
  const snapshot = deletedTaskSchema.safeParse(deleted?.before);
  if (!snapshot.success || snapshot.data.id !== id) throw new AppError("NOT_FOUND", GONE);
  const s = snapshot.data;
  const subject: TaskSubject | null = s.leadId
    ? { type: "lead", id: s.leadId }
    : s.opportunityId
      ? { type: "opportunity", id: s.opportunityId }
      : s.accountId
        ? { type: "account", id: s.accountId }
        : null;
  if (!subject || !(await findSubject(db, user, subject))) {
    throw new AppError("NOT_FOUND", "That record isn't available.");
  }
  const createdById = s.createdById ?? null;
  if (!canChangeTask(user, { ownerId: s.ownerId, createdById })) {
    throw new AppError("FORBIDDEN", "Only the task's owner or a manager can change it.");
  }
  if (s.ownerId !== user.id) await assertCanOwnTask(db, s.ownerId);
  return withAudit<TaskRow>(
    {
      actor: user,
      entity: "Task",
      entityId: id,
      action: "CREATE",
      after: (t: TaskRow) => audited(t),
    },
    () =>
      db.task.create({
        data: {
          id,
          title: s.title,
          kind: s.kind,
          note: s.note,
          dueAt: s.dueAt,
          doneAt: s.doneAt,
          ownerId: s.ownerId,
          createdById,
          source: s.source ?? TaskSource.MANUAL,
          ...(s.createdAt ? { createdAt: s.createdAt } : {}),
          // Its reminder is not sent a second time.
          dueNotifiedAt: s.dueAt.getTime() <= now.getTime() ? now : null,
          ...subjectWhere(subject),
        },
        select: TASK_SELECT,
      }),
  );
}

/**
 * Tells the user about their own open tasks whose time has come, once each. Called when the
 * bell refreshes (so it lands within a minute of the due time while they are in the app) and
 * by the nightly job for everyone. Never throws: a reminder is a side effect.
 */
export async function sweepDueTasks(
  organisationId: string,
  ownerId: string | null,
  now: Date = new Date(),
): Promise<number> {
  try {
    const db = tenantDb(organisationId);
    const due = await db.task.findMany({
      where: {
        ...(ownerId ? { ownerId } : {}),
        doneAt: null,
        dueNotifiedAt: null,
        dueAt: { lte: now },
      },
      select: TASK_SELECT,
      orderBy: { dueAt: "asc" },
      take: 200,
    });
    if (!due.length) return 0;
    // Claim them first: two sweeps at once then notify once, not twice.
    const sent: TaskRow[] = [];
    for (const task of due) {
      const claimed = await db.task.updateMany({
        where: { id: task.id, dueNotifiedAt: null },
        data: { dueNotifiedAt: now },
      });
      if (claimed.count) sent.push(task);
    }
    const { timeZone } = await getOrganisationLocale(organisationId);
    return createNotifications(
      organisationId,
      sent.map((t) => taskDue({ ...t, title: cleanTaskTitle(t.title) || t.title }, timeZone)),
      null,
    );
  } catch {
    return 0;
  }
}
