import { TaskKind } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  activityTypeFor,
  addDays,
  bucketOf,
  canAssignTasks,
  canChangeTask,
  canWorkTasks,
  cleanTaskTitle,
  dayLabel,
  dayMoveOptions,
  dayOf,
  daysBetween,
  displayNote,
  doneSince,
  dueChip,
  dueFields,
  groupHint,
  groupOf,
  groupTasks,
  isOverdue,
  isRealDay,
  kindCounts,
  lateBy,
  longDayLabel,
  matchesTaskSearch,
  meetingUrlOf,
  mondayOf,
  moveToDay,
  newTaskDue,
  nextOpenTask,
  nextStepOf,
  overdueBadge,
  plannerSlot,
  quickDueOptions,
  reachFor,
  rescheduleAllOptions,
  resolveTaskOwner,
  roundUpTo,
  ruleNameOf,
  shortDayLabel,
  snoozeOptions,
  sortTasks,
  timeOf,
  todayProgress,
  toNextStep,
  weekDays,
  weekdayIndex,
  weekRangeLabel,
  weekStart,
  weekWindow,
  whenLabel,
  zoneCity,
  zonedToUtc,
} from "./service";
import {
  moveTasksSchema,
  subjectSearchSchema,
  taskInputSchema,
  taskInputSchemaFor,
  type TaskPerson,
} from "./types";

// E14-02: the rules behind tasks and next steps.
const now = new Date("2026-12-03T10:00:00Z"); // 12:00 in Lusaka
const task = (id: string, dueAt: string, doneAt: string | null = null) => ({
  id,
  dueAt: new Date(dueAt),
  doneAt: doneAt ? new Date(doneAt) : null,
});

describe("overdue", () => {
  it("is an open task whose time has passed", () => {
    expect(isOverdue(task("a", "2026-12-03T09:59:00Z"), now)).toBe(true);
    expect(isOverdue(task("a", "2026-12-03T10:00:00Z"), now)).toBe(false);
    expect(isOverdue(task("a", "2026-12-03T10:01:00Z"), now)).toBe(false);
  });

  it("is never a finished task", () => {
    expect(isOverdue(task("a", "2026-12-01T09:00:00Z", "2026-12-02T09:00:00Z"), now)).toBe(false);
  });

  it("shows on the Tasks button as a count, nothing at zero and 9+ past nine", () => {
    expect(overdueBadge(0)).toBeNull();
    expect(overdueBadge(-1)).toBeNull();
    expect(overdueBadge(3)).toBe("3");
    expect(overdueBadge(10)).toBe("9+");
  });
});

describe("buckets on the Tasks page", () => {
  it("puts a task in overdue, today, upcoming or done by the Lusaka day", () => {
    expect(bucketOf(task("a", "2026-12-03T08:00:00Z"), now)).toBe("overdue");
    // 23:30 in Lusaka the same day.
    expect(bucketOf(task("a", "2026-12-03T21:30:00Z"), now)).toBe("today");
    // 00:30 in Lusaka the next day, although still 3 Dec in UTC.
    expect(bucketOf(task("a", "2026-12-03T22:30:00Z"), now)).toBe("upcoming");
    expect(bucketOf(task("a", "2026-12-01T08:00:00Z", "2026-12-02T08:00:00Z"), now)).toBe("done");
  });
});

describe("the next step", () => {
  it("is the earliest open task, and nothing when every task is done", () => {
    const tasks = [
      task("late", "2026-12-09T08:00:00Z"),
      task("done", "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z"),
      task("soon", "2026-12-04T08:00:00Z"),
    ];
    expect(nextStepOf(tasks)?.id).toBe("soon");
    expect(nextStepOf([tasks[1]!])).toBeNull();
    expect(nextStepOf([])).toBeNull();
  });

  it("lists open tasks by due time, then finished ones newest first", () => {
    const sorted = sortTasks([
      task("done-old", "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z"),
      task("open-late", "2026-12-09T08:00:00Z"),
      task("done-new", "2026-12-01T08:00:00Z", "2026-12-02T09:00:00Z"),
      task("open-soon", "2026-12-04T08:00:00Z"),
    ]);
    expect(sorted.map((t) => t.id)).toEqual(["open-soon", "open-late", "done-new", "done-old"]);
  });
});

