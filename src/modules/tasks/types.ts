// tasks module - Tasks and next steps on leads, deals and accounts (E14-02), and the Tasks page:
// the agenda and the week planner.
// Owner: Unassigned | Epic: E14 (docs/04-delivery/03-tickets.csv)

import { TaskKind, type Grade, type TaskSource } from "@prisma/client";
import { z } from "zod";

import { DEFAULT_TIME_ZONE } from "@/lib/dates";

import { cleanTaskTitle, zonedToUtc } from "./service";

export const TASK_KINDS = Object.values(TaskKind);

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  CALL: "Call",
  EMAIL: "Email",
  MESSAGE: "Message",
  MEETING: "Meeting",
  TODO: "To-do",
};

/** The kind tabs on the Tasks page. */
export const TASK_KIND_PLURAL: Record<TaskKind, string> = {
  CALL: "Calls",
  EMAIL: "Emails",
  MESSAGE: "Messages",
  MEETING: "Meetings",
  TODO: "To-dos",
};

/** The record a task sits on. */
export const SUBJECT_TYPES = ["lead", "opportunity", "account"] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];
export type TaskSubject = { type: SubjectType; id: string };

export const SUBJECT_LABEL: Record<SubjectType, string> = {
  lead: "Lead",
  opportunity: "Deal",
  account: "Account",
};

/** The industry pack's word for each kind of record (`useWord`). */
export const SUBJECT_WORD = {
  lead: "lead",
  opportunity: "deal",
  account: "account",
} as const satisfies Record<SubjectType, "lead" | "deal" | "account">;

export const taskSubjectSchema = z.object({
  type: z.enum(SUBJECT_TYPES, { error: "That record isn't available." }),
  id: z.string({ error: "That record isn't available." }).trim().min(1).max(40),
});

