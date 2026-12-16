"use server";

// tasks module - Tasks and next steps on leads, deals and accounts (E14-02), and the Tasks page.
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, parseInput, type ErrorBody } from "@/lib/validation";

import {
  completeTask,
  createTask,
  deleteTask,
  moveTasks,
  reopenTask,
  restoreTask,
  updateTask,
} from "./mutations";
import { getTaskDetail, getTaskPanel, searchTaskSubjects, toTaskView } from "./queries";
import {
  taskSubjectSchema,
  type TaskDetail,
  type TaskPanelData,
  type TaskSubjectOption,
  type TaskView,
} from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  changed = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (changed) {
      // Next steps show on the board and the leads list; the count sits in the top bar.
      revalidatePath("/pipeline");
      revalidatePath("/leads");
      revalidatePath("/tasks");
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** A record's tasks for its drawer panel. */
export async function getTaskPanelAction(subject: unknown): Promise<ActionResult<TaskPanelData>> {
  return run(async (user) => {
    const panel = await getTaskPanel(user, parseInput(taskSubjectSchema, subject));
    if (!panel) throw new AppError("NOT_FOUND", "That record isn't available.");
    return panel;
  }, false);
}

/** One task, with its record and history, for its detail on the Tasks page. */
export async function getTaskDetailAction(id: string): Promise<ActionResult<TaskDetail>> {
  return run(async (user) => {
    const detail = await getTaskDetail(user, id);
    if (!detail) throw new AppError("NOT_FOUND", "That task isn't available.");
    return detail;
  }, false);
}

/** The task form's record picker: leads, deals and accounts the user may add a task to. */
export async function searchTaskSubjectsAction(
  query: string,
): Promise<ActionResult<TaskSubjectOption[]>> {
  return run((user) => searchTaskSubjects(user, query), false);
}

export async function createTaskAction(
  subject: unknown,
  input: Record<string, string>,
): Promise<ActionResult<TaskView>> {
  return run(async (user) => toTaskView(await createTask(user, subject, input), user));
}

export async function updateTaskAction(
  id: string,
  input: Record<string, string>,
): Promise<ActionResult<TaskView>> {
  return run(async (user) => toTaskView(await updateTask(user, id, input), user));
}

/** New due times for one or more tasks: snooze, Reschedule all, a drag in the week, Undo. */
export async function moveTasksAction(
  moves: { id: string; dueAt: string }[],
): Promise<ActionResult<{ moved: number }>> {
  return run(async (user) => ({ moved: (await moveTasks(user, { moves })).length }));
}

export async function completeTaskAction(
  id: string,
  input: { logActivity?: boolean; outcome?: string } = {},
): Promise<ActionResult<TaskView>> {
  return run(async (user) => toTaskView(await completeTask(user, id, input), user));
}

export async function reopenTaskAction(id: string): Promise<ActionResult<TaskView>> {
  return run(async (user) => toTaskView(await reopenTask(user, id), user));
}

export async function deleteTaskAction(id: string): Promise<ActionResult<{ id: string }>> {
  return run((user) => deleteTask(user, id));
}

/** Undo of a delete. */
export async function restoreTaskAction(id: string): Promise<ActionResult<TaskView>> {
  return run(async (user) => toTaskView(await restoreTask(user, id), user));
}