describe("who owns and who may change a task", () => {
  const rep = { id: "rep", role: "REP" as const };
  const manager = { id: "mgr", role: "MANAGER" as const };
  const admin = { id: "adm", role: "ADMIN" as const };

  it("lets managers and admins assign, and keeps a rep's task their own", () => {
    expect(canAssignTasks(rep)).toBe(false);
    expect(canAssignTasks(manager)).toBe(true);
    expect(canAssignTasks(admin)).toBe(true);
    expect(resolveTaskOwner(rep, undefined, "other")).toBe("rep");
    expect(resolveTaskOwner(rep, undefined, undefined)).toBe("rep");
    expect(resolveTaskOwner(manager, undefined, "other")).toBe("other");
    expect(resolveTaskOwner(manager, undefined, undefined)).toBe("mgr");
    // An edit that says nothing keeps the owner; a rep cannot hand a task away.
    expect(resolveTaskOwner(manager, "rep", undefined)).toBe("rep");
    expect(resolveTaskOwner(rep, "rep", "other")).toBe("rep");
    expect(resolveTaskOwner(admin, "rep", "other")).toBe("other");
  });

  it("lets the owner, the creator, a manager or an admin change it", () => {
    const t = { ownerId: "rep", createdById: "mgr" };
    expect(canChangeTask(rep, t)).toBe(true);
    expect(canChangeTask({ id: "mgr2", role: "MANAGER" }, t)).toBe(true);
    expect(canChangeTask(admin, t)).toBe(true);
    expect(canChangeTask({ id: "other", role: "REP" }, t)).toBe(false);
    expect(
      canChangeTask({ id: "creator", role: "REP" }, { ownerId: "x", createdById: "creator" }),
    ).toBe(true);
  });

  it("gives read-only roles no way to add or change tasks", () => {
    for (const role of ["MARKETING", "LEGAL", "READONLY"] as const) {
      expect(canChangeTask({ id: "u", role }, { ownerId: "u", createdById: "u" })).toBe(false);
      expect(canAssignTasks({ role })).toBe(false);
    }
  });
});

describe("logging a finished task as an activity", () => {
  it("maps a call and a meeting to themselves and anything else to a note", () => {
    expect(activityTypeFor("CALL")).toBe("CALL");
    expect(activityTypeFor("MEETING")).toBe("MEETING");
    expect(activityTypeFor("EMAIL")).toBe("NOTE");
    expect(activityTypeFor("MESSAGE")).toBe("NOTE");
    expect(activityTypeFor("TODO")).toBe("NOTE");
  });
});

describe("due dates", () => {
  it("reads a date and time as Lusaka time and stores UTC", () => {
    expect(zonedToUtc("2026-12-10", "09:30").toISOString()).toBe("2026-12-10T07:30:00.000Z");
    // Half past midnight in Lusaka is the day before in UTC.
    expect(zonedToUtc("2026-12-10", "00:30").toISOString()).toBe("2026-12-09T22:30:00.000Z");
  });

  it("honours another time zone, across a daylight saving change", () => {
    expect(zonedToUtc("2026-07-01", "09:00", "Europe/London").toISOString()).toBe(
      "2026-07-01T08:00:00.000Z",
    );
    expect(zonedToUtc("2026-12-01", "09:00", "Europe/London").toISOString()).toBe(
      "2026-12-01T09:00:00.000Z",
    );
  });
});

describe("task input", () => {
  const ok = { title: " Call back ", kind: "CALL", dueDate: "2026-12-10", dueTime: "09:30" };

  it("accepts a title, kind, date and time", () => {
    const parsed = taskInputSchema.parse(ok);
    expect(parsed).toMatchObject({ title: "Call back", kind: "CALL", note: null });
    expect(parsed.dueAt.toISOString()).toBe("2026-12-10T07:30:00.000Z");
    expect(parsed.ownerId).toBeUndefined();
  });

  it("defaults to a to-do at 09:00 when no kind or time is given", () => {
    const parsed = taskInputSchema.parse({ title: "Send brochure", dueDate: "2026-12-10" });
    expect(parsed.kind).toBe("TODO");
    expect(parsed.dueAt.toISOString()).toBe("2026-12-10T07:00:00.000Z");
  });

  it("refuses an empty title, a missing or impossible date and a wrong kind, with a message each", () => {
    const errors = (input: Record<string, string>) =>
      Object.fromEntries(
        (taskInputSchema.safeParse(input).error?.issues ?? []).map((i) => [i.path[0], i.message]),
      );
    expect(errors({ ...ok, title: "  " }).title).toBe("Say what needs doing.");
    expect(errors({ ...ok, title: "x".repeat(141) }).title).toBe(
      "Keep the task under 140 characters.",
    );
    expect(errors({ ...ok, dueDate: "" }).dueDate).toBe("Pick a due date.");
    expect(errors({ ...ok, dueDate: "2026-02-30" }).dueDate).toBe("Pick a due date.");
    expect(errors({ ...ok, dueTime: "25:00" }).dueTime).toBe("Pick a time.");
    expect(errors({ ...ok, kind: "DANCE" }).kind).toBe("Pick a kind of task.");
    expect(errors({ ...ok, note: "x".repeat(1001) }).note).toBe(
      "Keep the note under 1,000 characters.",
    );
  });
});

