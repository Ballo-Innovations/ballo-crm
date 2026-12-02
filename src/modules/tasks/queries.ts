// tasks module - reads. A task is visible to whoever can open the record it sits on.

import "server-only";

import type { Prisma } from "@prisma/client";

import { accountReadFilter, opportunityReadFilter, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { leadReadFilter, listLeadOwnerOptions } from "@/modules/pipeline/queries";
import { canEditLead, canEditOpportunity } from "@/modules/pipeline/service";

import {
  bucketOf,
  canAssignTasks,
  canChangeTask,
  canWorkTasks,
  isOverdue,
  sortTasks,
} from "./service";
import type { TaskBucket, TaskPanelData, TaskScope, TaskSubject, TaskView } from "./types";

/** Tasks on records the user can open: the role filter of each kind of record, joined. */
export async function taskReadFilter(user: RbacUser): Promise<Prisma.TaskWhereInput> {
  return {
    OR: [
      { lead: await leadReadFilter(user) },
      { opportunity: opportunityReadFilter(user) },
      { account: accountReadFilter(user) },
    ],
  };
}

export const TASK_SELECT = {
  id: true,
  title: true,
  kind: true,
  note: true,
  dueAt: true,
  doneAt: true,
  ownerId: true,
  createdById: true,
  owner: { select: { id: true, name: true } },
  lead: { select: { id: true, company: true } },
  opportunity: { select: { id: true, name: true } },
  account: { select: { id: true, name: true } },
} as const;

export type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

function subjectOf(row: TaskRow): TaskView["subject"] {
  if (row.lead) {
    return {
      type: "lead",
      id: row.lead.id,
      label: row.lead.company,
      href: `/leads?open=${row.lead.id}`,
    };
  }
  if (row.opportunity) {
    return {
      type: "opportunity",
      id: row.opportunity.id,
      label: row.opportunity.name,
      href: `/pipeline?open=${row.opportunity.id}`,
    };
  }
  // The database check guarantees one of the three.
  const account = row.account!;
  return {
    type: "account",
    id: account.id,
    label: account.name,
    href: `/accounts?open=${account.id}`,
  };
}

export function toTaskView(row: TaskRow, user: RbacUser, now: Date = new Date()): TaskView {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    note: row.note,
    dueAt: row.dueAt.toISOString(),
    doneAt: row.doneAt?.toISOString() ?? null,
    overdue: isOverdue(row, now),
    owner: row.owner,
    subject: subjectOf(row),
    canChange: canChangeTask(user, row),
  };
}

/** The column a subject is stored in, with its id. */
export function subjectWhere(
  subject: TaskSubject,
): { leadId: string } | { opportunityId: string } | { accountId: string } {
  if (subject.type === "lead") return { leadId: subject.id };
  if (subject.type === "opportunity") return { opportunityId: subject.id };
  return { accountId: subject.id };
}

/**
 * The record a task would sit on, if the user can open it: what they may do there. Null when
 * it does not exist, belongs to another organisation or is outside their role's view.
 */
export async function findSubject(
  db: TenantClient,
  user: RbacUser,
  subject: TaskSubject,
): Promise<{ canAdd: boolean; canLogActivity: boolean } | null> {
  const works = canWorkTasks(user);
  if (subject.type === "lead") {
    const lead = await db.lead.findFirst({
      where: { AND: [await leadReadFilter(user), { id: subject.id }] },
      select: { ownerId: true, status: true },
    });
    if (!lead) return null;
    // A converted lead is closed: its follow-up continues on the deal.
    return { canAdd: works && canEditLead(user, lead), canLogActivity: false };
  }
  if (subject.type === "opportunity") {
    const opp = await db.opportunity.findFirst({
      where: { id: subject.id, ...opportunityReadFilter(user) },
      select: { ownerId: true },
    });
    if (!opp) return null;
    return { canAdd: works, canLogActivity: canEditOpportunity(user, opp) };
  }
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: subject.id }] },
    select: { id: true },
  });
  return account ? { canAdd: works, canLogActivity: false } : null;
}

/** How many finished tasks a record's panel keeps showing. */
const DONE_SHOWN = 10;

/** A record's tasks for its drawer: every open one, then the latest finished. Null when hidden. */
export async function getTaskPanel(
  user: RbacUser,
  subject: TaskSubject,
  now: Date = new Date(),
): Promise<TaskPanelData | null> {
  const db = tenantDb(user.organisationId);
  const found = await findSubject(db, user, subject);
  if (!found) return null;
  const where = subjectWhere(subject);
  const [open, done, owners] = await Promise.all([
    db.task.findMany({ where: { ...where, doneAt: null }, select: TASK_SELECT, take: 200 }),
    db.task.findMany({
      where: { ...where, doneAt: { not: null } },
      select: TASK_SELECT,
      orderBy: { doneAt: "desc" },
      take: DONE_SHOWN,
    }),
    canAssignTasks(user) ? listLeadOwnerOptions(user) : Promise.resolve([]),
  ]);
  return {
    tasks: sortTasks([...open, ...done]).map((row) => toTaskView(row, user, now)),
    canAdd: found.canAdd,
    owners,
    canLogActivity: found.canLogActivity,
  };
}

export type MyTasks = {
  buckets: Record<TaskBucket, TaskView[]>;
  /** Whether the Team view is offered (managers and admins). */
  canSeeTeam: boolean;
  scope: TaskScope;
};

/**
 * The Tasks page: the user's own tasks, or for a manager or admin everyone's on the records
 * they can open, grouped overdue, today, upcoming and recently done.
 */
export async function listMyTasks(
  user: RbacUser,
  requested: TaskScope = "mine",
  now: Date = new Date(),
): Promise<MyTasks> {
  const db = tenantDb(user.organisationId);
  const canSeeTeam = canAssignTasks(user);
  const scope: TaskScope = requested === "team" && canSeeTeam ? "team" : "mine";
  const visible: Prisma.TaskWhereInput = {
    AND: [await taskReadFilter(user), scope === "mine" ? { ownerId: user.id } : {}],
  };
  const [open, done] = await Promise.all([
    db.task.findMany({
      where: { AND: [visible, { doneAt: null }] },
      select: TASK_SELECT,
      orderBy: { dueAt: "asc" },
      take: 300,
    }),
    db.task.findMany({
      where: { AND: [visible, { doneAt: { not: null } }] },
      select: TASK_SELECT,
      orderBy: { doneAt: "desc" },
      take: 20,
    }),
  ]);
  const buckets: MyTasks["buckets"] = { overdue: [], today: [], upcoming: [], done: [] };
  for (const row of [...open, ...done])
    buckets[bucketOf(row, now)].push(toTaskView(row, user, now));
  return { buckets, canSeeTeam, scope };
}

/** The user's own overdue tasks on records they can still open: the count on the Tasks button. */
export async function countOverdueTasks(user: RbacUser, now: Date = new Date()): Promise<number> {
  const db = tenantDb(user.organisationId);
  return db.task.count({
    where: {
      AND: [await taskReadFilter(user), { ownerId: user.id, doneAt: null, dueAt: { lt: now } }],
    },
  });
}
