import { Pill } from "@/components/shared/pills";
import { formatDateTime, formatRelative } from "@/lib/dates";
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
      title={`${step.title}, due ${formatDateTime(step.dueAt)}`}
      className={cn("block min-w-0 text-xs leading-snug", className)}
    >
      <span className="block truncate">
        <span className="text-mute">Next: </span>
        {step.title}
      </span>
      <span className={cn("block", step.overdue ? "font-semibold" : "text-mute")}>
        {step.overdue ? "Was due " : "Due "}
        {formatRelative(step.dueAt)}
      </span>
    </span>
  );
}