describe("editing a due time", () => {
  it("shows the stored UTC time back as the Lusaka date and time", () => {
    expect(dueFields("2026-12-09T22:30:00.000Z")).toEqual({
      dueDate: "2026-12-10",
      dueTime: "00:30",
    });
    expect(dueFields(zonedToUtc("2026-12-10", "09:30"))).toEqual({
      dueDate: "2026-12-10",
      dueTime: "09:30",
    });
    expect(dueFields("2026-07-01T08:00:00.000Z", "Europe/London")).toEqual({
      dueDate: "2026-07-01",
      dueTime: "09:00",
    });
  });
});

describe("the next step shown on a record", () => {
  it("is the first open task with whether it is overdue, or nothing", () => {
    expect(toNextStep([], now)).toBeNull();
    expect(
      toNextStep([{ title: "Call back", dueAt: new Date("2026-12-02T08:00:00Z") }], now),
    ).toEqual({
      title: "Call back",
      dueAt: "2026-12-02T08:00:00.000Z",
      overdue: true,
    });
    expect(
      toNextStep([{ title: "Send proposal", dueAt: new Date("2026-12-05T08:00:00Z") }], now)
        ?.overdue,
    ).toBe(false);
  });
});

// ---------- the Tasks page: agenda and week planner ----------

// Tue 15 Dec 2026, 10:40 in Lusaka (UTC+2), as in the design.
const NOW = new Date("2026-12-15T08:40:00Z");
/** A Lusaka wall time `d` days from 15 Dec. */
const at = (d: number, time: string) => zonedToUtc(addDays("2026-12-15", d), time);
const open = (dueAt: Date) => ({ dueAt, doneAt: null });
const doneAt = (dueAt: Date, finished: Date) => ({ dueAt, doneAt: finished });
const MIN = 60_000;

describe("titles", () => {
  it("drops a bullet or dash typed or pasted in front, and stray spaces", () => {
    expect(cleanTaskTitle("- Do followup")).toBe("Do followup");
    expect(cleanTaskTitle("• Call Mutale")).toBe("Call Mutale");
    expect(cleanTaskTitle("  *  Send   the brochure ")).toBe("Send the brochure");
    expect(cleanTaskTitle("-> Chase the order")).toBe("Chase the order");
    // A pasted en dash, and an em dash with a middle dot, written as escapes.
    expect(cleanTaskTitle("\u2013 Book the survey")).toBe("Book the survey");
    expect(cleanTaskTitle("\u2014\u00b7 Book the survey")).toBe("Book the survey");
  });

  it("keeps everything after the first word as typed", () => {
    expect(cleanTaskTitle("Call - then email")).toBe("Call - then email");
    expect(cleanTaskTitle("1. Call back")).toBe("1. Call back");
    expect(cleanTaskTitle("iPhone set-up")).toBe("iPhone set-up");
    expect(cleanTaskTitle(" - ")).toBe("");
  });

  it("is how the form saves a title, so a title of only dashes is refused", () => {
    const parse = (title: string) =>
      taskInputSchema.safeParse({ title, dueDate: "2026-12-16", dueTime: "09:00" });
    expect(parse("- Do followup").data?.title).toBe("Do followup");
    expect(parse("--").error?.issues[0]).toMatchObject({
      path: ["title"],
      message: "Say what needs doing.",
    });
  });

  it("is how a record's next step reads", () => {
    expect(toNextStep([{ title: "- Call back", dueAt: at(1, "09:00") }], NOW)?.title).toBe(
      "Call back",
    );
  });
});

describe("calendar days in the organisation's zone", () => {
  it("reads the day an instant falls on in the zone", () => {
    expect(dayOf(NOW)).toBe("2026-12-15");
    // 00:30 in Lusaka on the 16th, still the 15th in UTC.
    expect(dayOf(new Date("2026-12-15T22:30:00Z"))).toBe("2026-12-16");
    expect(dayOf(new Date("2026-12-15T22:30:00Z"), "Europe/London")).toBe("2026-12-15");
  });

  it("counts days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-15", "2026-12-20")).toBe(5);
    expect(daysBetween("2026-12-15", "2026-12-14")).toBe(-1);
  });

  it("starts the week on Monday", () => {
    expect(weekdayIndex("2026-12-14")).toBe(0);
    expect(weekdayIndex("2026-12-20")).toBe(6);
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });

  it("knows a real date", () => {
    expect(isRealDay("2026-12-15")).toBe(true);
    expect(isRealDay("2026-02-30")).toBe(false);
    expect(isRealDay("15/12/2026")).toBe(false);
  });

  it("names days the way the page shows them", () => {
    expect(dayLabel("2026-12-17")).toBe("Thu 17 Dec");
    expect(dayLabel("2026-12-17", "2026-12-15")).toBe("Thu 17 Dec");
    expect(dayLabel("2027-01-04", "2026-12-15")).toBe("Mon 4 Jan 2027");
    expect(shortDayLabel("2026-12-17")).toBe("Thu 17");
    expect(longDayLabel("2026-12-16")).toBe("Wednesday 16 Dec");
    expect(timeOf(at(0, "09:05"))).toBe("09:05");
    expect(timeOf(at(0, "09:05"), "Europe/London")).toBe("07:05");
  });

  it("says when in words: today, tomorrow, yesterday or the day", () => {
    expect(whenLabel(at(0, "15:00"), NOW)).toBe("today, 15:00");
    expect(whenLabel(at(1, "09:00"), NOW)).toBe("tomorrow, 09:00");
    expect(whenLabel(at(-1, "16:00"), NOW)).toBe("yesterday, 16:00");
    expect(whenLabel(at(2, "09:00"), NOW)).toBe("Thu 17 Dec, 09:00");
    expect(whenLabel(at(20, "09:00"), NOW)).toBe("Mon 4 Jan 2027, 09:00");
  });

  it("names the zone's city for the form's hint", () => {
    expect(zoneCity("Africa/Lusaka")).toBe("Lusaka");
    expect(zoneCity("America/New_York")).toBe("New York");
    expect(zoneCity("UTC")).toBe("UTC");
  });
});

