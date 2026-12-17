"use client";

import { CircleCheck, Plus } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import type { NextStep } from "@/modules/tasks/types";

/**
 * A record's next step in one line, for the board card and the leads list (E14-02): what and
 * when, "was due" once it is late, or a "No next step" chip when nothing is planned.
 */
export function NextStepLine({
  step,
  className,
}: {
  step: NextStep | null | undefined;
  className?: string;
}) {
  const fmt = useFormat();
  if (!step) {
    return (
      <span data-next-step="none" className={className}>
        <Pill>No next step</Pill>
      </span>
    );
  }
  return (
    <span
      data-next-step={step.overdue ? "overdue" : "planned"}
      title={`${step.title}, due ${fmt.dateTime(step.dueAt)}`}
      className={cn("block min-w-0 text-xs leading-snug", className)}
    >
      <span className="block truncate">
        <span className="text-mute">Next: </span>
        {step.title}
      </span>
      <span className={cn("block", step.overdue ? "font-semibold" : "text-mute")}>
        {step.overdue ? "Was due " : "Due "}
        {fmt.relative(step.dueAt)}
      </span>
    </span>
  );
}

/**
 * After a task is ticked off on the Tasks page, the record's next step (E14-02): "What happens
 * next for Kafue Foods?" with Add the next step, or, when the record already has one, what it
 * is and when.
 */
export function NextStepPrompt({
  record,
  next,
  canAdd,
  onAdd,
  onDismiss,
  className,
}: {
  /** The record's name. */
  record: string;
  /** The record's next open task, if it has one: its title and "tomorrow, 09:00". */
  next: { title: string; when: string } | null;
  canAdd: boolean;
  onAdd: () => void;
  onDismiss: () => void;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "border-bar2 text-mute flex flex-wrap items-center gap-2.5 rounded-2xl border-[1.5px] border-dashed py-2 pr-2.5 pl-3.5 text-[13.5px]",
        className,
      )}
    >
      <CircleCheck aria-hidden className="text-ink size-4 shrink-0" />
      <span className="min-w-0 flex-[1_1_260px]">
        {next ? (
          <>
            Done. <b className="text-ink font-semibold">{record}</b> still has a next step:{" "}
            {next.title}, {next.when}.
          </>
        ) : (
          <>
            Done. What happens next for <b className="text-ink font-semibold">{record}</b>?
          </>
        )}
      </span>
      {!next && canAdd && (
        <AppButton size="sm" icon={Plus} onClick={onAdd} className="max-[720px]:flex-auto">
          Add the next step
        </AppButton>
      )}
      <AppButton size="sm" variant="ghost" onClick={onDismiss} className="max-[720px]:flex-auto">
        {next || !canAdd ? "OK" : "Not now"}
      </AppButton>
    </div>
  );
}
