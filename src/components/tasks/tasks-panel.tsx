"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  completeTaskAction,
  deleteTaskAction,
  getTaskPanelAction,
  reopenTaskAction,
} from "@/modules/tasks/actions";
import type { SubjectType, TaskPanelData, TaskView } from "@/modules/tasks/types";

import { TaskForm } from "./task-form";
import { TaskRow } from "./task-row";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; data: TaskPanelData };

/** What the form is doing: nothing, adding (perhaps the step after one just finished) or editing. */
type Editing = null | { mode: "add"; after?: string } | { mode: "edit"; task: TaskView };

const EMPTY: Record<SubjectType, string> = {
  lead: "No next step yet. Add one so this lead does not go cold.",
  opportunity: "No next step yet. Add one so this deal keeps moving.",
  account: "No tasks on this account yet.",
};

/**
 * A record's tasks, in its drawer (E14-02): the next step first, add, edit, finish, reopen and
 * delete. Loads by itself so a drawer only has to place it; after a change it reloads and
 * refreshes the page behind, where the next step shows on the board and the leads list.
 */
export function TasksPanel({ type, id }: { type: SubjectType; id: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [editing, setEditing] = useState<Editing>(null);
  const [finishing, setFinishing] = useState<TaskView | null>(null);
  const [deleting, setDeleting] = useState<TaskView | null>(null);
  const [justDone, setJustDone] = useState<TaskView | null>(null);
  const [busy, startBusy] = useTransition();
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getTaskPanelAction({ type, id }).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [type, id]);

  useEffect(() => {
    setState({ status: "loading" });
    setEditing(null);
    setFinishing(null);
    setJustDone(null);
    void load();
  }, [load]);

  function changed() {
    void load();
    router.refresh();
    // Lets the count on the Tasks button catch up without waiting for its next poll.
    window.dispatchEvent(new Event("ballo:tasks-changed"));
  }

  function finish(task: TaskView, logActivity: boolean, outcome = "") {
    startBusy(async () => {
      const res = await completeTaskAction(task.id, { logActivity, outcome });
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(logActivity ? "Task done and logged" : "Task done");
      setFinishing(null);
      setJustDone(res.data);
      changed();
    });
  }

  function toggle(task: TaskView) {
    if (task.doneAt) {
      startBusy(async () => {
        const res = await reopenTaskAction(task.id);
        if (!res.ok) return void notify.error(res.error.message);
        notify.success("Task reopened");
        setJustDone(null);
        changed();
      });
      return;
    }
    const canLog = state.status === "ready" && state.data.canLogActivity;
    if (canLog) setFinishing(task);
    else finish(task, false);
  }

  function remove() {
    const task = deleting;
    if (!task) return;
    startBusy(async () => {
      const res = await deleteTaskAction(task.id);
      setDeleting(null);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Task deleted");
      changed();
    });
  }

  const data = state.status === "ready" ? state.data : null;
  const open = data?.tasks.filter((t) => !t.doneAt) ?? [];
  const done = data?.tasks.filter((t) => t.doneAt) ?? [];

  return (
    <section aria-labelledby={`tasks-h-${id}`} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id={`tasks-h-${id}`} className="scroll-mt-4 text-[15px] font-semibold">
          Next steps
        </h3>
        {data?.canAdd && !editing && (
          <AppButton variant="tertiary" size="sm" onClick={() => setEditing({ mode: "add" })}>
            Add task
          </AppButton>
        )}
      </div>

      {state.status === "loading" && (
        <p role="status" className="text-mute flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading tasks…
        </p>
      )}

      {state.status === "error" && (
        <div
          role="alert"
          className="bg-soft flex items-center justify-between gap-3 rounded-2xl p-3"
        >
          <p className="text-sm">Tasks could not be loaded. Nothing was lost.</p>
          <AppButton
            size="sm"
            variant="secondary"
            onClick={() => {
              setState({ status: "loading" });
              void load();
            }}
          >
            Retry
          </AppButton>
        </div>
      )}

      {justDone && !editing && data?.canAdd && (
        <div
          role="status"
          className="border-line flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2"
        >
          <p className="text-sm">Done. What happens next?</p>
          <span className="flex gap-1.5">
            <AppButton size="sm" onClick={() => setEditing({ mode: "add", after: justDone.title })}>
              Add the next step
            </AppButton>
            <AppButton size="sm" variant="ghost" onClick={() => setJustDone(null)}>
              Not now
            </AppButton>
          </span>
        </div>
      )}

      {editing && (
        <TaskForm
          key={editing.mode === "edit" ? editing.task.id : "new"}
          subject={{ type, id }}
          task={editing.mode === "edit" ? editing.task : undefined}
          owners={data?.owners ?? []}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setJustDone(null);
            changed();
          }}
        />
      )}

      {finishing && (
        <FinishForm
          task={finishing}
          busy={busy}
          onCancel={() => setFinishing(null)}
          onFinish={(log, outcome) => finish(finishing, log, outcome)}
        />
      )}

      {data && open.length === 0 && !editing && !justDone && (
        <p className="text-mute text-sm">{EMPTY[type]}</p>
      )}

      {open.length > 0 && (
        <ul aria-label="Open tasks" className="flex flex-col gap-1">
          {open.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              busy={busy}
              onToggle={toggle}
              onEdit={(task) => setEditing({ mode: "edit", task })}
              onDelete={setDeleting}
            />
          ))}
        </ul>
      )}

      {done.length > 0 && (
        <details className="group">
          <summary className="text-mute cursor-pointer text-xs font-semibold select-none">
            Done ({done.length})
          </summary>
          <ul aria-label="Finished tasks" className="mt-1 flex flex-col gap-1">
            {done.map((t) => (
              <TaskRow key={t.id} task={t} busy={busy} onToggle={toggle} onDelete={setDeleting} />
            ))}
          </ul>
        </details>
      )}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={`Delete "${deleting?.title ?? ""}"?`}
        description="The task is removed for everyone. This cannot be undone."
        actionLabel="Delete task"
        busyLabel="Deleting…"
        destructive
        busy={busy}
        onConfirm={remove}
      />
    </section>
  );
}

/** Finishing a deal's task: say how it went and, by default, put it on the deal's timeline. */
function FinishForm({
  task,
  busy,
  onFinish,
  onCancel,
}: {
  task: TaskView;
  busy: boolean;
  onFinish: (logActivity: boolean, outcome: string) => void;
  onCancel: () => void;
}) {
  const [log, setLog] = useState(true);
  return (
    <form
      aria-label="Finish task"
      className="bg-soft flex flex-col gap-2 rounded-[22px] p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onFinish(log, String(new FormData(e.currentTarget).get("outcome") ?? ""));
      }}
    >
      <p className="text-sm font-semibold break-words">{task.title}</p>
      <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
        How did it go? (optional)
        <textarea
          name="outcome"
          rows={2}
          maxLength={1000}
          autoFocus
          className="bg-card border-line focus:border-ink rounded-[16px] border px-3.5 py-2.5 text-sm font-normal outline-none"
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={log}
          onChange={(e) => setLog(e.target.checked)}
          className="accent-ink size-4"
        />
        Also log it on the deal&apos;s timeline
      </label>
      <div className="flex gap-2">
        <AppButton type="submit" size="sm" loading={busy}>
          Mark done
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