describe("the agenda's groups", () => {
  it("puts a task in overdue, today, tomorrow, this week, later or done", () => {
    expect(groupOf(open(at(0, "10:00")), NOW)).toBe("overdue");
    expect(groupOf(open(at(0, "23:30")), NOW)).toBe("today");
    expect(groupOf(open(at(1, "00:30")), NOW)).toBe("tomorrow");
    expect(groupOf(open(at(2, "09:00")), NOW)).toBe("week");
    // The week ends on Sunday.
    expect(groupOf(open(at(5, "23:00")), NOW)).toBe("week");
    expect(groupOf(open(at(6, "09:00")), NOW)).toBe("later");
    expect(groupOf(doneAt(at(-1, "09:00"), at(0, "09:12")), NOW)).toBe("done");
  });

  it("has nothing in This week on a Sunday: Monday is tomorrow, Tuesday is later", () => {
    const sunday = new Date("2026-12-20T08:00:00Z");
    expect(groupOf(open(at(6, "09:00")), sunday)).toBe("tomorrow");
    expect(groupOf(open(at(7, "09:00")), sunday)).toBe("later");
  });

  it("groups by the calendar of the organisation's zone", () => {
    // 23:30 on the 15th in London is 01:30 on the 16th in Lusaka.
    const late = open(new Date("2026-12-15T23:30:00Z"));
    expect(groupOf(late, NOW)).toBe("tomorrow");
    expect(groupOf(late, NOW, "Europe/London")).toBe("today");
  });

  it("keeps the offline copy's four groups", () => {
    expect(bucketOf(open(at(1, "09:00")), NOW)).toBe("upcoming");
    expect(bucketOf(open(at(2, "09:00")), NOW)).toBe("upcoming");
    expect(bucketOf(open(at(9, "09:00")), NOW)).toBe("upcoming");
    expect(bucketOf(open(at(0, "15:00")), NOW)).toBe("today");
  });

  it("sorts every group: open ones by due time, done ones newest first", () => {
    const t = (id: string, due: Date, finished: Date | null = null) => ({
      id,
      dueAt: due,
      doneAt: finished,
    });
    const groups = groupTasks(
      [
        t("today-late", at(0, "16:00")),
        t("old", at(-2, "09:00")),
        t("today-early", at(0, "11:00")),
        t("done-early", at(0, "08:00"), at(0, "08:30")),
        t("done-late", at(0, "09:00"), at(0, "09:30")),
        t("later", at(30, "09:00")),
      ],
      NOW,
    );
    expect(groups.overdue.map((x) => x.id)).toEqual(["old"]);
    expect(groups.today.map((x) => x.id)).toEqual(["today-early", "today-late"]);
    expect(groups.tomorrow).toEqual([]);
    expect(groups.later.map((x) => x.id)).toEqual(["later"]);
    expect(groups.done.map((x) => x.id)).toEqual(["done-late", "done-early"]);
  });

  it("names each group's days", () => {
    expect(groupHint("overdue", NOW)).toBe("");
    expect(groupHint("today", NOW)).toBe("Tue 15 Dec");
    expect(groupHint("tomorrow", NOW)).toBe("Wed 16 Dec");
    expect(groupHint("week", NOW)).toBe("Thu 17 to Sun 20 Dec");
    expect(groupHint("later", NOW)).toBe("From Mon 21 Dec");
    expect(groupHint("done", NOW)).toBe("Last 7 days");
  });

  it("names the days across a new year, and no week left on a Saturday", () => {
    const monday = new Date("2026-12-28T08:00:00Z");
    expect(groupHint("week", monday)).toBe("Wed 30 Dec to Sun 3 Jan 2027");
    expect(groupHint("later", monday)).toBe("From Mon 4 Jan 2027");
    const saturday = new Date("2026-12-19T08:00:00Z");
    expect(groupHint("week", saturday)).toBe("");
    expect(groupHint("tomorrow", saturday)).toBe("Sun 20 Dec");
  });

  it("reaches the Done group back to midnight six days ago", () => {
    expect(doneSince(NOW).toISOString()).toBe("2026-12-08T22:00:00.000Z");
  });
});

