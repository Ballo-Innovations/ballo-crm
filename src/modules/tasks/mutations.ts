// tasks module - writes. Each takes the signed-in user explicitly so it can be tested against a
// real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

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
import { activityTypeFor, canChangeTask, canWorkTasks, resolveTaskOwner } from "./service";
import {
  completeTaskSchema,
  taskIdSchema,
  taskInputSchema,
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

const audited = (row: TaskRow) => ({
  id: row.id,
  title: row.title,
  kind: row.kind,
  note: row.note,
  dueAt: row.dueAt,
  doneAt: row.doneAt,
  ownerId: row.ownerId,
  leadId: row.lead?.id ?? null,
  opportunityId: row.opportunity?.id ?? null,
  accountId: row.account?.id ?? null,
});

export async function createTask(user: SessionUser, rawSubject: unknown, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertWorks(user);
  const subject: TaskSubject = parseInput(taskSubjectSchema, rawSubject);
  const found = await findSubject(db, user, subject);
  if (!found) throw new AppError("NOT_FOUND", "That record isn't available.");
  if (!found.canAdd) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can add a task here.");
  }
  const { ownerId: requested, ...data } = parseInput(taskInputSchema, raw);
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
  await createNotification(
    user.organisationId,
    taskAssigned(task, user, (await getOrganisationLocale(user.organisationId)).timeZone),
    user.id,
  );
  return task;
}

export async function updateTask(user: SessionUser, rawId: unknown, raw: unknown) {
  const db = tenantDb(user.organisationId);
  const before = await changeableTask(user, rawId);
  const { ownerId: requested, ...data } = parseInput(taskInputSchema, raw);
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
    await createNotification(
      user.organisationId,
      taskAssigned(task, user, (await getOrganisationLocale(user.organisationId)).timeZone),
      user.id,
    );
  }
  return task;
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
      sent.map((t) => taskDue(t, timeZone)),
      null,
    );
  } catch {
    return 0;
  }
}
