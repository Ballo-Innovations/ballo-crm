// tasks module - pure rules: overdue, the agenda's groups and labels, moving a task, the week
// planner's days, how to reach the person, who may change a task, due times.

import { TaskKind, type EngagementType } from "@prisma/client";

import type { Role } from "@/lib/auth-session";
import { DEFAULT_TIME_ZONE, formatTime, toISODate } from "@/lib/dates";
import { scopeFor } from "@/lib/rbac";

import type { NextStep, SubjectType, TaskBucket, TaskGroup, TaskPerson } from "./types";

type Timed = { dueAt: Date; doneAt: Date | null };
type Actor = { id: string; role: Role };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The start of the working day: tasks with no time, tomorrow's and next week's. */
const MORNING = "09:00";
/** "Later today" is the end of the working day. */
const EVENING = "17:00";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LONG_WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/** An open task whose time has passed. */
export function isOverdue(task: Timed, now: Date = new Date()): boolean {
  return task.doneAt === null && task.dueAt.getTime() < now.getTime();
}

/** The count on the Tasks button: nothing at zero, "9+" past nine. */
export function overdueBadge(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

// ---------- titles ----------

/**
 * Bullets, dashes and arrows typed or pasted in front of a title ("- Do followup", "• Call
 * Mutale"), written as escapes so no long dash sits in the code.
 */
const LEADING_MARKS = /^[\s\-*+>·‐-―•‣⁃−▪●◦]+/;

/** A title as it should read: no stray bullet or dash in front, single spaces, trimmed. */
export function cleanTaskTitle(title: string): string {
  return title.replace(LEADING_MARKS, "").replace(/\s+/g, " ").trim();
}

// ---------- calendar days in the organisation's zone ----------

/** The calendar day ("2026-12-15") an instant falls on in the zone. */
export function dayOf(at: Date | string, timeZone: string = DEFAULT_TIME_ZONE): string {
  return toISODate(at, { timeZone });
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

/** Whole days from one calendar day to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round(dayNumber(to) - dayNumber(from));
}

/** 0 for Monday to 6 for Sunday: the week starts on Monday. */
export function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function mondayOf(day: string): string {
  return addDays(day, -weekdayIndex(day));
}

/** A real calendar date written "2026-12-14". */
export function isRealDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function dayParts(day: string): { y: number; m: number; d: number } {
  const [y, m, d] = day.split("-").map(Number);
  return { y, m, d };
}

/** "Thu 17 Dec", with the year when it is not the year of `today` ("Mon 4 Jan 2027"). */
export function dayLabel(day: string, today?: string): string {
  const { y, m, d } = dayParts(day);
  const label = `${WEEKDAYS[weekdayIndex(day)]} ${d} ${MONTHS[m - 1]}`;
  return today && dayParts(today).y !== y ? `${label} ${y}` : label;
}

/** "Wednesday 16 Dec", for a screen reader. */
export function longDayLabel(day: string): string {
  const { m, d } = dayParts(day);
  return `${LONG_WEEKDAYS[weekdayIndex(day)]} ${d} ${MONTHS[m - 1]}`;
}

/** "Thu 17" for a column header and the tray. */
export function shortDayLabel(day: string): string {
  return `${WEEKDAYS[weekdayIndex(day)]} ${dayParts(day).d}`;
}

/** "10:40" on the zone's clock. */
export function timeOf(at: Date | string, timeZone: string = DEFAULT_TIME_ZONE): string {
  return formatTime(at, { timeZone, homeZone: timeZone });
}

/** "today, 10:40", "tomorrow, 09:00", "yesterday, 16:00" or "Thu 17 Dec, 09:00". */
export function whenLabel(at: Date | string, now: Date, timeZone: string = DEFAULT_TIME_ZONE) {
  const today = dayOf(now, timeZone);
  const day = dayOf(at, timeZone);
  const gap = daysBetween(today, day);
  const name =
    gap === 0 ? "today" : gap === 1 ? "tomorrow" : gap === -1 ? "yesterday" : dayLabel(day, today);
  return `${name}, ${timeOf(at, timeZone)}`;
}

/** The last part of a zone's name, for "Lusaka time": "America/New_York" is "New York". */
export function zoneCity(timeZone: string): string {
  return (timeZone.split("/").pop() ?? timeZone).replace(/_/g, " ");
}

// ---------- the agenda ----------

/**
 * Where a task sits in the agenda, by the calendar in the organisation's zone: overdue, today,
 * tomorrow, the rest of this week (the week ends on Sunday), later, or done.
 */
export function groupOf(
  task: Timed,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): TaskGroup {
  if (task.doneAt) return "done";
  if (isOverdue(task, now)) return "overdue";
  const today = dayOf(now, timeZone);
  const gap = daysBetween(today, dayOf(task.dueAt, timeZone));
  if (gap <= 0) return "today";
  if (gap === 1) return "tomorrow";
  return gap <= 6 - weekdayIndex(today) ? "week" : "later";
}

/** The four groups the offline copy keeps: the agenda's middle three are "upcoming". */
export function bucketOf(
  task: Timed,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): TaskBucket {
  const group = groupOf(task, now, timeZone);
  return group === "tomorrow" || group === "week" || group === "later" ? "upcoming" : group;
}

/** Open tasks by due time, then finished ones with the most recently finished first. */
export function sortTasks<T extends Timed>(tasks: readonly T[]): T[] {
  return [...tasks].sort((a, b) => {
    if (!a.doneAt && !b.doneAt) return a.dueAt.getTime() - b.dueAt.getTime();
    if (a.doneAt && b.doneAt) return b.doneAt.getTime() - a.doneAt.getTime();
    return a.doneAt ? 1 : -1;
  });
}

/** Every task in its group, each group in order. */
export function groupTasks<T extends Timed>(
  tasks: readonly T[],
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): Record<TaskGroup, T[]> {
  const out: Record<TaskGroup, T[]> = {
    overdue: [],
    today: [],
    tomorrow: [],
    week: [],
    later: [],
    done: [],
  };
  for (const task of sortTasks(tasks)) out[groupOf(task, now, timeZone)].push(task);
  return out;
}

/** "Thu 17 to Sun 20 Dec", or "Thu 31 Dec to Sun 3 Jan" across a month. */
function dayRange(from: string, to: string, today: string): string {
  const a = dayParts(from);
  const b = dayParts(to);
  if (a.y === b.y && a.m === b.m) return `${shortDayLabel(from)} to ${dayLabel(to, today)}`;
  return `${dayLabel(from, today)} to ${dayLabel(to, today)}`;
}

/** The line beside a group's name: its day or days. */
export function groupHint(
  group: TaskGroup,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  const today = dayOf(now, timeZone);
  const sunday = addDays(today, 6 - weekdayIndex(today));
  switch (group) {
    case "today":
      return dayLabel(today);
    case "tomorrow":
      return dayLabel(addDays(today, 1), today);
    case "week": {
      const from = addDays(today, 2);
      return daysBetween(from, sunday) >= 0 ? dayRange(from, sunday, today) : "";
    }
    case "later":
      return `From ${dayLabel(addDays(sunday, 1), today)}`;
    case "done":
      return "Last 7 days";
    default:
      return "";
  }
}

/** How late a task is: "40m", "2h 30m", "3h", "2d". */
export function lateBy(dueAt: Date, now: Date): string {
  const m = Math.max(1, Math.round((now.getTime() - dueAt.getTime()) / MINUTE));
  if (m < 60) return `${m}m`;
  if (m < 600) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h}h ${r}m` : `${h}h`;
  }
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

export type DueTone = "late" | "soon" | "plain" | "done";

/**
 * The due chip on a row, read with its group: "Overdue 2d", "10:30, in 40m" when it is within
 * the hour, "11:30" today or tomorrow, "Thu 09:00" this week, "Mon 4 Jan" later, "Done 09:12".
 */
export function dueChip(
  task: Timed,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): { text: string; tone: DueTone } {
  const today = dayOf(now, timeZone);
  if (task.doneAt) {
    const doneDay = dayOf(task.doneAt, timeZone);
    const gap = daysBetween(today, doneDay);
    const when =
      gap === 0
        ? timeOf(task.doneAt, timeZone)
        : gap === -1
          ? "yesterday"
          : dayLabel(doneDay, today);
    return { text: `Done ${when}`, tone: "done" };
  }
  if (isOverdue(task, now)) return { text: `Overdue ${lateBy(task.dueAt, now)}`, tone: "late" };
  const group = groupOf(task, now, timeZone);
  const time = timeOf(task.dueAt, timeZone);
  if (group === "today") {
    // Within the hour it says how soon: "10:30, in 40m".
    const minutes = Math.max(1, Math.round((task.dueAt.getTime() - now.getTime()) / MINUTE));
    if (minutes > 60) return { text: time, tone: "plain" };
    return { text: `${time}, in ${minutes < 60 ? `${minutes}m` : "1h"}`, tone: "soon" };
  }
  if (group === "tomorrow") return { text: time, tone: "plain" };
  const day = dayOf(task.dueAt, timeZone);
  if (group === "week") return { text: `${WEEKDAYS[weekdayIndex(day)]} ${time}`, tone: "plain" };
  return { text: dayLabel(day, today), tone: "plain" };
}

/** Today's progress line: done today out of everything due by today, and how many are late. */
export function todayProgress(
  tasks: readonly Timed[],
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): { done: number; total: number; overdue: number } {
  const today = dayOf(now, timeZone);
  let done = 0;
  let open = 0;
  let overdue = 0;
  for (const task of tasks) {
    if (task.doneAt) {
      if (dayOf(task.doneAt, timeZone) === today) done += 1;
    } else if (isOverdue(task, now)) overdue += 1;
    else if (dayOf(task.dueAt, timeZone) === today) open += 1;
  }
  return { done, total: done + open + overdue, overdue };
}

/** The Done group reaches back to midnight six days ago: the last 7 days, today included. */
export function doneSince(now: Date, timeZone: string = DEFAULT_TIME_ZONE): Date {
  return zonedToUtc(addDays(dayOf(now, timeZone), -6), "00:00", timeZone);
}

/** Search looks at the task's title, its record's name and the person to contact. */
export function matchesTaskSearch(
  task: { title: string; subject: { label: string }; person: { name: string } | null },
  q: string,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return `${task.title} ${task.subject.label} ${task.person?.name ?? ""}`
    .toLowerCase()
    .includes(needle);
}

/** Open tasks per kind, and all of them, for the kind tabs. */
export function kindCounts(
  tasks: readonly { kind: TaskKind; doneAt: unknown }[],
): Record<TaskKind | "ALL", number> {
  const counts = { ALL: 0 } as Record<TaskKind | "ALL", number>;
  for (const kind of Object.values(TaskKind)) counts[kind] = 0;
  for (const task of tasks) {
    if (task.doneAt) continue;
    counts.ALL += 1;
    counts[task.kind] += 1;
  }
  return counts;
}

/** After a task is finished: the record's next open task, if it already has one. */
export function nextOpenTask<
  T extends Timed & { id: string; subject: { type: string; id: string } },
>(tasks: readonly T[], finished: { id: string; subject: { type: string; id: string } }): T | null {
  const same = tasks.filter(
    (t) =>
      !t.doneAt &&
      t.id !== finished.id &&
      t.subject.type === finished.subject.type &&
      t.subject.id === finished.subject.id,
  );
  return sortTasks(same)[0] ?? null;
}

// ---------- moving a task ----------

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

/** The next whole step of the zone's clock at or after the instant (every 30 minutes: 10:30). */
export function roundUpTo(at: Date, minutes: number, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const step = minutes * MINUTE;
  const offset = offsetMinutes(at, timeZone) * MINUTE;
  return new Date(Math.ceil((at.getTime() + offset) / step) * step - offset);
}

export type MoveOption = {
  key: "hour" | "later" | "tomorrow" | "nextWeek";
  label: string;
  /** The time it moves to, in a few words: "17:00", "Wed 09:00". */
  hint: string;
  at: Date;
};

/**
 * Snooze a task: in an hour, later today (while 17:00 is at least an hour away), tomorrow
 * morning or next Monday morning. An option that lands on the task's own time is left out.
 */
export function snoozeOptions(
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
  current?: Date | null,
): MoveOption[] {
  const today = dayOf(now, timeZone);
  const tomorrow = addDays(today, 1);
  const nextMonday = addDays(today, 7 - weekdayIndex(today));
  const hour = roundUpTo(new Date(now.getTime() + HOUR), 5, timeZone);
  const evening = zonedToUtc(today, EVENING, timeZone);
  const options: MoveOption[] = [
    { key: "hour", label: "In 1 hour", hint: timeOf(hour, timeZone), at: hour },
  ];
  if (evening.getTime() - now.getTime() >= HOUR) {
    options.push({ key: "later", label: "Later today", hint: EVENING, at: evening });
  }
  options.push({
    key: "tomorrow",
    label: "Tomorrow",
    hint: `${WEEKDAYS[weekdayIndex(tomorrow)]} ${MORNING}`,
    at: zonedToUtc(tomorrow, MORNING, timeZone),
  });
  options.push({
    key: "nextWeek",
    label: "Next week",
    hint: `${dayLabel(nextMonday, today)}, ${MORNING}`,
    at: zonedToUtc(nextMonday, MORNING, timeZone),
  });
  // On a Sunday tomorrow is next week: offer it once.
  const seen = new Set<number>();
  return options.filter((o) => {
    const t = o.at.getTime();
    if (seen.has(t) || (current && current.getTime() === t)) return false;
    seen.add(t);
    return true;
  });
}

/** Reschedule every overdue task at once: later today, tomorrow or next week. */
export function rescheduleAllOptions(
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): MoveOption[] {
  return snoozeOptions(now, timeZone).filter((o) => o.key !== "hour");
}

/**
 * The same wall-clock time on another day (a card dragged to another day keeps its time). A time
 * that has already gone moves to the next half hour instead.
 */
export function moveToDay(
  dueAt: Date,
  day: string,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): Date {
  const at = zonedToUtc(day, dueFields(dueAt, timeZone).dueTime, timeZone);
  return at.getTime() < now.getTime() ? roundUpTo(now, 30, timeZone) : at;
}

/**
 * The When chips in the task form: today at 17:00 (while that is still ahead), tomorrow, three
 * days on and next Monday, each at 09:00, a day offered once.
 */
export function quickDueOptions(
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): { label: string; dueDate: string; dueTime: string }[] {
  const today = dayOf(now, timeZone);
  const out: { label: string; dueDate: string; dueTime: string }[] = [];
  if (zonedToUtc(today, EVENING, timeZone).getTime() > now.getTime()) {
    out.push({ label: `Today, ${EVENING}`, dueDate: today, dueTime: EVENING });
  }
  const tomorrow = addDays(today, 1);
  out.push({ label: `Tomorrow, ${MORNING}`, dueDate: tomorrow, dueTime: MORNING });
  for (const day of [addDays(today, 3), addDays(today, 7 - weekdayIndex(today))]) {
    if (out.some((o) => o.dueDate === day)) continue;
    out.push({ label: `${dayLabel(day, today)}, ${MORNING}`, dueDate: day, dueTime: MORNING });
  }
  return out;
}

// ---------- the week planner ----------

/**
 * The Monday of the week to show: the week of `requested` ("?week=2026-12-21", any day of it)
 * when that is a real date, otherwise this week.
 */
export function weekStart(
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
  requested?: string | null,
): string {
  if (requested && isRealDay(requested)) return mondayOf(requested);
  return mondayOf(dayOf(now, timeZone));
}

/**
 * A task started from a day in the planner: 09:00 that day, or 17:00 today; once that time has
 * gone, the next half hour.
 */
export function newTaskDue(day: string, now: Date, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const today = dayOf(now, timeZone);
  const at = zonedToUtc(day, day === today ? EVENING : MORNING, timeZone);
  return at.getTime() > now.getTime() ? at : roundUpTo(now, 30, timeZone);
}

/** Monday to Sunday. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** "14 to 20 Dec 2026", "30 Nov to 6 Dec 2026", "28 Dec 2026 to 3 Jan 2027". */
export function weekRangeLabel(monday: string): string {
  const sunday = addDays(monday, 6);
  const a = dayParts(monday);
  const b = dayParts(sunday);
  if (a.y !== b.y) return `${a.d} ${MONTHS[a.m - 1]} ${a.y} to ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${MONTHS[a.m - 1]} to ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  return `${a.d} to ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
}

/** The week's span as UTC instants: Monday 00:00 to the next Monday 00:00 in the zone. */
export function weekWindow(
  monday: string,
  timeZone: string = DEFAULT_TIME_ZONE,
): { from: Date; to: Date } {
  return {
    from: zonedToUtc(monday, "00:00", timeZone),
    to: zonedToUtc(addDays(monday, 7), "00:00", timeZone),
  };
}

/** Where a card goes in the planner: the day it is due or was done; overdue ones go to the tray. */
export function plannerSlot(
  task: Timed,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): string | "overdue" {
  if (task.doneAt) return dayOf(task.doneAt, timeZone);
  if (isOverdue(task, now)) return "overdue";
  return dayOf(task.dueAt, timeZone);
}

/**
 * "Move to another day, same time": the days left in this week and next Monday, without the
 * day the task is already on.
 */
export function dayMoveOptions(
  task: Timed,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): { day: string; label: string }[] {
  const today = dayOf(now, timeZone);
  const current = isOverdue(task, now) ? null : dayOf(task.dueAt, timeZone);
  const sunday = addDays(today, 6 - weekdayIndex(today));
  const out: { day: string; label: string }[] = [];
  for (let day = today; daysBetween(day, sunday) >= 0; day = addDays(day, 1)) {
    const gap = daysBetween(today, day);
    out.push({
      day,
      label:
        gap === 0
          ? `Today, ${shortDayLabel(day)}`
          : gap === 1
            ? `Tomorrow, ${shortDayLabel(day)}`
            : longDayLabel(day),
    });
  }
  const nextMonday = addDays(sunday, 1);
  out.push({ day: nextMonday, label: `Next week, ${dayLabel(nextMonday, today)}` });
  return out.filter((o) => o.day !== current);
}

// ---------- reaching the person ----------

export type TaskReach = {
  kind: "call" | "email" | "whatsapp" | "join";
  label: string;
  /** What a screen reader hears: "Call Agnes Phiri on +260 95 555 0114". */
  aria: string;
  href: string;
  /** Opens in a new tab (WhatsApp, a video call). */
  external: boolean;
};

/**
 * The one button for the task's kind: Call (the phone's dialer), Email (the message composer:
 * the lead's Reach out, or the contact's conversation), WhatsApp (wa.me) or Join (the video call
 * link in a meeting's note). None when there is nobody to reach that way, or the task is done.
 */
export function reachFor(task: {
  kind: TaskKind;
  doneAt: unknown;
  person: TaskPerson | null;
  meetingUrl: string | null;
  subject: { type: SubjectType; id: string };
}): TaskReach | null {
  if (task.doneAt) return null;
  const p = task.person;
  if (task.kind === TaskKind.CALL && p?.phone) {
    return {
      kind: "call",
      label: "Call",
      aria: `Call ${p.name} on ${p.phone}`,
      href: `tel:${p.phone.replace(/[^\d+]/g, "")}`,
      external: false,
    };
  }
  if (task.kind === TaskKind.MESSAGE && p?.phone) {
    return {
      kind: "whatsapp",
      label: "WhatsApp",
      aria: `WhatsApp ${p.name} on ${p.phone}`,
      href: `https://wa.me/${p.phone.replace(/\D/g, "")}`,
      external: true,
    };
  }
  if (task.kind === TaskKind.EMAIL && p?.email) {
    const href =
      task.subject.type === "lead"
        ? `/leads?open=${task.subject.id}`
        : p.contactId
          ? `/messages?c=${p.contactId}`
          : `mailto:${p.email}`;
    return { kind: "email", label: "Email", aria: `Email ${p.name}`, href, external: false };
  }
  if (task.kind === TaskKind.MEETING && task.meetingUrl) {
    return {
      kind: "join",
      label: "Join",
      aria: "Join the video call",
      href: task.meetingUrl,
      external: true,
    };
  }
  return null;
}