describe("the due chip", () => {
  it("says how late a task is", () => {
    const ago = (m: number) => new Date(NOW.getTime() - m * MIN);
    expect(lateBy(ago(40), NOW)).toBe("40m");
    expect(lateBy(ago(0), NOW)).toBe("1m");
    expect(lateBy(ago(150), NOW)).toBe("2h 30m");
    expect(lateBy(ago(120), NOW)).toBe("2h");
    expect(lateBy(ago(660), NOW)).toBe("11h");
    expect(lateBy(ago(3060), NOW)).toBe("2d");
  });

  it("reads with its group: late, soon, a time, a weekday or a date", () => {
    expect(dueChip(open(at(0, "10:00")), NOW)).toEqual({ text: "Overdue 40m", tone: "late" });
    expect(dueChip(open(at(0, "11:20")), NOW)).toEqual({ text: "11:20, in 40m", tone: "soon" });
    expect(dueChip(open(at(0, "11:45")), NOW)).toEqual({ text: "11:45", tone: "plain" });
    expect(dueChip(open(at(0, "11:40")), NOW)).toEqual({ text: "11:40, in 1h", tone: "soon" });
    expect(dueChip(open(at(0, "15:00")), NOW)).toEqual({ text: "15:00", tone: "plain" });
    expect(dueChip(open(at(1, "09:00")), NOW)).toEqual({ text: "09:00", tone: "plain" });
    expect(dueChip(open(at(2, "09:00")), NOW)).toEqual({ text: "Thu 09:00", tone: "plain" });
    expect(dueChip(open(at(20, "09:00")), NOW)).toEqual({ text: "Mon 4 Jan 2027", tone: "plain" });
  });

  it("says when a finished task was done", () => {
    expect(dueChip(doneAt(at(0, "09:00"), at(0, "09:12")), NOW)).toEqual({
      text: "Done 09:12",
      tone: "done",
    });
    expect(dueChip(doneAt(at(-1, "16:00"), at(-1, "16:20")), NOW).text).toBe("Done yesterday");
    expect(dueChip(doneAt(at(-3, "10:00"), at(-3, "10:00")), NOW).text).toBe("Done Sat 12 Dec");
  });
});

describe("today's progress", () => {
  it("counts what was done today against everything due by today", () => {
    const progress = todayProgress(
      [
        open(at(-1, "09:00")),
        open(at(0, "15:00")),
        open(at(0, "16:30")),
        doneAt(at(0, "09:00"), at(0, "09:12")),
        doneAt(at(-1, "16:00"), at(-1, "16:20")),
        open(at(1, "09:00")),
      ],
      NOW,
    );
    expect(progress).toEqual({ done: 1, total: 4, overdue: 1 });
    expect(todayProgress([], NOW)).toEqual({ done: 0, total: 0, overdue: 0 });
  });
});

describe("search, kind tabs and the next step", () => {
  const task = {
    title: "Call back about the survey",
    subject: { label: "Chongwe Cold Chain" },
    person: { name: "Mutale Bwalya" },
  };

  it("searches the title, the record's name and the person, in any case", () => {
    expect(matchesTaskSearch(task, "")).toBe(true);
    expect(matchesTaskSearch(task, "  survey ")).toBe(true);
    expect(matchesTaskSearch(task, "CHONGWE")).toBe(true);
    expect(matchesTaskSearch(task, "bwalya")).toBe(true);
    expect(matchesTaskSearch(task, "kafue")).toBe(false);
    expect(matchesTaskSearch({ ...task, person: null }, "bwalya")).toBe(false);
  });

  it("counts open tasks of each kind, and all of them", () => {
    const counts = kindCounts([
      { kind: TaskKind.CALL, doneAt: null },
      { kind: TaskKind.CALL, doneAt: null },
      { kind: TaskKind.EMAIL, doneAt: null },
      { kind: TaskKind.CALL, doneAt: "2026-12-15T07:00:00Z" },
    ]);
    expect(counts).toEqual({ ALL: 3, CALL: 2, EMAIL: 1, MESSAGE: 0, MEETING: 0, TODO: 0 });
  });

  it("finds the record's next open task after one is finished", () => {
    const t = (id: string, record: string, due: Date, finished: Date | null = null) => ({
      id,
      dueAt: due,
      doneAt: finished,
      subject: { type: "lead", id: record },
    });
    const finished = t("a", "lead-1", at(0, "09:00"), at(0, "09:10"));
    const tasks = [
      finished,
      t("b", "lead-1", at(3, "09:00")),
      t("c", "lead-1", at(1, "09:00")),
      t("d", "lead-2", at(0, "12:00")),
      t("e", "lead-1", at(0, "08:00"), at(0, "08:30")),
    ];
    expect(nextOpenTask(tasks, finished)?.id).toBe("c");
    expect(nextOpenTask([finished], finished)).toBeNull();
  });
});

