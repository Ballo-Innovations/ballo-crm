"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";

import { notify } from "@/components/feedback/notify";
import {
  completeTaskAction,
  deleteTaskAction,
  moveTasksAction,
  reopenTaskAction,
  restoreTaskAction,
  updateTaskAction,
} from "@/modules/tasks/actions";
import type { ActionResult } from "@/modules/tasks/actions";
import { dueFields, whenLabel } from "@/modules/tasks/service";
import type { TaskView } from "@/modules/tasks/types";

/** A change shown at once, before the server has it. */
type Op =
  | { type: "done"; id: string; at: string }
  | { type: "reopen"; id: string }
  | { type: "move"; moves: { id: string; dueAt: string }[] }
  | { type: "remove"; id: string }
  | { type: "put"; task: TaskView };

function reduce(tasks: TaskView[], op: Op): TaskView[] {
  switch (op.type) {
    case "done":
      return tasks.map((t) => (t.id === op.id ? { ...t, doneAt: op.at, overdue: false } : t));
    case "reopen":
      return tasks.map((t) => (t.id === op.id ? { ...t, doneAt: null } : t));
    case "move": {
      const to = new Map(op.moves.map((m) => [m.id, m.dueAt]));
      return tasks.map((t) => (to.has(t.id) ? { ...t, dueAt: to.get(t.id) ?? t.dueAt } : t));
    }
    case "remove":
      return tasks.filter((t) => t.id !== op.id);
    case "put":
      return tasks.some((t) => t.id === op.task.id)
        ? tasks.map((t) => (t.id === op.task.id ? op.task : t))
        : [...tasks, op.task];
  }
}

const MOVES_PER_CALL = 200;
const FLASH_MS = 2400;

/** The task form's fields for a task as it was: what Undo of an edit sends back. */
function inputOf(task: TaskView, timeZone: string): Record<string, string> {
  return {
    kind: task.kind,
    title: task.title,
    ...dueFields(task.dueAt, timeZone),
    note: task.note ?? "",
    ownerId: task.owner.id,
  };
}

/** Big moves go in batches the server accepts. */
async function moveAll(
  moves: { id: string; dueAt: string }[],
): Promise<ActionResult<{ moved: number }>> {
  for (let i = 0; i < moves.length; i += MOVES_PER_CALL) {
    const res = await moveTasksAction(moves.slice(i, i + MOVES_PER_CALL));
    if (!res.ok) return res;
  }
  return { ok: true, data: { moved: moves.length } };
}

const firstName = (name: string) => name.split(" ")[0] ?? name;

/**
 * What the Tasks page does to tasks: tick off, reopen, move, delete, and the toast after each
 * with its Undo. Every change shows at once and the server's answer replaces it; when the
 * server says no, the list goes back as it was and the reason shows in a toast.
 */
