// tasks module - reads. A task is visible to whoever can open the record it sits on.

import "server-only";

import { LeadStatus, TaskKind, TaskSource, type Prisma } from "@prisma/client";

import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, opportunityReadFilter, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { LIFECYCLE_LABEL } from "@/modules/accounts/types";
import { getStageConfig, leadReadFilter, listLeadOwnerOptions } from "@/modules/pipeline/queries";
import { canEditLead, canEditOpportunity, stageName } from "@/modules/pipeline/service";
import { LEAD_STATUS_LABEL } from "@/modules/pipeline/types";

import {
  addDays,
  canAssignTasks,
  canChangeTask,
  canWorkTasks,
  cleanTaskTitle,
  dayOf,
  doneSince,
  groupOf,
  isOverdue,
  meetingUrlOf,
  ruleNameOf,
  sortTasks,
  weekStart,
  weekWindow,
  zonedToUtc,
} from "./service";
import {
  subjectSearchSchema,
  TASK_GROUPS,
  taskIdSchema,
  type TaskDetail,
  type TaskGroup,
  type TaskPanelData,
  type TaskPerson,
  type TaskRecordFacts,
  type TaskScope,
  type TaskSubject,
  type TaskSubjectOption,
  type TaskView,
} from "./types";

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
  source: true,
  createdAt: true,
  owner: { select: { id: true, name: true } },
  lead: {
    select: { id: true, company: true, contactName: true, phone: true, email: true, emailInvalid: true },
  },
  opportunity: { select: { id: true, name: true, accountId: true } },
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

/** An address that has bounced is no way to reach someone. */
const usableEmail = (p: { email: string | null; emailInvalid: string | null }) =>
  p.email && p.email !== p.emailInvalid ? p.email : null;

const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

const CONTACT_SELECT = {
  id: true,
  accountId: true,
  firstName: true,
  lastName: true,
  title: true,
  phone: true,
  email: true,
  emailInvalid: true,
} as const;

type ContactRow = Prisma.ContactGetPayload<{ select: typeof CONTACT_SELECT }>;

/** The account a deal or account task reaches people through. */
const accountIdOf = (row: TaskRow) => row.opportunity?.accountId ?? row.account?.id ?? null;

/**
 * The main contact of each account behind these tasks (the most influential, then the first
 * added), on accounts the user can open.
 */
async function mainContacts(
  db: TenantClient,
  user: RbacUser,
  rows: readonly TaskRow[],
): Promise<Map<string, ContactRow>> {
  const ids = [...new Set(rows.map(accountIdOf).filter((id): id is string => id !== null))];
  if (!ids.length) return new Map();
  const contacts = await db.contact.findMany({
    where: { AND: [{ accountId: { in: ids } }, { account: accountReadFilter(user) }] },
    orderBy: [{ influence: "desc" }, { id: "asc" }],
    distinct: ["accountId"],
    select: CONTACT_SELECT,
  });
  return new Map(contacts.map((c) => [c.accountId, c]));
}

function contactPerson(c: ContactRow): TaskPerson | null {
  const name = `${c.firstName} ${c.lastName}`.trim();
  if (!name) return null;
  return {
    name,
    role: blank(c.title),
    phone: blank(c.phone),
    email: usableEmail(c),
    contactId: c.id,
  };
}

/** Who to reach for a task: the lead's contact, or the main contact of the deal's account. */
function personOf(row: TaskRow, contacts: Map<string, ContactRow>): TaskPerson | null {
  if (row.lead) {
    const name = blank(row.lead.contactName);
    if (!name) return null;
    return {
      name,
      role: null,
      phone: blank(row.lead.phone),
      email: usableEmail(row.lead),
      contactId: null,
    };
  }
  const accountId = accountIdOf(row);
  const contact = accountId ? contacts.get(accountId) : undefined;
  return contact ? contactPerson(contact) : null;
}