describe("moving a task", () => {
  it("rounds up to the next step of the zone's clock", () => {
    expect(roundUpTo(new Date("2026-12-15T08:41:00Z"), 5).toISOString()).toBe(
      "2026-12-15T08:45:00.000Z",
    );
    expect(roundUpTo(NOW, 5).toISOString()).toBe(NOW.toISOString());
    // India is five and a half hours ahead: 14:10 there rounds to 14:30.
    expect(roundUpTo(NOW, 30, "Asia/Kolkata").toISOString()).toBe("2026-12-15T09:00:00.000Z");
  });

  it("snoozes to in an hour, later today, tomorrow morning or next Monday morning", () => {
    const options = snoozeOptions(NOW);
    expect(options.map((o) => [o.key, o.label, o.hint])).toEqual([
      ["hour", "In 1 hour", "11:40"],
      ["later", "Later today", "17:00"],
      ["tomorrow", "Tomorrow", "Wed 09:00"],
      ["nextWeek", "Next week", "Mon 21 Dec, 09:00"],
    ]);
    expect(options.map((o) => o.at.toISOString())).toEqual([
      "2026-12-15T09:40:00.000Z",
      "2026-12-15T15:00:00.000Z",
      "2026-12-16T07:00:00.000Z",
      "2026-12-21T07:00:00.000Z",
    ]);
  });

  it("leaves out the time the task already has, and later today near the end of the day", () => {
    expect(snoozeOptions(NOW, undefined, at(1, "09:00")).map((o) => o.key)).toEqual([
      "hour",
      "later",
      "nextWeek",
    ]);
    const evening = new Date("2026-12-15T14:30:00Z"); // 16:30
    expect(snoozeOptions(evening).map((o) => [o.key, o.hint])).toEqual([
      ["hour", "17:30"],
      ["tomorrow", "Wed 09:00"],
      ["nextWeek", "Mon 21 Dec, 09:00"],
    ]);
  });

  it("offers Monday morning once on a Sunday", () => {
    const sunday = new Date("2026-12-20T08:00:00Z");
    expect(snoozeOptions(sunday).map((o) => o.key)).toEqual(["hour", "later", "tomorrow"]);
  });

  it("moves every overdue task to later today, tomorrow or next week", () => {
    expect(rescheduleAllOptions(NOW).map((o) => o.key)).toEqual(["later", "tomorrow", "nextWeek"]);
  });

  it("keeps the time when a task moves to another day, or takes the next half hour today", () => {
    expect(moveToDay(at(0, "15:00"), "2026-12-17", NOW).toISOString()).toBe(
      "2026-12-17T13:00:00.000Z",
    );
    expect(moveToDay(at(-1, "09:00"), "2026-12-15", NOW).toISOString()).toBe(
      "2026-12-15T09:00:00.000Z",
    );
  });
});

describe("the week planner", () => {
  it("shows this week, or the week of the date asked for", () => {
    expect(weekStart(NOW)).toBe("2026-12-14");
    expect(weekStart(NOW, undefined, "2026-12-23")).toBe("2026-12-21");
    expect(weekStart(NOW, undefined, "next week")).toBe("2026-12-14");
    expect(weekStart(NOW, undefined, null)).toBe("2026-12-14");
    expect(weekDays("2026-12-14")).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
  });

  it("names the week's range", () => {
    expect(weekRangeLabel("2026-12-14")).toBe("14 to 20 Dec 2026");
    expect(weekRangeLabel("2026-11-30")).toBe("30 Nov to 6 Dec 2026");
    expect(weekRangeLabel("2026-12-28")).toBe("28 Dec 2026 to 3 Jan 2027");
  });

  it("spans Monday midnight to Monday midnight in the zone", () => {
    const { from, to } = weekWindow("2026-12-14");
    expect(from.toISOString()).toBe("2026-12-13T22:00:00.000Z");
    expect(to.toISOString()).toBe("2026-12-20T22:00:00.000Z");
  });

  it("puts a card on the day it is due or was done, and late ones in the tray", () => {
    expect(plannerSlot(doneAt(at(-1, "09:00"), at(0, "09:12")), NOW)).toBe("2026-12-15");
    expect(plannerSlot(open(at(-1, "09:00")), NOW)).toBe("overdue");
    expect(plannerSlot(open(at(2, "09:00")), NOW)).toBe("2026-12-17");
  });

  it("offers the rest of this week and next Monday, without the card's own day", () => {
    const options = dayMoveOptions(open(at(2, "09:00")), NOW);
    expect(options).toEqual([
      { day: "2026-12-15", label: "Today, Tue 15" },
      { day: "2026-12-16", label: "Tomorrow, Wed 16" },
      { day: "2026-12-18", label: "Friday 18 Dec" },
      { day: "2026-12-19", label: "Saturday 19 Dec" },
      { day: "2026-12-20", label: "Sunday 20 Dec" },
      { day: "2026-12-21", label: "Next week, Mon 21 Dec" },
    ]);
    expect(dayMoveOptions(open(at(-1, "09:00")), NOW)).toHaveLength(7);
  });
});

