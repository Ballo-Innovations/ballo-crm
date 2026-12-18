import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { HandoverSteps } from "@/components/handover/handover-steps";
import { RULE_MANAGERS } from "@/modules/automation/queries";
import { myHandoverSteps } from "@/modules/handover/queries";
import { listMyTasks } from "@/modules/tasks/queries";
import { canAssignTasks } from "@/modules/tasks/service";
import {
  TASK_LAYOUTS,
  TASK_SCOPE_TITLE,
  TASK_SCOPES,
  type TaskLayout,
  type TaskScope,
} from "@/modules/tasks/types";

import { TasksView } from "./tasks-view";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `?scope=team`, `?layout=week` and `?week=2026-12-21` (any day of that week). */
async function readView(searchParams: SearchParams) {
  const sp = await searchParams;
  const scope: TaskScope = TASK_SCOPES.find((s) => s === first(sp.scope)) ?? "mine";
  const layout: TaskLayout = TASK_LAYOUTS.find((l) => l === first(sp.layout)) ?? "list";
  return { scope, layout, week: first(sp.week) ?? "" };
}

/** The tab says whose tasks these are, as the heading does. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  const [user, { scope }] = await Promise.all([getSessionUser(), readView(searchParams)]);
  const team = scope === "team" && !!user && canAssignTasks(user);
  return { title: TASK_SCOPE_TITLE[team ? "team" : "mine"] };
}

/**
 * /tasks (E14-02): the signed-in user's tasks across leads, deals and accounts, as an agenda
 * or a week planner (`?layout=week`). Managers and admins can switch to everyone's with
 * `?scope=team`. Below them, the won-deal handover steps I own (E19-04), overdue first.
 */
export default async function TasksPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Ftasks");
  if (!can(user, "records.view")) forbidden();

  const { scope, layout, week } = await readView(searchParams);
  const [tasks, steps] = await Promise.all([
    listMyTasks(user, scope, new Date(), { week: layout === "week" ? week : null }),
    myHandoverSteps(user).catch(() => "error" as const),
  ]);

  return (
    <>
      <TasksView
        data={tasks}
        layout={layout}
        me={{ id: user.id, name: user.name }}
        canAddRules={RULE_MANAGERS.includes(user.role)}
      />
      <HandoverSteps steps={steps} />
    </>
  );
}
