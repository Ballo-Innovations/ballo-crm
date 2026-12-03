import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { listNotifications } from "@/modules/notifications/queries";
import { listBoard, listLeads } from "@/modules/pipeline/queries";
import { parseBoardParams, parseLeadListParams } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  completeTask,
  createTask,
  deleteTask,
  reopenTask,
  sweepDueTasks,
  updateTask,
} from "./mutations";
import { countOverdueTasks, getTaskPanel, listMyTasks } from "./queries";

// E14-02 against a real database.
const TAG = `tk${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let rep: SessionUser;
let mate: SessionUser;
let outsider: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;
let accountId: string;
let oppId: string;
let leadId: string;
let convertedLeadId: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const input = (over: Record<string, string> = {}) => ({
  title: "Call back about pricing",
  kind: "CALL",
  dueDate: "2030-01-10",
  dueTime: "09:30",
  ...over,
});
const deal = () => ({ type: "opportunity" as const, id: oppId });
const audits = (entityId: string) => org.db.auditLog.findMany({ where: { entityId } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  mate = await org.user("mate", "REP", `${TAG}-a`);
  outsider = await org.user("out", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER");
  readonly = await org.user("ro", "READONLY");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  oppId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Racks`,
        accountId,
        ownerId: rep.id,
        amount: 5_000_00,
        closeDate: new Date("2030-06-30"),
        lastActivityAt: new Date("2026-01-01T00:00:00Z"),
      },
    })
  ).id;
  leadId = (
    await org.db.lead.create({
      data: { company: `${TAG} Lumwana Stores`, contactName: "Mutale Bwalya", ownerId: rep.id },
    })
  ).id;
  convertedLeadId = (
    await org.db.lead.create({
      data: { company: `${TAG} Old`, contactName: "X", ownerId: rep.id, status: "CONVERTED" },
    })
  ).id;
});

afterAll(() => org.remove());