describe("reaching the person", () => {
  const person: TaskPerson = {
    name: "Agnes Phiri",
    role: "Head of IT",
    phone: "+260 95 555 0114",
    email: "agnes@example.zm",
    contactId: null,
  };
  const task = {
    kind: TaskKind.CALL as TaskKind,
    doneAt: null as string | null,
    person: person as TaskPerson | null,
    meetingUrl: null as string | null,
    subject: { type: "lead" as "lead" | "opportunity" | "account", id: "lead-1" },
  };

  it("calls the number for a call", () => {
    expect(reachFor(task)).toEqual({
      kind: "call",
      label: "Call",
      aria: "Call Agnes Phiri on +260 95 555 0114",
      href: "tel:+260955550114",
      external: false,
    });
  });

  it("opens WhatsApp for a message", () => {
    expect(reachFor({ ...task, kind: TaskKind.MESSAGE })).toMatchObject({
      kind: "whatsapp",
      label: "WhatsApp",
      href: "https://wa.me/260955550114",
      external: true,
    });
  });

  it("opens the composer for an email: the lead's, the contact's conversation, or mail", () => {
    expect(reachFor({ ...task, kind: TaskKind.EMAIL })?.href).toBe("/leads?open=lead-1");
    const account = { type: "account" as const, id: "acc-1" };
    expect(
      reachFor({
        ...task,
        kind: TaskKind.EMAIL,
        subject: account,
        person: { ...person, contactId: "con-1" },
      })?.href,
    ).toBe("/messages?c=con-1");
    expect(reachFor({ ...task, kind: TaskKind.EMAIL, subject: account })?.href).toBe(
      "mailto:agnes@example.zm",
    );
  });

  it("joins a meeting's video call", () => {
    expect(
      reachFor({ ...task, kind: TaskKind.MEETING, meetingUrl: "https://meet.example.zm/kafue" }),
    ).toMatchObject({ kind: "join", label: "Join", aria: "Join the video call", external: true });
    expect(reachFor({ ...task, kind: TaskKind.MEETING })).toBeNull();
  });

  it("offers nothing for a to-do, a finished task, or nobody to reach", () => {
    expect(reachFor({ ...task, kind: TaskKind.TODO })).toBeNull();
    expect(reachFor({ ...task, doneAt: "2026-12-15T07:00:00Z" })).toBeNull();
    expect(reachFor({ ...task, person: null })).toBeNull();
    expect(reachFor({ ...task, person: { ...person, phone: null } })).toBeNull();
    expect(
      reachFor({ ...task, kind: TaskKind.EMAIL, person: { ...person, email: null } }),
    ).toBeNull();
  });

  it("finds the video call link in a meeting's note", () => {
    expect(
      meetingUrlOf("Video call: meet.luangwanetworks.co.zm/kalulushi. Bring the uptime report."),
    ).toBe("https://meet.luangwanetworks.co.zm/kalulushi");
    expect(meetingUrlOf("Join https://zoom.us/j/123?pwd=abc, then share the deck.")).toBe(
      "https://zoom.us/j/123?pwd=abc",
    );
    expect(meetingUrlOf("teams.microsoft.com/l/meetup-join/abc")).toBe(
      "https://teams.microsoft.com/l/meetup-join/abc",
    );
    expect(meetingUrlOf("At their Mkushi office.")).toBeNull();
    expect(meetingUrlOf(null)).toBeNull();
  });

  it("reads the rule that added a task, and shows the rest of the note", () => {
    const note = 'Added by the rule "Deal quiet for 14 days".';
    expect(ruleNameOf(note)).toBe("Deal quiet for 14 days");
    expect(ruleNameOf("Bring the report.")).toBeNull();
    expect(ruleNameOf(null)).toBeNull();
    expect(displayNote(note)).toBeNull();
    expect(displayNote(`${note} Ask about the budget.`)).toBe("Ask about the budget.");
    expect(displayNote("Bring the report.")).toBe("Bring the report.");
    expect(displayNote(null)).toBeNull();
  });
});

