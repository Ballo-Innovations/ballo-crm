import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  completeTask,
  createTask,
  deleteTask,
  moveTasks,
  RESTORE_WINDOW_MS,
  restoreTask,
  updateTask,
} from "./mutations";
import { getTaskDetail, listMyTasks, searchTaskSubjects } from "./queries";

// The Tasks page against a real database: the agenda's groups and what each row shows, moving
// tasks, Undo of a delete, the form's record picker and a task's detail.
const TAG = `tka${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let rep: SessionUser;
let mate: SessionUser;
let planner: SessionUser;
let outsider: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;
let accountId: string;
let graceId: string;
let oppId: string;
let leadId: string;
let convertedLeadId: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const input = (over: Record<string, string> = {}) => ({
  title: "Call back about pricing",
  kind: "CALL",
  dueDate: "2031-03-03",
  dueTime: "09:30",
  ...over,
});
const lead = () => ({ type: "lead" as const, id: leadId });
const deal = () => ({ type: "opportunity" as const, id: oppId });
const audits = (entityId: string) =>
  org.db.auditLog.findMany({ where: { entityId }, orderBy: { at: "asc" } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  mate = await org.user("mate", "REP", `${TAG}-a`);
  planner = await org.user("plan", "REP", `${TAG}-a`);
  outsider = await org.user("out", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER");
  readonly = await org.user("ro", "READONLY");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id, city: "Kafue" },
    })
  ).id;
  graceId = (
    await org.db.contact.create({
      data: {
        accountId,
        firstName: "Grace",
        lastName: "Lungu",
        title: "Finance manager",
        phone: "+260 97 555 0110",
        email: "grace@kafuefoods.example",
        influence: 5,
      },
    })
  ).id;
  await org.db.contact.create({
    data: { accountId, firstName: "Peter", lastName: "Chanda", influence: 2 },
  });
  oppId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Cold room`,
        accountId,
        ownerId: rep.id,
        amount: 5_000_00,
        closeDate: new Date("2031-06-30"),
        grade: "GOLD",
        score: 58,
      },
    })
  ).id;
  leadId = (
    await org.db.lead.create({
      data: {
        company: `${TAG} Chongwe Cold Chain`,
        contactName: "Mutale Bwalya",
        phone: "+260 97 555 0142",
        email: "mutale@chongwe.example",
        ownerId: rep.id,
        grade: "GOLD",
        fitScore: 74,
      },
    })
  ).id;
  convertedLeadId = (
    await org.db.lead.create({
      data: {
        company: `${TAG} Chongwe Old`,
        contactName: "Mutale Bwalya",
        ownerId: rep.id,
        status: "CONVERTED",
      },
    })
  ).id;
});

afterAll(() => org.remove());

describe("saving a task", () => {
  it("drops a bullet or dash typed in front of the title, on add and on edit", async () => {
    const task = await createTask(rep, lead(), input({ title: "- Do followup" }));
    expect(task.title).toBe("Do followup");
    const edited = await updateTask(rep, task.id, input({ title: "• Call back" }));
    expect(edited.title).toBe("Call back");
    const err = await caught(createTask(rep, lead(), input({ title: " -- " })));
    expect(err.fields).toMatchObject({ title: "Say what needs doing." });
  });

  it("reads the date and time on the organisation's own clock", async () => {
    await db.organisation.update({ where: { id: org.id }, data: { timeZone: "Europe/London" } });
    try {
      const task = await createTask(
        rep,
        lead(),
        input({ title: "London call", dueDate: "2031-07-01", dueTime: "09:00" }),
      );
      // British summer time is an hour ahead of UTC.
      expect(task.dueAt.toISOString()).toBe("2031-07-01T08:00:00.000Z");
      const moved = await updateTask(
        rep,
        task.id,
        input({ title: "London call", dueDate: "2031-12-01", dueTime: "09:00" }),
      );
      expect(moved.dueAt.toISOString()).toBe("2031-12-01T09:00:00.000Z");
    } finally {
      await db.organisation.update({ where: { id: org.id }, data: { timeZone: "Africa/Lusaka" } });
    }
  });
});

