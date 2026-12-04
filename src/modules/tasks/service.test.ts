import { describe, expect, it } from "vitest";

import {
  activityTypeFor,
  bucketOf,
  canAssignTasks,
  canChangeTask,
  dueFields,
  isOverdue,
  nextStepOf,
  overdueBadge,
  resolveTaskOwner,
  sortTasks,
  toNextStep,
  zonedToUtc,
} from "./service";
import { taskInputSchema } from "./types";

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