describe("the task form in another time zone", () => {
  it("reads the date and time on the organisation's clock", () => {
    const parsed = taskInputSchemaFor("Europe/London").parse({
      title: "Call back",
      dueDate: "2026-07-01",
      dueTime: "09:00",
    });
    expect(parsed.dueAt.toISOString()).toBe("2026-07-01T08:00:00.000Z");
  });

  it("lets a rep work tasks and keeps a read-only role out", () => {
    expect(canWorkTasks({ role: "REP" })).toBe(true);
    expect(canWorkTasks({ role: "READONLY" })).toBe(false);
  });
});

describe("moving tasks and searching records", () => {
  it("takes each task with its new due time", () => {
    const parsed = moveTasksSchema.parse({
      moves: [{ id: "t1", dueAt: "2026-12-16T07:00:00.000Z" }],
    });
    expect(parsed.moves[0]!.dueAt.toISOString()).toBe("2026-12-16T07:00:00.000Z");
  });

  it("refuses no tasks, too many, and a time that is not one", () => {
    const message = (raw: unknown) => moveTasksSchema.safeParse(raw).error?.issues[0]?.message;
    expect(message({ moves: [] })).toBe("Pick the tasks to move.");
    expect(message({})).toBe("Pick the tasks to move.");
    expect(message({ moves: [{ id: "t1", dueAt: "soon" }] })).toBe("Pick a date and time.");
    expect(message({ moves: [{ id: "t1", dueAt: "1900-01-01T00:00:00Z" }] })).toBe(
      "Pick a date and time.",
    );
    const many = Array.from({ length: 201 }, (_, i) => ({
      id: `t${i}`,
      dueAt: "2026-12-16T07:00:00.000Z",
    }));
    expect(message({ moves: many })).toBe("Move at most 200 tasks at once.");
  });

  it("searches with what was typed, trimmed, or nothing", () => {
    expect(subjectSearchSchema.parse("  Kafue ")).toBe("Kafue");
    expect(subjectSearchSchema.parse(undefined)).toBe("");
    expect(subjectSearchSchema.safeParse("x".repeat(81)).success).toBe(false);
  });
});

describe("the task form's When chips", () => {
  it("offers today at 17:00, tomorrow, three days on and next Monday, each 09:00", () => {
    expect(quickDueOptions(NOW)).toEqual([
      { label: "Today, 17:00", dueDate: "2026-12-15", dueTime: "17:00" },
      { label: "Tomorrow, 09:00", dueDate: "2026-12-16", dueTime: "09:00" },
      { label: "Fri 18 Dec, 09:00", dueDate: "2026-12-18", dueTime: "09:00" },
      { label: "Mon 21 Dec, 09:00", dueDate: "2026-12-21", dueTime: "09:00" },
    ]);
  });

  it("drops today once 17:00 has gone", () => {
    const evening = new Date("2026-12-15T15:10:00Z"); // 17:10 in Lusaka
    expect(quickDueOptions(evening).map((o) => o.label)).toEqual([
      "Tomorrow, 09:00",
      "Fri 18 Dec, 09:00",
      "Mon 21 Dec, 09:00",
    ]);
  });

  it("offers a day once when two chips land on it", () => {
    // Friday: three days on is next Monday.
    const friday = new Date("2026-12-18T08:00:00Z");
    expect(quickDueOptions(friday).map((o) => o.dueDate)).toEqual([
      "2026-12-18",
      "2026-12-19",
      "2026-12-21",
    ]);
    // Sunday: tomorrow is next Monday.
    const sunday = new Date("2026-12-20T08:00:00Z");
    expect(quickDueOptions(sunday).map((o) => o.dueDate)).toEqual([
      "2026-12-20",
      "2026-12-21",
      "2026-12-23",
    ]);
  });

  it("reads the clock of the organisation's zone", () => {
    // 08:40 UTC is 08:40 in London: tomorrow there is still Wednesday.
    expect(quickDueOptions(NOW, "Europe/London")[1]).toEqual({
      label: "Tomorrow, 09:00",
      dueDate: "2026-12-16",
      dueTime: "09:00",
    });
  });
});

describe("adding a task on a day of the planner", () => {
  it("starts at 09:00 on another day and 17:00 today", () => {
    expect(newTaskDue("2026-12-17", NOW).toISOString()).toBe("2026-12-17T07:00:00.000Z");
    expect(newTaskDue("2026-12-15", NOW).toISOString()).toBe("2026-12-15T15:00:00.000Z");
  });

  it("takes the next half hour once that time has gone today", () => {
    const late = new Date("2026-12-15T15:10:00Z"); // 17:10 in Lusaka
    expect(newTaskDue("2026-12-15", late).toISOString()).toBe("2026-12-15T15:30:00.000Z");
  });
});