describe("the agenda", () => {
  // Tue 8 Jan 2030, 10:40 in Lusaka.
  const now = new Date("2030-01-08T08:40:00Z");
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    type Fields = Omit<Prisma.TaskUncheckedCreateInput, "title" | "ownerId"> & {
      ownerId?: string;
    };
    const make = async (key: string, data: Fields) => {
      const row = await org.db.task.create({
        data: { title: `${TAG} ${key}`, ownerId: planner.id, ...data },
      });
      ids[key] = row.id;
    };
    await make("overdue", { kind: "CALL", dueAt: new Date("2030-01-07T07:00:00Z"), leadId });
    await make("today", {
      kind: "MEETING",
      dueAt: new Date("2030-01-08T12:00:00Z"),
      note: "Video call: meet.example.zm/kafue. Bring the uptime report.",
      accountId,
    });
    await make("tomorrow", { kind: "EMAIL", dueAt: new Date("2030-01-09T07:00:00Z"), opportunityId: oppId });
    await make("week", {
      kind: "TODO",
      dueAt: new Date("2030-01-11T07:00:00Z"),
      source: "AUTOMATION",
      note: 'Added by the rule "Deal quiet for 14 days".',
      opportunityId: oppId,
    });
    await make("later", { kind: "CALL", dueAt: new Date("2030-01-20T07:00:00Z"), leadId });
    await make("done", {
      kind: "CALL",
      dueAt: new Date("2030-01-07T08:00:00Z"),
      doneAt: new Date("2030-01-07T09:00:00Z"),
      leadId,
    });
    await make("longDone", {
      kind: "TODO",
      dueAt: new Date("2029-12-26T08:00:00Z"),
      doneAt: new Date("2029-12-26T09:00:00Z"),
      leadId,
    });
    await make("mates", {
      kind: "CALL",
      dueAt: new Date("2030-01-08T13:00:00Z"),
      leadId,
      ownerId: mate.id,
    });
  });

  it("groups the user's tasks overdue, today, tomorrow, this week, later and done", async () => {
    const mine = await listMyTasks(planner, "mine", now);
    const group = (g: keyof typeof mine.buckets) => mine.buckets[g].map((t) => t.id);
    expect(group("overdue")).toEqual([ids.overdue]);
    expect(group("today")).toEqual([ids.today]);
    expect(group("tomorrow")).toEqual([ids.tomorrow]);
    expect(group("week")).toEqual([ids.week]);
    expect(group("later")).toEqual([ids.later]);
    // The Done group keeps the last 7 days.
    expect(group("done")).toEqual([ids.done]);
    expect(mine.tasks.map((t) => t.id)).not.toContain(ids.longDone);
    expect(mine.tasks.map((t) => t.id)).not.toContain(ids.mates);
    expect(mine).toMatchObject({
      scope: "mine",
      canSeeTeam: false,
      counts: null,
      owners: [],
      canAdd: true,
      timeZone: "Africa/Lusaka",
      now: now.toISOString(),
      week: null,
      capped: false,
      // The overdue call is due; the one next week is not.
      callsDue: 1,
    });
  });

  it("shows the person to reach, the rule that added a task and a meeting's link", async () => {
    const { tasks } = await listMyTasks(planner, "mine", now);
    const byKey = (key: string) => tasks.find((t) => t.id === ids[key])!;
    expect(byKey("overdue").person).toEqual({
      name: "Mutale Bwalya",
      role: null,
      phone: "+260 97 555 0142",
      email: "mutale@chongwe.example",
      contactId: null,
    });
    // The account's most influential contact.
    expect(byKey("today").person).toEqual({
      name: "Grace Lungu",
      role: "Finance manager",
      phone: "+260 97 555 0110",
      email: "grace@kafuefoods.example",
      contactId: graceId,
    });
    expect(byKey("today").meetingUrl).toBe("https://meet.example.zm/kafue");
    expect(byKey("tomorrow").person?.name).toBe("Grace Lungu");
    expect(byKey("week")).toMatchObject({
      source: "AUTOMATION",
      rule: "Deal quiet for 14 days",
      meetingUrl: null,
    });
    expect(byKey("overdue")).toMatchObject({ source: "MANUAL", rule: null, overdue: true });
  });

  it("adds the planner's week, finished ones included, without changing the Done group", async () => {
    const week = await listMyTasks(planner, "mine", now, { week: "2029-12-26" });
    expect(week.week).toBe("2029-12-24");
    expect(week.tasks.map((t) => t.id)).toContain(ids.longDone);
    expect(week.buckets.done.map((t) => t.id)).toEqual([ids.done]);
    expect((await listMyTasks(planner, "mine", now, { week: "soon" })).week).toBe("2030-01-07");
  });

  it("lets a manager see everyone's, with the counts for Mine and Everyone and the people", async () => {
    const team = await listMyTasks(manager, "team", now);
    expect(team.scope).toBe("team");
    const shown = team.tasks.map((t) => t.id);
    expect(shown).toContain(ids.mates);
    expect(shown).toContain(ids.overdue);
    expect(team.counts).toEqual({ mine: 0, team: expect.any(Number) });
    expect(team.counts!.team).toBeGreaterThanOrEqual(6);
    expect(team.owners.map((o) => o.id)).toEqual(
      expect.arrayContaining([rep.id, mate.id, planner.id, manager.id]),
    );
    const mine = await listMyTasks(manager, "mine", now);
    expect(mine.tasks).toEqual([]);
    expect(mine.counts).toEqual(team.counts);
  });
});

