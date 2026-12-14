"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { CallListButton } from "@/components/calls/call-dialog";
import { notify } from "@/components/feedback/notify";
import { EmptyState } from "@/components/shared/page-states";
import { TaskRow } from "@/components/tasks/task-row";
import { cn } from "@/lib/utils";
import { completeTaskAction, reopenTaskAction } from "@/modules/tasks/actions";
import type { MyTasks } from "@/modules/tasks/queries";
import {
  TASK_BUCKET_LABEL,
  TASK_BUCKETS,
  type TaskScope,
  type TaskView,
} from "@/modules/tasks/types";

const SCOPE_LABEL: Record<TaskScope, string> = { mine: "Mine", team: "Everyone's" };

/**
 * The Tasks page body: overdue, today, upcoming and recently done. Tick a task to finish it;
 * its record's name opens the record, where tasks are added and edited.
 */
export function TasksBoard({ tasks }: { tasks: MyTasks }) {
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const open =
    tasks.buckets.overdue.length + tasks.buckets.today.length + tasks.buckets.upcoming.length;
  const total = open + tasks.buckets.done.length;

  function toggle(task: TaskView) {
    startBusy(async () => {
      const res = task.doneAt
        ? await reopenTaskAction(task.id)
        : await completeTaskAction(task.id, {});
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(task.doneAt ? "Task reopened" : "Task done");
      window.dispatchEvent(new Event("ballo:tasks-changed"));
      router.refresh();
    });
  }

  return (
    <section className="bg-card rounded-card flex min-w-0 flex-col gap-5 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute text-sm" aria-live="polite">
          {open === 0
            ? "Nothing open."
            : `${open} open${tasks.buckets.overdue.length ? `, ${tasks.buckets.overdue.length} overdue` : ""}.`}
        </p>
        <CallListButton source="tasks" label="Call through my call tasks" />
        {tasks.canSeeTeam && (
          <div
            role="tablist"
            aria-label="Whose tasks"
            className="bg-soft flex gap-1 rounded-full p-1"
          >
            {(["mine", "team"] as const).map((s) => (
              <Link
                key={s}
                role="tab"
                aria-selected={tasks.scope === s}
                href={s === "mine" ? "/tasks" : "/tasks?scope=team"}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
                  tasks.scope === s ? "bg-ink text-shell" : "hover:bg-line",
                )}
              >
                {SCOPE_LABEL[s]}
              </Link>
            ))}
          </div>
        )}
      </div>

      {total === 0 ? (
        <EmptyState
          title={tasks.scope === "team" ? "No tasks yet" : "You have no tasks"}
          text="Add a task from a lead, a deal or an account, so every record has a next step."
          actions={
            <>
              <Link
                href="/leads"
                className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold hover:opacity-90"
              >
                Open leads
              </Link>
              <Link
                href="/pipeline"
                className="border-ink hover:bg-soft inline-flex h-11 items-center rounded-full border-[1.5px] px-5 text-sm font-semibold"
              >
                Open pipeline
              </Link>
            </>
          }
        />
      ) : (
        TASK_BUCKETS.map((bucket) => {
          const rows = tasks.buckets[bucket];
          if (!rows.length) return null;
          return (
            <section
              key={bucket}
              aria-labelledby={`bucket-${bucket}`}
              className="flex flex-col gap-2"
            >
              <h2 id={`bucket-${bucket}`} className="text-[15px] font-semibold">
                {TASK_BUCKET_LABEL[bucket]}{" "}
                <span className="text-mute font-normal tabular-nums">{rows.length}</span>
              </h2>
              <ul className="flex flex-col gap-1">
                {rows.map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    busy={busy}
                    showSubject
                    showOwner={tasks.scope === "team"}
                    onToggle={toggle}
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}
    </section>
  );
}
