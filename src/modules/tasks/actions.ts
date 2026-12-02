"use server";

// tasks module - Tasks and next steps on leads, deals and accounts (E14-02).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, parseInput, type ErrorBody } from "@/lib/validation";

import { completeTask, createTask, deleteTask, reopenTask, updateTask } from "./mutations";
import { getTaskPanel, toTaskView } from "./queries";
import { taskSubjectSchema, type TaskPanelData, type TaskView } from "./types";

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