describe("moving tasks", () => {
  it("gives tasks new due times, each audited, and Undo puts each back", async () => {
    const first = await createTask(rep, deal(), input({ title: "Move one" }));
    const second = await createTask(
      rep,
      deal(),
      input({ title: "Move two", dueDate: "2031-03-04" }),
    );
    await org.db.task.update({ where: { id: first.id }, data: { dueNotifiedAt: new Date() } });
    const to = "2031-04-01T07:00:00.000Z";
    const moved = await moveTasks(rep, {
      moves: [
        { id: first.id, dueAt: to },
        { id: second.id, dueAt: to },
      ],
    });
    expect(moved.map((t) => t.dueAt.toISOString())).toEqual([to, to]);
    const row = await org.db.task.findUniqueOrThrow({ where: { id: first.id } });
    // A new due time is a new reminder.
    expect(row.dueNotifiedAt).toBeNull();
    expect((await audits(first.id)).map((a) => a.action)).toEqual(["CREATE", "UPDATE"]);

    await moveTasks(rep, {
      moves: [
        { id: first.id, dueAt: first.dueAt.toISOString() },
        { id: second.id, dueAt: second.dueAt.toISOString() },
      ],
    });
    const back = await org.db.task.findMany({
      where: { id: { in: [first.id, second.id] } },
      orderBy: { title: "asc" },
    });
    expect(back.map((t) => t.dueAt.toISOString())).toEqual([
      first.dueAt.toISOString(),
      second.dueAt.toISOString(),
    ]);
  });

  it("leaves a finished task where it is", async () => {
    const task = await createTask(rep, deal(), input({ title: "Finished move" }));
    await completeTask(rep, task.id);
    expect(
      await moveTasks(rep, { moves: [{ id: task.id, dueAt: "2031-05-01T07:00:00.000Z" }] }),
    ).toEqual([]);
    const row = await org.db.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.dueAt.toISOString()).toBe(task.dueAt.toISOString());
  });

  it("is only for whoever may change every task in the move", async () => {
    const task = await createTask(rep, deal(), input({ title: "Not yours" }));
    const moves = { moves: [{ id: task.id, dueAt: "2031-05-01T07:00:00.000Z" }] };
    expect((await caught(moveTasks(mate, moves))).code).toBe("FORBIDDEN");
    expect((await caught(moveTasks(outsider, moves))).code).toBe("NOT_FOUND");
    expect((await caught(moveTasks(readonly, moves))).code).toBe("FORBIDDEN");
    expect((await caught(moveTasks(rep, { moves: [] }))).code).toBe("VALIDATION");
    expect(
      (await caught(moveTasks(rep, { moves: [{ id: task.id, dueAt: "tomorrow" }] }))).code,
    ).toBe("VALIDATION");
    // One task the user may not change stops the whole move.
    const mine = await createTask(mate, deal(), input({ title: "Mate's own" }));
    const err = await caught(
      moveTasks(mate, {
        moves: [
          { id: mine.id, dueAt: "2031-05-01T07:00:00.000Z" },
          { id: task.id, dueAt: "2031-05-01T07:00:00.000Z" },
        ],
      }),
    );
    expect(err.code).toBe("FORBIDDEN");
    const untouched = await org.db.task.findUniqueOrThrow({ where: { id: mine.id } });
    expect(untouched.dueAt.toISOString()).toBe(mine.dueAt.toISOString());
  });
});

