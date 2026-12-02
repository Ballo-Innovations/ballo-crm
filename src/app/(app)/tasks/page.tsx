import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listMyTasks } from "@/modules/tasks/queries";
import { TASK_SCOPES, type TaskScope } from "@/modules/tasks/types";

import { TasksBoard } from "./tasks-board";

export const metadata = { title: "My tasks" };

/**
 * /tasks (E14-02): the signed-in user's tasks across leads, deals and accounts, overdue first.
 * Managers and admins can switch to everyone's with `?scope=team`.
 */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Ftasks");
  if (!can(user, "records.view")) forbidden();

  const raw = (await searchParams).scope;
  const scope: TaskScope = TASK_SCOPES.includes(raw as TaskScope) ? (raw as TaskScope) : "mine";
  const tasks = await listMyTasks(user, scope);

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">My tasks</h1>
      <TasksBoard tasks={tasks} />
    </>
  );
}