export const taskIdSchema = z
  .string({ error: "That task isn't available." })
  .trim()
  .min(1, "That task isn't available.")
  .max(40, "That task isn't available.");

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);
const blankToUndefined = (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? undefined : (v ?? undefined);

/** A real calendar date, "2026-12-10". */
function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Tasks with no time are due at the start of the working day. */
export const DEFAULT_DUE_TIME = "09:00";

/**
 * The task form. The date and time are what the person typed, in the organisation's time zone;
 * `dueAt` comes out as the UTC instant to store. A bullet or dash typed or pasted in front of
 * the title is dropped ("- Do followup" is saved as "Do followup").
 */
export function taskInputSchemaFor(timeZone: string = DEFAULT_TIME_ZONE) {
  return z
    .object({
      title: z
        .string({ error: "Say what needs doing." })
        .transform(cleanTaskTitle)
        .pipe(
          z
            .string()
            .min(1, "Say what needs doing.")
            .max(140, "Keep the task under 140 characters."),
        ),
      kind: z.preprocess(
        (v) => blankToNull(v) ?? TaskKind.TODO,
        z.enum(TASK_KINDS as [TaskKind, ...TaskKind[]], { error: "Pick a kind of task." }),
      ),
      dueDate: z
        .string({ error: "Pick a due date." })
        .trim()
        .refine(isRealDate, "Pick a due date."),
      dueTime: z.preprocess(
        (v) => blankToNull(v) ?? DEFAULT_DUE_TIME,
        z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time."),
      ),
      note: z.preprocess(
        blankToNull,
        z.string().max(1000, "Keep the note under 1,000 characters.").nullable(),
      ),
      /** Only managers and admins may give a task to someone else; undefined keeps the owner. */
      ownerId: z.preprocess(blankToUndefined, z.string().max(40).optional()),
    })
    .transform(({ dueDate, dueTime, ...rest }) => ({
      ...rest,
      dueAt: zonedToUtc(dueDate, dueTime, timeZone),
    }));
}

/** The task form read as Lusaka time; the server reads it in the organisation's own zone. */
export const taskInputSchema = taskInputSchemaFor();

export type TaskInput = z.output<typeof taskInputSchema>;

export const completeTaskSchema = z.object({
  /** Also log it on the record's timeline (deals and accounts). */
  logActivity: z.preprocess((v) => v === true || v === "true", z.boolean()),
  outcome: z.preprocess(
    blankToNull,
    z.string().max(1000, "Keep the note under 1,000 characters.").nullable(),
  ),
});

/** The earliest and latest due time a move accepts. */
const EARLIEST = Date.UTC(2000, 0, 1);
const LATEST = Date.UTC(2100, 0, 1);

/**
 * Snooze, Reschedule all, a card dragged to another day, and Undo of any of them: each task
 * with its new due time (Undo puts each back to its own).
 */
export const moveTasksSchema = z.object({
  moves: z
    .array(
      z.object({
        id: taskIdSchema,
        dueAt: z
          .string({ error: "Pick a date and time." })
          .refine((v) => {
            const t = Date.parse(v);
            return !Number.isNaN(t) && t >= EARLIEST && t < LATEST;
          }, "Pick a date and time.")
          .transform((v) => new Date(v)),
      }),
      { error: "Pick the tasks to move." },
    )
    .min(1, "Pick the tasks to move.")
    .max(200, "Move at most 200 tasks at once."),
});

/** What the record picker searches for: a name or a person, possibly nothing (recent ones). */
export const subjectSearchSchema = z.preprocess(
  (v) => (typeof v === "string" ? v : ""),
  z.string().trim().max(80, "Search with fewer words."),
);

/** Who to contact for a task: the lead's contact, or the main contact of the deal's account. */
export type TaskPerson = {
  name: string;
  /** Their job or role, where it is known. */
  role: string | null;
  phone: string | null;
  email: string | null;
  /** The contact behind it, for the message composer; null for a lead. */
  contactId: string | null;
};

/** One task as the screens show it. Dates go over the wire as ISO strings. */
export type TaskView = {
  id: string;
  /** As typed, without a stray bullet or dash in front. */
  title: string;
  kind: TaskKind;
  note: string | null;
  dueAt: string;
  doneAt: string | null;
  overdue: boolean;
  owner: { id: string; name: string };
  subject: { type: SubjectType; id: string; label: string; href: string };
  /** Whether the signed-in user may edit, complete or delete it. */
  canChange: boolean;
  /** Added by a person, a rule or a sequence step. */
  source: TaskSource;
  /** The rule that added it, when a rule did. */
  rule: string | null;
  /** Who to reach; null when nobody is on the record, or the screen does not need it. */
  person: TaskPerson | null;
  /** A meeting's video call link, found in its note. */
  meetingUrl: string | null;
  createdAt: string;
};

/** What a record's task panel needs. */
export type TaskPanelData = {
  tasks: TaskView[];
  /** Whether the user may add a task here. */
  canAdd: boolean;
  /** People a manager or admin can assign to; empty for everyone else. */
  owners: { id: string; name: string }[];
  /** Whether a finished task here can also be logged on the timeline. */
  canLogActivity: boolean;
};

/** A record's next step, for the board card and the leads list. */
export type NextStep = { title: string; dueAt: string; overdue: boolean };

/** The offline copy's groups. */
export const TASK_BUCKETS = ["overdue", "today", "upcoming", "done"] as const;
export type TaskBucket = (typeof TASK_BUCKETS)[number];

export const TASK_BUCKET_LABEL: Record<TaskBucket, string> = {
  overdue: "Overdue",
  today: "Today",
  upcoming: "Upcoming",
  done: "Done",
};

/** The agenda's groups, in order. */
export const TASK_GROUPS = ["overdue", "today", "tomorrow", "week", "later", "done"] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

export const TASK_GROUP_LABEL: Record<TaskGroup, string> = {
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
  week: "This week",
  later: "Later",
  done: "Done",
};

export const TASK_SCOPES = ["mine", "team"] as const;
export type TaskScope = (typeof TASK_SCOPES)[number];

/** The page's title follows whose tasks it shows: the heading, the browser tab and its states. */
export const TASK_SCOPE_TITLE: Record<TaskScope, string> = {
  mine: "My tasks",
  team: "Everyone's tasks",
};

/** The Tasks page: the agenda (list) or the week planner. */
export const TASK_LAYOUTS = ["list", "week"] as const;
export type TaskLayout = (typeof TASK_LAYOUTS)[number];

/** A lead, deal or account the record picker offers. */
export type TaskSubjectOption = {
  type: SubjectType;
  id: string;
  label: string;
  /** The person on it, to tell two records with similar names apart. */
  person: string | null;
};

/** The task's record in the task's detail: a few facts, and its latest activity. */
export type TaskRecordFacts = {
  /** The lead's status, the deal's stage or the account's lifecycle. */
  status: string | null;
  /** The deal's value. */
  amount: number | null;
  grade: { grade: Grade; score: number | null } | null;
  /** The account's town. */
  info: string | null;
  lastActivity: { title: string; at: string } | null;
};

/** One task opened from the Tasks page. */
export type TaskDetail = {
  task: TaskView;
  record: TaskRecordFacts;
  /** Added, then done: what happened to the task, oldest first. */
  history: { at: string; label: string }[];
};