describe("Undo of a delete", () => {
  it("puts the same task back, from the audit log, for the person who deleted it", async () => {
    const task = await createTask(
      manager,
      deal(),
      input({ title: "Undo me", kind: "MEETING", note: "Bring the deck", ownerId: rep.id }),
    );
    await deleteTask(rep, task.id);
    expect(await org.db.task.findUnique({ where: { id: task.id } })).toBeNull();

    // Not for someone else, a read-only role, or once half an hour has gone.
    expect((await caught(restoreTask(manager, task.id))).code).toBe("NOT_FOUND");
    expect((await caught(restoreTask(readonly, task.id))).code).toBe("FORBIDDEN");
    const late = new Date(Date.now() + RESTORE_WINDOW_MS + 60_000);
    expect((await caught(restoreTask(rep, task.id, late))).code).toBe("NOT_FOUND");

    const back = await restoreTask(rep, task.id);
    expect(back).toMatchObject({
      id: task.id,
      title: "Undo me",
      kind: "MEETING",
      note: "Bring the deck",
      ownerId: rep.id,
      createdById: manager.id,
      source: "MANUAL",
      doneAt: null,
      opportunity: { id: oppId },
    });
    expect(back.dueAt.toISOString()).toBe(task.dueAt.toISOString());
    expect(back.createdAt.toISOString()).toBe(task.createdAt.toISOString());
    expect((await audits(task.id)).map((a) => a.action)).toEqual(["CREATE", "DELETE", "CREATE"]);

    // Undo twice brings back one task.
    expect((await restoreTask(rep, task.id)).id).toBe(task.id);
    expect(await org.db.task.count({ where: { id: task.id } })).toBe(1);
    expect((await audits(task.id)).length).toBe(3);
  });

  it("is refused for a task that was never deleted, or an id that is not one", async () => {
    expect((await caught(restoreTask(rep, "nonexistent-task"))).code).toBe("NOT_FOUND");
    expect((await caught(restoreTask(rep, ""))).code).toBe("VALIDATION");
  });
});