describe("createTask", () => {
  it("adds a task to a deal, a lead and an account, owned by the rep, stored in UTC and audited", async () => {
    const onDeal = await createTask(rep, deal(), input());
    expect(onDeal).toMatchObject({
      title: "Call back about pricing",
      kind: "CALL",
      ownerId: rep.id,
      createdById: rep.id,
      doneAt: null,
      opportunity: { id: oppId },
      lead: null,
      account: null,
    });
    // 09:30 in Lusaka.
    expect(onDeal.dueAt.toISOString()).toBe("2030-01-10T07:30:00.000Z");
    const [audit] = await audits(onDeal.id);
    expect(audit).toMatchObject({ entity: "Task", action: "CREATE", actorId: rep.id });

    const onLead = await createTask(rep, { type: "lead", id: leadId }, input({ kind: "" }));
    expect(onLead).toMatchObject({ kind: "TODO", lead: { id: leadId }, opportunity: null });
    const onAccount = await createTask(rep, { type: "account", id: accountId }, input());
    expect(onAccount).toMatchObject({ account: { id: accountId }, lead: null });
  });

  it("refuses invalid input with a message per field and writes nothing", async () => {
    const before = await org.db.task.count();
    const err = await caught(createTask(rep, deal(), input({ title: " ", dueDate: "" })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields).toMatchObject({
      title: "Say what needs doing.",
      dueDate: "Pick a due date.",
    });
    expect(await org.db.task.count()).toBe(before);
  });

  it("keeps a rep's task their own, and lets a manager assign it to an active seller", async () => {
    const mine = await createTask(rep, deal(), input({ ownerId: mate.id }));
    expect(mine.ownerId).toBe(rep.id);
    const given = await createTask(
      manager,
      deal(),
      input({ title: "Send the quote", ownerId: mate.id }),
    );
    expect(given.ownerId).toBe(mate.id);
    expect((await listNotifications(mate)).map((n) => [n.kind, n.title, n.href])).toContainEqual([
      "TASK_ASSIGNED",
      "New task: Send the quote",
      `/pipeline?open=${oppId}`,
    ]);
    // Nobody is told about a task they gave themselves.
    expect((await listNotifications(rep)).filter((n) => n.kind === "TASK_ASSIGNED")).toEqual([]);
    const err = await caught(createTask(manager, deal(), input({ ownerId: readonly.id })));
    expect(err.fields).toEqual({ ownerId: "Pick an active user to own the task." });
  });

  it("is refused on a record the user cannot open, for a read-only role and on a converted lead", async () => {
    expect((await caught(createTask(outsider, deal(), input()))).code).toBe("NOT_FOUND");
    expect((await caught(createTask(outsider, { type: "lead", id: leadId }, input()))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(createTask(readonly, deal(), input()))).code).toBe("FORBIDDEN");
    expect(
      (await caught(createTask(rep, { type: "lead", id: convertedLeadId }, input()))).code,
    ).toBe("FORBIDDEN");
    expect((await caught(createTask(rep, { type: "deal", id: oppId }, input()))).code).toBe(
      "VALIDATION",
    );
  });

  it("lets a teammate add their own task to a deal they can see", async () => {
    const task = await createTask(mate, deal(), input({ title: "Mate follows up" }));
    expect(task.ownerId).toBe(mate.id);
  });
});

describe("changing a task", () => {
  it("edits, completes, reopens and deletes, each audited", async () => {
    const task = await createTask(rep, deal(), input({ title: "Draft" }));
    const edited = await updateTask(rep, task.id, input({ title: "Final", dueDate: "2030-02-01" }));
    expect(edited).toMatchObject({ title: "Final", ownerId: rep.id });
    expect(edited.dueAt.toISOString()).toBe("2030-02-01T07:30:00.000Z");

    const done = await completeTask(rep, task.id);
    expect(done.doneAt).toBeInstanceOf(Date);
    // Completing twice changes nothing more.
    expect((await completeTask(rep, task.id)).doneAt).toEqual(done.doneAt);
    expect((await reopenTask(rep, task.id)).doneAt).toBeNull();

    await deleteTask(rep, task.id);
    expect(await org.db.task.findUnique({ where: { id: task.id } })).toBeNull();
    expect((await audits(task.id)).map((a) => a.action).sort()).toEqual([
      "CREATE",
      "DELETE",
      "UPDATE",
      "UPDATE",
      "UPDATE",
    ]);
  });

  it("is for the owner, the creator and managers; a teammate who only sees it cannot", async () => {
    const task = await createTask(rep, deal(), input({ title: "Rep only" }));
    for (const attempt of [
      () => updateTask(mate, task.id, input()),
      () => completeTask(mate, task.id),
      () => reopenTask(mate, task.id),
      () => deleteTask(mate, task.id),
    ]) {
      expect((await caught(attempt())).code).toBe("FORBIDDEN");
    }
    // Someone outside the team cannot even tell it exists.
    expect((await caught(completeTask(outsider, task.id))).code).toBe("NOT_FOUND");
    expect((await caught(completeTask(readonly, task.id))).code).toBe("FORBIDDEN");
    expect((await org.db.task.findUniqueOrThrow({ where: { id: task.id } })).doneAt).toBeNull();

    // A manager reassigns it, and the new owner is told.
    const moved = await updateTask(
      manager,
      task.id,
      input({ title: "Rep only", ownerId: mate.id }),
    );
    expect(moved.ownerId).toBe(mate.id);
    expect((await listNotifications(mate)).map((n) => n.title)).toContain("New task: Rep only");
    // The creator can still change a task they handed over.
    const handed = await createTask(
      manager,
      deal(),
      input({ title: "From manager", ownerId: rep.id }),
    );
    expect((await completeTask(rep, handed.id)).doneAt).not.toBeNull();
  });

  it("logs a finished call on the deal's timeline when asked, and not otherwise", async () => {
    const events = () => org.db.engagementEvent.findMany({ where: { opportunityId: oppId } });
    const quiet = await createTask(rep, deal(), input({ title: "Quiet call" }));
    await completeTask(rep, quiet.id);
    expect(await events()).toEqual([]);

    const logged = await createTask(rep, deal(), input({ title: "Pricing call" }));
    await completeTask(rep, logged.id, { logActivity: true, outcome: "Agreed 10% off" });
    expect(await events()).toMatchObject([
      { type: "CALL", title: "Pricing call", body: "Agreed 10% off", createdById: rep.id },
    ]);
    const opp = await org.db.opportunity.findUniqueOrThrow({ where: { id: oppId } });
    expect(opp.lastActivityAt.getTime()).toBeGreaterThan(new Date("2026-01-01").getTime());
  });
});

describe("reading tasks", () => {
  it("shows a record's panel to whoever can open the record, with what they may do", async () => {
    const forRep = await getTaskPanel(rep, deal());
    expect(forRep).toMatchObject({ canAdd: true, canLogActivity: true, owners: [] });
    expect(forRep!.tasks.length).toBeGreaterThan(0);
    // Open tasks first, earliest due first.
    const open = forRep!.tasks.filter((t) => !t.doneAt).map((t) => t.dueAt);
    expect(open).toEqual([...open].sort());
    expect(forRep!.tasks.findIndex((t) => t.doneAt)).toBeGreaterThanOrEqual(open.length);

    const forMate = await getTaskPanel(mate, deal());
    expect(forMate).toMatchObject({ canAdd: true, canLogActivity: false });
    expect(forMate!.tasks.find((t) => t.title === "Quiet call")?.canChange).toBe(false);

    const forManager = await getTaskPanel(manager, deal());
    expect(forManager!.owners.map((o) => o.id)).toEqual(
      expect.arrayContaining([rep.id, mate.id, manager.id]),
    );
    expect(forManager!.owners.map((o) => o.id)).not.toContain(readonly.id);

    expect(await getTaskPanel(readonly, deal())).toMatchObject({ canAdd: false });
    expect(await getTaskPanel(outsider, deal())).toBeNull();
    expect(await getTaskPanel(rep, { type: "lead", id: convertedLeadId })).toMatchObject({
      canAdd: false,
    });
  });

  it("groups my tasks, counts the overdue ones and lets a manager see the team's", async () => {
    const past = await org.db.task.create({
      data: {
        title: `${TAG} overdue`,
        dueAt: new Date("2026-01-05T08:00:00Z"),
        ownerId: mate.id,
        leadId,
      },
    });
    const now = new Date("2026-12-03T10:00:00Z");
    expect(await countOverdueTasks(mate, now)).toBe(1);
    expect(await countOverdueTasks(rep, now)).toBe(0);

    const mine = await listMyTasks(mate, "team", now);
    // A rep asking for the team view gets their own.
    expect(mine).toMatchObject({ scope: "mine", canSeeTeam: false });
    expect(mine.buckets.overdue.map((t) => t.id)).toEqual([past.id]);
    expect(
      Object.values(mine.buckets)
        .flat()
        .every((t) => t.owner.id === mate.id),
    ).toBe(true);

    const team = await listMyTasks(manager, "team", now);
    expect(team).toMatchObject({ scope: "team", canSeeTeam: true });
    const owners = new Set(
      Object.values(team.buckets)
        .flat()
        .map((t) => t.owner.id),
    );
    expect(owners.has(rep.id) && owners.has(mate.id)).toBe(true);
    expect((await listMyTasks(manager, "mine", now)).buckets.overdue).toEqual([]);

    // A task on a record the user can no longer open is not counted or listed.
    await org.db.lead.update({ where: { id: leadId }, data: { ownerId: outsider.id } });
    expect(await countOverdueTasks(mate, now)).toBe(0);
    expect((await listMyTasks(mate, "mine", now)).buckets.overdue).toEqual([]);
    await org.db.lead.update({ where: { id: leadId }, data: { ownerId: rep.id } });
  });

  it("puts the next step on the board card and the lead row, and none when nothing is open", async () => {
    const board = await listBoard(rep, parseBoardParams({ q: TAG }));
    const card = board.cards.find((c) => c.id === oppId)!;
    expect(card.nextStep).toMatchObject({ overdue: false });
    expect(typeof card.nextStep!.title).toBe("string");

    const bare = await org.db.opportunity.create({
      data: {
        name: `${TAG} Bare`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        closeDate: new Date("2030-06-30"),
      },
    });
    const again = await listBoard(rep, parseBoardParams({ q: TAG }));
    expect(again.cards.find((c) => c.id === bare.id)!.nextStep).toBeNull();

    const leads = await listLeads(rep, parseLeadListParams({ q: TAG }));
    const row = leads.rows.find((l) => l.id === leadId)!;
    expect(row.nextStep).toMatchObject({ title: `${TAG} overdue`, overdue: true });
    const fresh = await org.db.lead.create({
      data: { company: `${TAG} Fresh`, contactName: "Y", ownerId: rep.id },
    });
    const leadsAgain = await listLeads(rep, parseLeadListParams({ q: TAG }));
    expect(leadsAgain.rows.find((l) => l.id === fresh.id)!.nextStep).toBeNull();
  });
});

describe("sweepDueTasks", () => {
  it("tells the owner once when a task's time has come, and never for a finished one", async () => {
    const now = new Date("2031-01-01T00:00:00Z");
    const due = await createTask(
      manager,
      deal(),
      input({ title: "Due soon", ownerId: outsider.id }),
    );
    const finished = await createTask(
      manager,
      deal(),
      input({ title: "Finished", ownerId: outsider.id }),
    );
    await completeTask(manager, finished.id);
    const dueNotices = async () =>
      (await listNotifications(outsider, 50))
        .filter((n) => n.kind === "TASK_DUE")
        .map((n) => n.title);

    expect(await sweepDueTasks(org.id, outsider.id, new Date("2029-01-01T00:00:00Z"))).toBe(0);
    expect(await sweepDueTasks(org.id, outsider.id, now)).toBe(1);
    expect(await dueNotices()).toEqual(["Due now: Due soon"]);
    expect(await sweepDueTasks(org.id, outsider.id, now)).toBe(0);
    expect(await dueNotices()).toEqual(["Due now: Due soon"]);

    // Moving the due time arms the reminder again.
    await updateTask(
      manager,
      due.id,
      input({ title: "Due soon", dueDate: "2030-03-01", ownerId: outsider.id }),
    );
    expect(await sweepDueTasks(org.id, outsider.id, now)).toBe(1);
  });
});