const WEB_LINK = /\bhttps?:\/\/[^\s<>"')]+/i;
const MEETING_LINK =
  /\b(?:[a-z0-9-]+\.)*(?:meet\.[a-z0-9-]+(?:\.[a-z0-9-]+)+|zoom\.us|teams\.microsoft\.com|teams\.live\.com|whereby\.com|webex\.com)\/[^\s<>"')]+/i;

/** The video call link in a meeting's note: any web link, or a bare meeting address. */
export function meetingUrlOf(note: string | null): string | null {
  if (!note) return null;
  const found = WEB_LINK.exec(note)?.[0] ?? MEETING_LINK.exec(note)?.[0];
  if (!found) return null;
  const link = found.replace(/[.,;:!?]+$/, "");
  return /^https?:\/\//i.test(link) ? link : `https://${link}`;
}

/** What the automation engine writes on a task it adds. */
const RULE_NOTE = /^Added by the rule "([^"]+)"\.\s*/;

/** The automation rule that added a task, read from the note it wrote. */
export function ruleNameOf(note: string | null): string | null {
  return note ? (RULE_NOTE.exec(note.trim())?.[1] ?? null) : null;
}

/** The note as a person wrote it: without the automation's own sentence. */
export function displayNote(note: string | null): string | null {
  if (!note) return null;
  const rest = note.trim().replace(RULE_NOTE, "").trim();
  return rest || null;
}

// ---------- who may do what ----------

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
    title: cleanTaskTitle(first.title),
    dueAt: first.dueAt.toISOString(),
    overdue: first.dueAt.getTime() < now.getTime(),
  };
}
