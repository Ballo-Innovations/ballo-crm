// tasks module - pure rules: overdue, the next step, who may change a task, due times.

import type { EngagementType, TaskKind } from "@prisma/client";

import type { Role } from "@/lib/auth-session";
import { DEFAULT_TIME_ZONE, toISODate } from "@/lib/dates";
import { scopeFor } from "@/lib/rbac";

import type { NextStep, TaskBucket } from "./types";

type Timed = { dueAt: Date; doneAt: Date | null };
type Actor = { id: string; role: Role };

/** An open task whose time has passed. */
export function isOverdue(task: Timed, now: Date = new Date()): boolean {
  return task.doneAt === null && task.dueAt.getTime() < now.getTime();
}

/** The count on the Tasks button: nothing at zero, "9+" past nine. */
export function overdueBadge(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

/** Where a task sits on the Tasks page. "Today" is the calendar day in the organisation's zone. */
export function bucketOf(
  task: Timed,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): TaskBucket {
  if (task.doneAt) return "done";
  if (isOverdue(task, now)) return "overdue";
  return toISODate(task.dueAt, { timeZone }) === toISODate(now, { timeZone })
    ? "today"
    : "upcoming";
}

/** Open tasks by due time, then finished ones with the most recently finished first. */
export function sortTasks<T extends Timed>(tasks: readonly T[]): T[] {
  return [...tasks].sort((a, b) => {
    if (!a.doneAt && !b.doneAt) return a.dueAt.getTime() - b.dueAt.getTime();
    if (a.doneAt && b.doneAt) return b.doneAt.getTime() - a.doneAt.getTime();
    return a.doneAt ? 1 : -1;
  });
}

/** A record's next step: its earliest open task. */
export function nextStepOf<T extends Timed>(tasks: readonly T[]): T | null {
  return sortTasks(tasks.filter((t) => !t.doneAt))[0] ?? null;
}

/** Managers and admins (edit scope "all") may give a task to someone else. */
export function canAssignTasks(user: { role: Role }): boolean {
  return scopeFor(user.role, "records.edit") === "all";
}

/** Whether this role works records at all, so may add tasks to the ones it can open. */
export function canWorkTasks(user: { role: Role }): boolean {
  return scopeFor(user.role, "records.edit") !== "none";
}

/**
 * The task's owner after a save. A rep's task is their own and stays theirs; a manager or admin
 * may pick anyone, and saying nothing keeps the current owner (themselves for a new task).
 */
export function resolveTaskOwner(
  user: Actor,
  current: string | undefined,
  requested: string | undefined,
): string {
  if (canAssignTasks(user) && requested) return requested;
  return current ?? user.id;
}

/** The owner, whoever created it, and managers and admins may edit, finish or delete a task. */
export function canChangeTask(
  user: Actor,
  task: { ownerId: string; createdById: string | null },
): boolean {
  if (!canWorkTasks(user)) return false;
  if (canAssignTasks(user)) return true;
  return task.ownerId === user.id || task.createdById === user.id;
}

/** What a finished task is logged as on the timeline. */
export function activityTypeFor(
  kind: TaskKind,
): Extract<EngagementType, "CALL" | "MEETING" | "NOTE"> {
  return kind === "CALL" ? "CALL" : kind === "MEETING" ? "MEETING" : "NOTE";
}

/** Minutes the zone is ahead of UTC at this instant. */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** A date ("2026-12-10") and time ("09:30") on the wall clock of a zone, as the UTC instant. */
export function zonedToUtc(date: string, time: string, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const wall = new Date(`${date}T${time}:00Z`).getTime();
  // The offset at the wall time read as UTC is right except within hours of a clock change;
  // a second pass with the first answer settles those.
  let utc = wall - offsetMinutes(new Date(wall), timeZone) * 60_000;
  utc = wall - offsetMinutes(new Date(utc), timeZone) * 60_000;
  return new Date(utc);
}

/** The date and time fields for editing a task, in the zone. */
export function dueFields(
  dueAt: Date | string,
  timeZone: string = DEFAULT_TIME_ZONE,
): { dueDate: string; dueTime: string } {
  const at = new Date(dueAt);
  const shifted = new Date(at.getTime() + offsetMinutes(at, timeZone) * 60_000).toISOString();
  return { dueDate: shifted.slice(0, 10), dueTime: shifted.slice(11, 16) };
}

/** Reads a record's next step alongside the record: its earliest open task. */
export const NEXT_STEP_SELECT = {
  where: { doneAt: null },
  orderBy: { dueAt: "asc" },
  take: 1,
  select: { title: true, dueAt: true },
} as const;

export function toNextStep(
  tasks: readonly { title: string; dueAt: Date }[],
  now: Date = new Date(),
): NextStep | null {
  const first = tasks[0];
  if (!first) return null;
  return {
    title: first.title,
    dueAt: first.dueAt.toISOString(),
    overdue: first.dueAt.getTime() < now.getTime(),
  };
}