export function useTaskActions({
  tasks: base,
  timeZone,
  me,
  now,
}: {
  tasks: TaskView[];
  timeZone: string;
  me: { id: string };
  now: Date;
}) {
  const [tasks, apply] = useOptimistic(base, reduce);
  const [, start] = useTransition();
  const [flash, setFlash] = useState<string | null>(null);
  const [justDone, setJustDone] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** A ring on the row or card that just changed, for a moment. */
  function highlight(id: string) {
    setFlash(id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }

  function send<T>(
    op: Op | null,
    work: () => Promise<ActionResult<T>>,
    after?: (data: T) => void,
    failed?: () => void,
  ) {
    start(async () => {
      if (op) apply(op);
      const res = await work().catch(() => null);
      if (!res || !res.ok) {
        notify.error(
          res && !res.ok
            ? res.error.message
            : "That didn't save. Check your connection and try again.",
        );
        failed?.();
        return;
      }
      // The count on the Tasks button in the top bar catches up without waiting for its poll.
      window.dispatchEvent(new Event("ballo:tasks-changed"));
      after?.(res.data);
    });
  }

  function undo<T>(op: Op, work: () => Promise<ActionResult<T>>, after?: () => void) {
    send(op, work, () => {
      notify.success("Change undone");
      after?.();
    });
  }

  function complete(task: TaskView) {
    setJustDone(task.id);
    send(
      { type: "done", id: task.id, at: new Date().toISOString() },
      () => completeTaskAction(task.id, {}),
      () =>
        notify.success(`Done: ${task.title}`, {
          action: {
            label: "Undo",
            onClick: () =>
              undo(
                { type: "reopen", id: task.id },
                () => reopenTaskAction(task.id),
                () => setJustDone((id) => (id === task.id ? null : id)),
              ),
          },
        }),
      () => setJustDone((id) => (id === task.id ? null : id)),
    );
  }

  function reopen(task: TaskView) {
    setJustDone((id) => (id === task.id ? null : id));
    const doneAt = task.doneAt ?? new Date().toISOString();
    send(
      { type: "reopen", id: task.id },
      () => reopenTaskAction(task.id),
      () =>
        notify.success("Task reopened", {
          action: {
            label: "Undo",
            onClick: () =>
              undo({ type: "done", id: task.id, at: doneAt }, () =>
                completeTaskAction(task.id, {}),
              ),
          },
        }),
    );
  }

  function toggle(task: TaskView) {
    if (task.doneAt) reopen(task);
    else complete(task);
  }

  /** New due times: snooze, Reschedule all, a card dropped on another day. */
  function move(list: readonly TaskView[], to: (task: TaskView) => Date) {
    const changes = list
      .filter((t) => !t.doneAt && t.canChange)
      .map((t) => ({ task: t, dueAt: to(t).toISOString() }))
      .filter((c) => c.dueAt !== c.task.dueAt);
    if (!changes.length) return;
    const moves = changes.map((c) => ({ id: c.task.id, dueAt: c.dueAt }));
    const back = changes.map((c) => ({ id: c.task.id, dueAt: c.task.dueAt }));
    const when = whenLabel(moves[0].dueAt, now, timeZone);
    const message =
      moves.length === 1 ? `Moved to ${when}` : `Moved ${moves.length} tasks to ${when}`;
    if (moves.length === 1) highlight(moves[0].id);
    send(
      { type: "move", moves },
      () => moveAll(moves),
      () =>
        notify.success(message, {
          action: {
            label: "Undo",
            onClick: () => undo({ type: "move", moves: back }, () => moveAll(back)),
          },
        }),
    );
  }

  function remove(task: TaskView) {
    setJustDone((id) => (id === task.id ? null : id));
    send(
      { type: "remove", id: task.id },
      () => deleteTaskAction(task.id),
      () =>
        notify.success(`Task deleted: ${task.title}`, {
          action: {
            label: "Undo",
            onClick: () =>
              undo(
                { type: "put", task },
                () => restoreTaskAction(task.id),
                () => highlight(task.id),
              ),
          },
        }),
    );
  }

  /** After the form saved: the toast, with an Undo that takes the change back. */
  function saved(task: TaskView, before: TaskView | null) {
    highlight(task.id);
    window.dispatchEvent(new Event("ballo:tasks-changed"));
    if (!before) {
      const when = whenLabel(task.dueAt, now, timeZone);
      notify.success(
        task.owner.id === me.id
          ? `Task added for ${when}`
          : `Task added for ${firstName(task.owner.name)}, ${when}`,
        {
          action: {
            label: "Undo",
            onClick: () => undo({ type: "remove", id: task.id }, () => deleteTaskAction(task.id)),
          },
        },
      );
      return;
    }
    notify.success(
      task.owner.id !== before.owner.id
        ? `Task saved and given to ${task.owner.name}`
        : "Task saved",
      {
        action: {
          label: "Undo",
          onClick: () =>
            undo({ type: "put", task: before }, () =>
              updateTaskAction(before.id, inputOf(before, timeZone)),
            ),
        },
      },
    );
  }

  return {
    tasks,
    flash,
    justDone,
    dismissJustDone: () => setJustDone(null),
    toggle,
    complete,
    reopen,
    move,
    remove,
    saved,
  };
}

export type TaskActions = ReturnType<typeof useTaskActions>;