export function toTaskView(
  row: TaskRow,
  user: RbacUser,
  now: Date = new Date(),
  person: TaskPerson | null = null,
): TaskView {
  return {
    id: row.id,
    title: cleanTaskTitle(row.title) || row.title,
    kind: row.kind,
    note: row.note,
    dueAt: row.dueAt.toISOString(),
    doneAt: row.doneAt?.toISOString() ?? null,
    overdue: isOverdue(row, now),
    owner: row.owner,
    subject: subjectOf(row),
    canChange: canChangeTask(user, row),
    source: row.source,
    rule: row.source === TaskSource.AUTOMATION ? ruleNameOf(row.note) : null,
    person,
    meetingUrl: row.kind === TaskKind.MEETING ? meetingUrlOf(row.note) : null,
    createdAt: row.createdAt.toISOString(),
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

/** The most open tasks the Tasks page loads at once. */
export const OPEN_TASKS_SHOWN = 300;
/** The most finished tasks it loads (the last 7 days). */
const DONE_TASKS_SHOWN = 100;

export type MyTasks = {
  /** Every task loaded: open ones, those done in the last 7 days, and the planner's week. */
  tasks: TaskView[];
  /** The agenda's groups, in the organisation's time zone. */
  buckets: Record<TaskGroup, TaskView[]>;
  /** Whether Everyone is offered (managers and admins). */
  canSeeTeam: boolean;
  scope: TaskScope;
  /** Open tasks for the Mine | Everyone switch; null when there is no switch. */
  counts: { mine: number; team: number } | null;
  /** The user's own open call tasks due by the end of today: the Call list. */
  callsDue: number;
  /** People a manager or admin can give a task to; empty for everyone else. */
  owners: { id: string; name: string }[];
  /** Whether the user may add tasks at all. */
  canAdd: boolean;
  timeZone: string;
  /** The server's clock, so the first render groups as the server did. */
  now: string;
  /** The Monday of the planner's week; null for the list. */
  week: string | null;
  /** More open tasks than are shown. */
  capped: boolean;
};

/**
 * The Tasks page: the user's own tasks, or for a manager or admin everyone's on the records
 * they can open, grouped overdue, today, tomorrow, this week, later and done in the last 7
 * days. With `week` (any day of it), also that week's tasks for the planner.
 */
export async function listMyTasks(
  user: RbacUser,
  requested: TaskScope = "mine",
  now: Date = new Date(),
  options: { week?: string | null } = {},
): Promise<MyTasks> {
  const db = tenantDb(user.organisationId);
  const [{ timeZone }, readFilter] = await Promise.all([
    getOrganisationLocale(user.organisationId),
    taskReadFilter(user),
  ]);
  const canSeeTeam = canAssignTasks(user);
  const scope: TaskScope = requested === "team" && canSeeTeam ? "team" : "mine";
  const mine: Prisma.TaskWhereInput = { ownerId: user.id };
  const visible: Prisma.TaskWhereInput = { AND: [readFilter, scope === "mine" ? mine : {}] };
  const since = doneSince(now, timeZone);
  const week =
    options.week === undefined || options.week === null
      ? null
      : weekStart(now, timeZone, options.week);
  const window = week ? weekWindow(week, timeZone) : null;
  const endOfToday = zonedToUtc(addDays(dayOf(now, timeZone), 1), "00:00", timeZone);

  const [open, done, inWeek, mineOpen, teamOpen, callsDue, owners] = await Promise.all([
    db.task.findMany({
      where: { AND: [visible, { doneAt: null }] },
      select: TASK_SELECT,
      orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      take: OPEN_TASKS_SHOWN + 1,
    }),
    db.task.findMany({
      where: { AND: [visible, { doneAt: { gte: since } }] },
      select: TASK_SELECT,
      orderBy: { doneAt: "desc" },
      take: DONE_TASKS_SHOWN,
    }),
    window
      ? db.task.findMany({
          where: {
            AND: [
              visible,
              {
                OR: [
                  { doneAt: null, dueAt: { gte: window.from, lt: window.to } },
                  { doneAt: { gte: window.from, lt: window.to } },
                ],
              },
            ],
          },
          select: TASK_SELECT,
          orderBy: { dueAt: "asc" },
          take: OPEN_TASKS_SHOWN,
        })
      : Promise.resolve([]),
    canSeeTeam
      ? db.task.count({ where: { AND: [readFilter, mine, { doneAt: null }] } })
      : Promise.resolve(0),
    canSeeTeam
      ? db.task.count({ where: { AND: [readFilter, { doneAt: null }] } })
      : Promise.resolve(0),
    db.task.count({
      where: {
        AND: [
          readFilter,
          mine,
          { doneAt: null, kind: TaskKind.CALL, dueAt: { lt: endOfToday } },
        ],
      },
    }),
    canSeeTeam ? listLeadOwnerOptions(user) : Promise.resolve([]),
  ]);

  const capped = open.length > OPEN_TASKS_SHOWN;
  const rows = new Map<string, TaskRow>();
  for (const row of [...open.slice(0, OPEN_TASKS_SHOWN), ...done, ...inWeek]) {
    rows.set(row.id, row);
  }
  const all = sortTasks([...rows.values()]);
  const contacts = await mainContacts(db, user, all);

  const buckets = Object.fromEntries(TASK_GROUPS.map((g) => [g, [] as TaskView[]])) as Record<
    TaskGroup,
    TaskView[]
  >;
  const tasks: TaskView[] = [];
  for (const row of all) {
    const view = toTaskView(row, user, now, personOf(row, contacts));
    tasks.push(view);
    // The planner's week may reach further back than the Done group's 7 days.
    if (row.doneAt && row.doneAt < since) continue;
    buckets[groupOf(row, now, timeZone)].push(view);
  }

  return {
    tasks,
    buckets,
    canSeeTeam,
    scope,
    counts: canSeeTeam ? { mine: mineOpen, team: teamOpen } : null,
    callsDue,
    owners,
    canAdd: canWorkTasks(user),
    timeZone,
    now: now.toISOString(),
    week,
    capped,
  };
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

/** How many records the picker offers: a few recent ones, or more matches for a search. */
const RECENT_SUBJECTS = 5;
const MATCHED_SUBJECTS = 8;

/**
 * The record picker in the task form: the leads, deals and accounts the user may add a task
 * to, matching a name or a person. With nothing typed, the user's own most recently changed.
 */
export async function searchTaskSubjects(
  user: RbacUser,
  rawQuery: unknown,
): Promise<TaskSubjectOption[]> {
  if (!canWorkTasks(user)) return [];
  const q = parseInput(subjectSearchSchema, rawQuery);
  const db = tenantDb(user.organisationId);
  const take = q ? MATCHED_SUBJECTS : RECENT_SUBJECTS;
  const text = q ? { contains: q, mode: "insensitive" as const } : null;
  const own = q ? {} : { ownerId: user.id };

  const [leads, deals, accounts] = await Promise.all([
    db.lead.findMany({
      where: {
        AND: [
          await leadReadFilter(user),
          own,
          // A converted lead is closed: its follow-up continues on the deal.
          { status: { not: LeadStatus.CONVERTED } },
          text ? { OR: [{ company: text }, { contactName: text }] } : {},
        ],
      },
      select: { id: true, company: true, contactName: true, ownerId: true, status: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      // Some may be another rep's, which this user can see but not add to.
      take: take * 3,
    }),
    db.opportunity.findMany({
      where: {
        AND: [
          opportunityReadFilter(user),
          own,
          text ? { OR: [{ name: text }, { account: { name: text } }] } : {},
        ],
      },
      select: { id: true, name: true, accountId: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take,
    }),
    db.account.findMany({
      where: {
        AND: [
          accountReadFilter(user),
          own,
          text
            ? {
                OR: [
                  { name: text },
                  { contacts: { some: { OR: [{ firstName: text }, { lastName: text }] } } },
                ],
              }
            : {},
        ],
      },
      select: { id: true, name: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take,
    }),
  ]);

  const accountIds = [...new Set([...deals.map((d) => d.accountId), ...accounts.map((a) => a.id)])];
  const contacts = accountIds.length
    ? await db.contact.findMany({
        where: { AND: [{ accountId: { in: accountIds } }, { account: accountReadFilter(user) }] },
        orderBy: [{ influence: "desc" }, { id: "asc" }],
        distinct: ["accountId"],
        select: CONTACT_SELECT,
      })
    : [];
  const personOn = new Map(contacts.map((c) => [c.accountId, contactPerson(c)?.name ?? null]));

  type Found = TaskSubjectOption & { updatedAt: Date };
  const found: Found[] = [
    ...leads
      .filter((l) => canEditLead(user, l))
      .map((l) => ({
        type: "lead" as const,
        id: l.id,
        label: l.company,
        person: blank(l.contactName),
        updatedAt: l.updatedAt,
      })),
    ...deals.map((d) => ({
      type: "opportunity" as const,
      id: d.id,
      label: d.name,
      person: personOn.get(d.accountId) ?? null,
      updatedAt: d.updatedAt,
    })),
    ...accounts.map((a) => ({
      type: "account" as const,
      id: a.id,
      label: a.name,
      person: personOn.get(a.id) ?? null,
      updatedAt: a.updatedAt,
    })),
  ];
  return found
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id))
    .slice(0, take)
    .map((f) => ({ type: f.type, id: f.id, label: f.label, person: f.person }));
}

const LATEST_EVENT = {
  orderBy: { occurredAt: "desc" },
  take: 1,
  select: { title: true, occurredAt: true },
} as const;

/** A few facts about the task's record, and its latest activity. */
async function recordFacts(db: TenantClient, row: TaskRow): Promise<TaskRecordFacts> {
  const none: TaskRecordFacts = {
    status: null,
    amount: null,
    grade: null,
    info: null,
    lastActivity: null,
  };
  if (row.lead) {
    const lead = await db.lead.findFirst({
      where: { id: row.lead.id },
      select: { status: true, grade: true, fitScore: true },
    });
    if (!lead) return none;
    return {
      ...none,
      status: LEAD_STATUS_LABEL[lead.status],
      grade: lead.grade ? { grade: lead.grade, score: lead.fitScore } : null,
    };
  }
  if (row.opportunity) {
    const [deal, stages] = await Promise.all([
      db.opportunity.findFirst({
        where: { id: row.opportunity.id },
        select: { stage: true, amount: true, grade: true, score: true, events: LATEST_EVENT },
      }),
      getStageConfig(db),
    ]);
    if (!deal) return none;
    const last = deal.events[0];
    return {
      ...none,
      status: stageName(stages, deal.stage),
      amount: deal.amount,
      grade: { grade: deal.grade, score: deal.score },
      lastActivity: last ? { title: last.title, at: last.occurredAt.toISOString() } : null,
    };
  }
  const account = await db.account.findFirst({
    where: { id: row.account!.id },
    select: { lifecycle: true, city: true, events: LATEST_EVENT },
  });
  if (!account) return none;
  const last = account.events[0];
  return {
    ...none,
    status: LIFECYCLE_LABEL[account.lifecycle],
    info: blank(account.city),
    lastActivity: last ? { title: last.title, at: last.occurredAt.toISOString() } : null,
  };
}

/** Who finished a task: the person whose change set its done time, from the audit log. */
async function finishedBy(db: TenantClient, taskId: string): Promise<string | null> {
  const changes = await db.auditLog.findMany({
    where: { entity: "Task", entityId: taskId, action: "UPDATE" },
    orderBy: { at: "desc" },
    take: 20,
    select: { actorId: true, after: true },
  });
  for (const c of changes) {
    const after = c.after;
    if (after && typeof after === "object" && !Array.isArray(after) && after.doneAt) {
      return c.actorId;
    }
  }
  return null;
}

/** Added (by whom, or by which rule), then done (by whom): oldest first. */
async function historyOf(
  db: TenantClient,
  user: RbacUser,
  row: TaskRow,
): Promise<TaskDetail["history"]> {
  const doneBy = row.doneAt ? await finishedBy(db, row.id) : null;
  const ids = [row.createdById, doneBy].filter((id): id is string => !!id && id !== user.id);
  const people = ids.length
    ? await db.user.findMany({
        where: {
          id: { in: ids },
          memberships: { some: { organisationId: user.organisationId } },
        },
        select: { id: true, name: true },
      })
    : [];
  const nameOf = (id: string | null) =>
    id === user.id ? "you" : (people.find((p) => p.id === id)?.name ?? null);

  let added: string;
  if (row.source === TaskSource.AUTOMATION) {
    const rule = ruleNameOf(row.note);
    added = rule ? `Added by the rule "${rule}"` : "Added by a rule";
  } else if (row.source === TaskSource.SEQUENCE) {
    added = "Added by a sequence step";
  } else {
    const who = nameOf(row.createdById);
    added = who ? `Added by ${who}` : "Added";
  }
  const history = [{ at: row.createdAt.toISOString(), label: added }];
  if (row.doneAt) {
    const who = nameOf(doneBy);
    history.push({ at: row.doneAt.toISOString(), label: who ? `Done by ${who}` : "Done" });
  }
  return history;
}

/** One task for its detail on the Tasks page, if the user can open its record. */
export async function getTaskDetail(
  user: RbacUser,
  rawId: unknown,
  now: Date = new Date(),
): Promise<TaskDetail | null> {
  const id = parseInput(taskIdSchema, rawId);
  const db = tenantDb(user.organisationId);
  const row = await db.task.findFirst({
    where: { AND: [await taskReadFilter(user), { id }] },
    select: TASK_SELECT,
  });
  if (!row) return null;
  const [contacts, record, history] = await Promise.all([
    mainContacts(db, user, [row]),
    recordFacts(db, row),
    historyOf(db, user, row),
  ]);
  return { task: toTaskView(row, user, now, personOf(row, contacts)), record, history };
}
