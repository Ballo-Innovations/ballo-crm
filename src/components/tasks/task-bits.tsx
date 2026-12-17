"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Building2,
  CalendarDays,
  Check,
  CircleAlert,
  Clock,
  Kanban,
  ListChecks,
  Mail,
  MessageCircle,
  Phone,
  Send,
  Target,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { TaskKind } from "@prisma/client";

import { cn } from "@/lib/utils";
import type { DueTone, TaskReach } from "@/modules/tasks/service";
import { TASK_KIND_LABEL, type SubjectType, type TaskView } from "@/modules/tasks/types";

/** The kind of task at a glance: a phone for a call, an envelope for an email. */
export const KIND_ICON: Record<TaskKind, LucideIcon> = {
  CALL: Phone,
  EMAIL: Mail,
  MESSAGE: MessageCircle,
  MEETING: CalendarDays,
  TODO: ListChecks,
};

/** The record a task is for: a target for a lead, the board for a deal, a building for an account. */
export const SUBJECT_ICON: Record<SubjectType, LucideIcon> = {
  lead: Target,
  opportunity: Kanban,
  account: Building2,
};

export const REACH_ICON: Record<TaskReach["kind"], LucideIcon> = {
  call: Phone,
  email: Mail,
  whatsapp: MessageCircle,
  join: ArrowUpRight,
};

/** A task's due and done times as dates, for the rules in the tasks service. */
export function timed(task: { dueAt: string; doneAt: string | null }) {
  return { dueAt: new Date(task.dueAt), doneAt: task.doneAt ? new Date(task.doneAt) : null };
}

/**
 * The clock the page reads, starting from the server's so the first render matches it, then
 * moving on every half minute so "in 40m" and the groups stay true while the page is open.
 */
export function useNow(serverNow: string, everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date(serverNow));
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** The kind's icon in a round chip; the kind's name is its label. */
export function KindIcon({
  kind,
  size = "md",
  className,
}: {
  kind: TaskKind;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const Icon = KIND_ICON[kind];
  const label = TASK_KIND_LABEL[kind];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "bg-soft text-ink inline-grid shrink-0 place-items-center rounded-full",
        size === "sm" ? "size-6" : size === "lg" ? "size-12" : "size-8",
        className,
      )}
    >
      <Icon
        aria-hidden
        className={size === "sm" ? "size-3" : size === "lg" ? "size-5" : "size-[15px]"}
      />
    </span>
  );
}

/** Who added it, when it was not a person: 'Added by the rule "Quote follow-up"'. */
export function sourceTip(task: Pick<TaskView, "source" | "rule">): string | null {
  if (task.source === "AUTOMATION") {
    return task.rule ? `Added by the rule "${task.rule}"` : "Added by a rule";
  }
  if (task.source === "SEQUENCE") return "Added by a sequence step";
  return null;
}

/**
 * "Automation" or "Sequence" when a rule or a sequence step added the task; nothing for one a
 * person added. `mini` keeps only the icon, for a narrow row or a planner card.
 */
export function SourceChip({
  task,
  mini,
  className,
}: {
  task: Pick<TaskView, "source" | "rule">;
  mini?: boolean;
  className?: string;
}) {
  const tip = sourceTip(task);
  if (!tip) return null;
  const Icon = task.source === "AUTOMATION" ? Zap : Send;
  if (mini) {
    return (
      <span
        role="img"
        aria-label={tip}
        title={tip}
        className={cn("text-mute inline-flex shrink-0 items-center", className)}
      >
        <Icon aria-hidden className="size-3" />
      </span>
    );
  }
  return (
    <span
      title={tip}
      className={cn(
        "text-mute bg-card inline-flex h-6 items-center gap-[5px] rounded-full px-[9px] text-[12px] font-semibold whitespace-nowrap shadow-[inset_0_0_0_1px_var(--line)]",
        className,
      )}
    >
      <Icon aria-hidden className="size-3" />
      {task.source === "AUTOMATION" ? "Automation" : "Sequence"}
      <span className="sr-only">, {tip}</span>
    </span>
  );
}

/**
 * When it is due, read with its group: red with a ring once overdue, solid black within the
 * hour, plain otherwise, and grey once done. Overdue is said in words, never by colour alone.
 */
export function DueChip({
  text,
  tone,
  className,
}: {
  text: string;
  tone: DueTone;
  className?: string;
}) {
  const Icon =
    tone === "late"
      ? CircleAlert
      : tone === "done"
        ? Check
        : tone === "soon" || /^\d{2}:\d{2}$/.test(text)
          ? Clock
          : null;
  return (
    <span
      className={cn(
        "inline-flex h-[26px] items-center gap-[5px] rounded-full px-2.5 text-[12.5px] font-semibold whitespace-nowrap tabular-nums",
        tone === "late" && "bg-card text-danger shadow-[inset_0_0_0_1.5px_currentColor]",
        tone === "soon" && "bg-ink text-shell",
        tone === "plain" && "bg-card shadow-[inset_0_0_0_1px_var(--line)]",
        tone === "done" && "text-mute px-0 font-medium",
        className,
      )}
    >
      {Icon && <Icon aria-hidden className="size-[13px] shrink-0" />}
      {text}
    </span>
  );
}

/** The round tick that finishes a task, and reopens a finished one. */
export function Tick({
  done,
  title,
  disabled,
  small,
  onClick,
}: {
  done: boolean;
  title: string;
  disabled?: boolean;
  small?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`${done ? "Done" : "Mark done"}: ${title}`}
      title={done ? "Reopen" : "Mark done"}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group/tick relative inline-grid shrink-0 place-items-center rounded-full transition-colors",
        // a bigger target than the circle, for a thumb
        "after:absolute after:-inset-2.5 after:rounded-full after:content-['']",
        small ? "size-5" : "size-6",
        done ? "bg-ink" : "bg-card hover:bg-line shadow-[inset_0_0_0_1.5px_var(--ink)]",
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      <Check
        aria-hidden
        strokeWidth={3}
        className={cn(
          small ? "size-[11px]" : "size-[13px]",
          done ? "text-shell" : "text-ink opacity-0 group-hover/tick:opacity-40",
        )}
      />
    </button>
  );
}

/**
 * The button that reaches the person the way the task says: Call (the phone's dialer), Email
 * (the message composer), WhatsApp or Join (the video call). `labelled` shows the word too.
 */
export function ReachLink({
  reach,
  labelled,
  className,
}: {
  reach: TaskReach;
  labelled?: string;
  className?: string;
}) {
  const Icon = REACH_ICON[reach.kind];
  const body = (
    <>
      <Icon aria-hidden className={labelled ? "size-4" : "size-[15px]"} />
      {labelled}
    </>
  );
  const props = {
    "aria-label": labelled ? undefined : reach.aria,
    title: labelled ? undefined : reach.label,
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    className: cn(
      labelled
        ? "bg-card hover:bg-line inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors"
        : "bg-card hover:bg-shell grid size-[34px] shrink-0 place-items-center rounded-full transition-colors",
      className,
    ),
  };
  if (reach.href.startsWith("/")) {
    return (
      <Link href={reach.href} {...props}>
        {body}
      </Link>
    );
  }
  return (
    <a
      href={reach.href}
      {...(reach.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...props}
    >
      {body}
    </a>
  );
}
