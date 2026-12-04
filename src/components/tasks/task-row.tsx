"use client";

import Link from "next/link";
import { Check, Pencil, RotateCcw, Trash2 } from "lucide-react";

import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { SUBJECT_LABEL, TASK_KIND_LABEL, type TaskView } from "@/modules/tasks/types";

/**
 * One task: a round tick to finish it, what and when, who, and (where the caller passes them)
 * edit and delete. Overdue is said in words, never by colour alone.
 */
export function TaskRow({
  task,
  busy,
  showSubject,
  showOwner = true,
  onToggle,
  onEdit,
  onDelete,
}: {
  task: TaskView;
  busy?: boolean;
  /** On the Tasks page: name the record and link to it. */
  showSubject?: boolean;
  showOwner?: boolean;
  onToggle: (task: TaskView) => void;
  onEdit?: (task: TaskView) => void;
  onDelete?: (task: TaskView) => void;
}) {
  const fmt = useFormat();
  const done = !!task.doneAt;
  const when = done ? `Done ${fmt.relative(task.doneAt!)}` : `Due ${fmt.dateTime(task.dueAt)}`;
  return (
    <li data-task-id={task.id} className="bg-soft flex items-start gap-3 rounded-2xl px-3 py-2.5">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
        disabled={!task.canChange || busy}
        onClick={() => onToggle(task)}
        className={cn(
          "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border-[1.5px] transition-colors",
          done ? "bg-ink border-ink text-shell" : "border-ink bg-card hover:bg-line",
          "disabled:cursor-not-allowed disabled:opacity-40",
        )}
      >
        {done ? <Check className="size-3.5" strokeWidth={3} /> : null}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm font-medium break-words", done && "text-mute line-through")}>
          {task.title}
        </p>
        <p
          className="text-mute mt-0.5 text-xs"
          title={fmt.dateTime(done ? task.doneAt! : task.dueAt)}
        >
          {[TASK_KIND_LABEL[task.kind], when, showOwner ? task.owner.name : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {showSubject && (
          <p className="mt-0.5 text-xs">
            <span className="text-mute">{SUBJECT_LABEL[task.subject.type]}: </span>
            <Link href={task.subject.href} className="font-medium underline underline-offset-2">
              {task.subject.label}
            </Link>
          </p>
        )}
        {task.note && !done && (
          <p className="text-mute mt-1 text-xs break-words whitespace-pre-line">{task.note}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {task.overdue && <Pill strong>Overdue</Pill>}
        {task.canChange && !done && onEdit && (
          <IconButton label={`Edit ${task.title}`} onClick={() => onEdit(task)} disabled={busy}>
            <Pencil className="size-3.5" />
          </IconButton>
        )}
        {task.canChange && onDelete && (
          <IconButton label={`Delete ${task.title}`} onClick={() => onDelete(task)} disabled={busy}>
            <Trash2 className="size-3.5" />
          </IconButton>
        )}
        {task.canChange && done && !onDelete && (
          <IconButton label={`Reopen ${task.title}`} onClick={() => onToggle(task)} disabled={busy}>
            <RotateCcw className="size-3.5" />
          </IconButton>
        )}
      </div>
    </li>
  );
}

function IconButton({
  label,
  children,
  ...props
}: React.ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="hover:bg-line grid size-8 place-items-center rounded-full transition-colors disabled:opacity-40"
      {...props}
    >
      {children}
    </button>
  );
}
