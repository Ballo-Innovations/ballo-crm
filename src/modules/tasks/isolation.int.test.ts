import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  completeTask,
  createTask,
  deleteTask,
  moveTasks,
  restoreTask,
  updateTask,
} from "./mutations";
import {
  countOverdueTasks,
  getTaskDetail,
  getTaskPanel,
  listMyTasks,
  searchTaskSubjects,
} from "./queries";

// ADR-005: another organisation's admin cannot list, find, open, move, change, delete or bring
// back this one's tasks, nor pick its records in the task form.
const TAG = `tki${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const input = { title: `${TAG} Call back`, kind: "CALL", dueDate: "2031-03-03", dueTime: "09:30" };

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let leadA = "";
let taskA = "";

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  leadA = (
    await a.db.lead.create({
      data: { company: `${TAG} Mansa Solar`, contactName: "Peter Chanda", ownerId: adminA.id },
    })
  ).id;
  taskA = (
    await createTask(adminA, { type: "lead", id: leadA }, { ...input, dueDate: "2020-01-01" })
  ).id;
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("tasks between organisations", () => {
  it("lists, counts and finds nothing of the other organisation", async () => {
    const team = await listMyTasks(adminB, "team");
    expect(team.tasks.map((t) => t.id)).not.toContain(taskA);
    expect(team.counts).toEqual({ mine: 0, team: 0 });
    expect(team.owners.map((o) => o.id)).not.toContain(adminA.id);
    expect(await countOverdueTasks(adminB)).toBe(0);
    expect(await searchTaskSubjects(adminB, TAG)).toEqual([]);
    expect(await getTaskDetail(adminB, taskA)).toBeNull();
    expect(await getTaskPanel(adminB, { type: "lead", id: leadA })).toBeNull();
    // The organisation's own admin sees it.
    expect((await listMyTasks(adminA, "team")).tasks.map((t) => t.id)).toContain(taskA);
    expect((await searchTaskSubjects(adminA, TAG)).map((r) => r.id)).toEqual([leadA]);
  });

  it("cannot add to, move, change, finish or delete the other organisation's tasks", async () => {
    expect((await caught(createTask(adminB, { type: "lead", id: leadA }, input))).code).toBe(
      "NOT_FOUND",
    );
    expect(
      (await caught(moveTasks(adminB, { moves: [{ id: taskA, dueAt: "2031-05-01T07:00:00Z" }] })))
        .code,
    ).toBe("NOT_FOUND");
    expect((await caught(updateTask(adminB, taskA, input))).code).toBe("NOT_FOUND");
    expect((await caught(completeTask(adminB, taskA))).code).toBe("NOT_FOUND");
    expect((await caught(deleteTask(adminB, taskA))).code).toBe("NOT_FOUND");
    const row = await a.db.task.findUniqueOrThrow({ where: { id: taskA } });
    expect(row).toMatchObject({ doneAt: null, title: `${TAG} Call back` });
    expect(row.dueAt.toISOString()).toBe("2020-01-01T07:30:00.000Z");
  });

  it("cannot bring back a task the other organisation deleted", async () => {
    const task = await createTask(adminA, { type: "lead", id: leadA }, input);
    await deleteTask(adminA, task.id);
    expect((await caught(restoreTask(adminB, task.id))).code).toBe("NOT_FOUND");
    expect(await b.db.task.count()).toBe(0);
    expect((await restoreTask(adminA, task.id)).id).toBe(task.id);
  });
});