describe("the record picker", () => {
  it("offers the user's own recent records when nothing is typed, never a converted lead", async () => {
    const recent = await searchTaskSubjects(rep, "");
    const types = recent.map((r) => `${r.type}:${r.id}`);
    expect(types).toEqual(
      expect.arrayContaining([`lead:${leadId}`, `opportunity:${oppId}`, `account:${accountId}`]),
    );
    expect(types).not.toContain(`lead:${convertedLeadId}`);
    expect(recent.length).toBeLessThanOrEqual(5);
  });

  it("finds a record by its name or its person, with the person on it", async () => {
    expect(await searchTaskSubjects(rep, "mutale bwalya")).toEqual([
      { type: "lead", id: leadId, label: `${TAG} Chongwe Cold Chain`, person: "Mutale Bwalya" },
    ]);
    const byContact = await searchTaskSubjects(rep, "grace");
    expect(byContact).toContainEqual({
      type: "account",
      id: accountId,
      label: `${TAG} Kafue Foods`,
      person: "Grace Lungu",
    });
    const byAccount = await searchTaskSubjects(rep, `${TAG} kafue`);
    expect(byAccount.map((r) => r.type).sort()).toEqual(["account", "opportunity"]);
    expect(byAccount.find((r) => r.type === "opportunity")).toMatchObject({
      id: oppId,
      person: "Grace Lungu",
    });
  });

  it("offers only records the user may add a task to", async () => {
    // A teammate sees the rep's lead but may not add to it; a manager may.
    expect(await searchTaskSubjects(mate, `${TAG} Chongwe`)).toEqual([]);
    expect((await searchTaskSubjects(manager, `${TAG} Chongwe`)).map((r) => r.id)).toEqual([
      leadId,
    ]);
    expect(await searchTaskSubjects(outsider, TAG)).toEqual([]);
    expect(await searchTaskSubjects(readonly, TAG)).toEqual([]);
    expect((await caught(searchTaskSubjects(rep, "x".repeat(81)))).code).toBe("VALIDATION");
  });
});

describe("a task's detail", () => {
  it("shows the deal's stage, value and grade, its latest activity and who added and finished it", async () => {
    await org.db.engagementEvent.create({
      data: {
        accountId,
        opportunityId: oppId,
        type: "CALL",
        title: "Pricing call with Grace",
        occurredAt: new Date("2030-01-05T09:00:00Z"),
      },
    });
    const task = await createTask(
      manager,
      deal(),
      input({ title: "Send the contract", ownerId: rep.id }),
    );
    await completeTask(manager, task.id);
    const detail = await getTaskDetail(rep, task.id);
    expect(detail!.task).toMatchObject({ id: task.id, title: "Send the contract" });
    expect(detail!.record).toMatchObject({
      amount: 5_000_00,
      grade: { grade: "GOLD", score: 58 },
      lastActivity: { title: "Pricing call with Grace", at: "2030-01-05T09:00:00.000Z" },
    });
    expect(typeof detail!.record.status).toBe("string");
    expect(detail!.history.map((h) => h.label)).toEqual([
      `Added by ${manager.name}`,
      `Done by ${manager.name}`,
    ]);
    expect((await getTaskDetail(manager, task.id))!.history.map((h) => h.label)).toEqual([
      "Added by you",
      "Done by you",
    ]);
  });

  it("shows a lead's status and grade, an account's lifecycle and town, and a rule's task", async () => {
    const onLead = await createTask(rep, lead(), input({ title: "Lead detail" }));
    expect((await getTaskDetail(rep, onLead.id))!.record).toMatchObject({
      status: "New",
      amount: null,
      grade: { grade: "GOLD", score: 74 },
    });
    const onAccount = await createTask(rep, { type: "account", id: accountId }, input());
    expect((await getTaskDetail(rep, onAccount.id))!.record).toMatchObject({
      status: "Prospect",
      info: "Kafue",
    });
    const ruled = await org.db.task.create({
      data: {
        title: "Check in",
        dueAt: new Date("2031-01-01T07:00:00Z"),
        ownerId: rep.id,
        source: "AUTOMATION",
        note: 'Added by the rule "Deal quiet for 14 days".',
        opportunityId: oppId,
      },
    });
    expect((await getTaskDetail(rep, ruled.id))!.history.map((h) => h.label)).toEqual([
      'Added by the rule "Deal quiet for 14 days"',
    ]);
  });

  it("is nothing for someone who cannot open the record", async () => {
    const task = await createTask(rep, deal(), input({ title: "Hidden" }));
    expect(await getTaskDetail(outsider, task.id)).toBeNull();
  });
});
