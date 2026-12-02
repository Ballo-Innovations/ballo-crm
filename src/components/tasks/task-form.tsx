"use client";

import { useState, useTransition } from "react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { createTaskAction, updateTaskAction } from "@/modules/tasks/actions";
import { dueFields } from "@/modules/tasks/service";
import {
  DEFAULT_DUE_TIME,
  TASK_KIND_LABEL,
  TASK_KINDS,
  type TaskSubject,
  type TaskView,
} from "@/modules/tasks/types";

const FORM_TOAST = "task-form";

/** Tomorrow's date in Lusaka: the usual "follow up tomorrow". */
function tomorrow(): string {
  return dueFields(new Date(Date.now() + 24 * 60 * 60 * 1000)).dueDate;
}

/**
 * Add or edit a task. Date and time are Lusaka time (the server stores UTC). The owner field
 * shows only to people who may assign (managers and admins).
 */
export function TaskForm({
  subject,
  task,
  owners,
  suggestedTitle,
  onSaved,
  onCancel,
}: {
  subject: TaskSubject;
  /** The task being edited; none for a new one. */
  task?: TaskView;
  owners: { id: string; name: string }[];
  suggestedTitle?: string;
  onSaved: (task: TaskView) => void;
  onCancel: () => void;
}) {
  const initial = task ? dueFields(task.dueAt) : { dueDate: tomorrow(), dueTime: DEFAULT_DUE_TIME };
  const [kind, setKind] = useState(task?.kind ?? "TODO");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const name = task ? "Edit task" : "Add task";

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      kind,
      title: String(fd.get("title") ?? ""),
      dueDate: String(fd.get("dueDate") ?? ""),
      dueTime: String(fd.get("dueTime") ?? ""),
      note: String(fd.get("note") ?? ""),
      ownerId: String(fd.get("ownerId") ?? ""),
    };
    startSaving(async () => {
      const res = task
        ? await updateTaskAction(task.id, input)
        : await createTaskAction(subject, input);
      if (res.ok) {
        notify.dismiss(FORM_TOAST);
        notify.success(task ? "Task saved" : "Task added");
        onSaved(res.data);
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) notify.error("Fix the highlighted fields", { id: FORM_TOAST });
      else notify.error(res.error.message);
    });
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={name}
      className="bg-soft flex flex-col gap-1 rounded-[22px] p-3"
    >
      <div role="radiogroup" aria-label="Kind of task" className="flex flex-wrap gap-1.5">
        {TASK_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[13px] transition-colors",
              kind === k ? "bg-ink text-shell border-ink" : "bg-card border-line hover:border-ink",
            )}
          >
            {TASK_KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {errors.kind && <p className="text-danger text-xs">{errors.kind}</p>}
      <PillField
        name="title"
        label="What needs doing"
        defaultValue={task?.title ?? suggestedTitle ?? ""}
        maxLength={140}
        error={errors.title}
        autoFocus
      />
      <div className="grid grid-cols-2 gap-2">
        <PillField
          name="dueDate"
          type="date"
          label="Due date"
          defaultValue={initial.dueDate}
          error={errors.dueDate}
        />
        <PillField
          name="dueTime"
          type="time"
          label="Time"
          defaultValue={initial.dueTime}
          error={errors.dueTime}
        />
      </div>
      {owners.length > 0 && (
        <label className="flex flex-col gap-1.5 pt-3">
          <span className={cn("text-[13px] font-semibold", errors.ownerId && "text-danger")}>
            Who does it
          </span>
          <select
            name="ownerId"
            defaultValue={task?.owner.id ?? ""}
            className="bg-card focus:border-ink h-[46px] rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none"
          >
            {!task && <option value="">Me</option>}
            {/* Someone who no longer sells here still shows as the owner until it is changed. */}
            {task && !owners.some((o) => o.id === task.owner.id) && (
              <option value="">{task.owner.name}</option>
            )}
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          {errors.ownerId && <span className="text-danger pl-1 text-xs">{errors.ownerId}</span>}
        </label>
      )}
      <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
        <span className={cn(errors.note && "text-danger")}>Note (optional)</span>
        <textarea
          name="note"
          rows={2}
          maxLength={1000}
          defaultValue={task?.note ?? ""}
          className="bg-card border-line focus:border-ink rounded-[16px] border px-3.5 py-2.5 text-sm font-normal outline-none"
        />
        {errors.note && <span className="text-danger pl-1 text-xs font-normal">{errors.note}</span>}
      </label>
      <div className="mt-3 flex gap-2">
        <AppButton type="submit" size="sm" loading={saving}>
          {task ? "Save task" : "Add task"}
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
