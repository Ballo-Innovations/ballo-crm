"use client";

import { useRef, type KeyboardEvent } from "react";
import {
  AlarmClock,
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  Eye,
  Pencil,
  Search,
  Trash2,
  Undo2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type { TaskKind } from "@prisma/client";

import { AppButton } from "@/components/shared/app-button";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { SUBJECT_ICON } from "@/components/tasks/task-bits";
import { TaskMenu, type MenuEntry } from "@/components/tasks/task-menu";
import { cn } from "@/lib/utils";
import { rescheduleAllOptions, snoozeOptions } from "@/modules/tasks/service";
import { TASK_KIND_PLURAL, TASK_KINDS, type TaskView } from "@/modules/tasks/types";

export type KindFilter = TaskKind | "ALL";
const KIND_KEYS: readonly KindFilter[] = ["ALL", ...TASK_KINDS];

/**
 * All | Calls | Emails | Messages | Meetings | To-dos, each with how many are open. Pills per
 * the design system's tabs: ← → move and select, Home and End jump to the ends.
 */
export function KindTabs({
  counts,
  value,
  onChange,
  controls,
  surface = "soft",
  className,
}: {
  counts: Record<KindFilter, number>;
  value: KindFilter;
  onChange: (next: KindFilter) => void;
  /** The id of the list the tabs filter. */
  controls: string;
  /** On a card the tabs are grey; on the page's background they are white. */
  surface?: "soft" | "card";
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const last = KIND_KEYS.length - 1;
    const to =
      e.key === "ArrowRight"
        ? i === last
          ? 0
          : i + 1
        : e.key === "ArrowLeft"
          ? i === 0
            ? last
            : i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : -1;
    if (to < 0) return;
    e.preventDefault();
    refs.current[to]?.focus();
    onChange(KIND_KEYS[to]);
  }

  return (
    <div
      role="tablist"
      aria-label="Kind of task"
      className={cn(
        "flex [scrollbar-width:none] gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {KIND_KEYS.map((k, i) => {
        const on = k === value;
        return (
          <button
            key={k}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={controls}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(k)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-[7px] rounded-full px-4 text-[14px] font-medium whitespace-nowrap transition-colors",
              on
                ? "bg-ink text-shell"
                : surface === "soft"
                  ? "bg-soft hover:bg-line"
                  : "bg-card hover:bg-line",
            )}
          >
            {k === "ALL" ? "All" : TASK_KIND_PLURAL[k]}
            <span
              className={cn(
                "rounded-full px-[7px] py-px text-[12px] font-semibold tabular-nums",
                on
                  ? "text-shell bg-[color-mix(in_srgb,var(--shell)_18%,transparent)]"
                  : "bg-soft text-mute",
              )}
            >
              {counts[k]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Search the tasks by title, record or person. Esc clears it. */
export function TaskSearch({
  value,
  onChange,
  surface = "soft",
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  surface?: "soft" | "card";
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <label
      className={cn(
        "text-mute flex h-10 min-w-0 items-center gap-[9px] rounded-full px-4 focus-within:shadow-[inset_0_0_0_1.5px_var(--ink)]",
        surface === "soft" ? "bg-soft" : "bg-card",
        className,
      )}
    >
      <Search aria-hidden className="size-4 shrink-0" />
      <input
        ref={input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.preventDefault();
            onChange("");
          }
        }}
        placeholder="Search tasks, records or people"
        aria-label="Search tasks"
        autoComplete="off"
        className="text-ink placeholder:text-mute min-w-0 flex-1 bg-transparent text-[14px] outline-none"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          title="Clear search"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
          className="hover:text-ink -mr-1.5 grid size-7 shrink-0 place-items-center rounded-full"
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
    </label>
  );
}

export type Person = { id: string; name: string; open: number };

/** Everyone's tasks: narrow them to one person. */
export function WhoFilter({
  people,
  value,
  meId,
  onChange,
  surface = "soft",
}: {
  people: readonly Person[];
  value: string;
  meId: string;
  onChange: (next: string) => void;
  surface?: "soft" | "card";
}) {
  const chosen = people.find((p) => p.id === value) ?? null;
  const entries: MenuEntry[] = [
    {
      kind: "item",
      label: "Everyone",
      icon: Users,
      checked: !chosen,
      onSelect: () => onChange(""),
    },
    ...people.map((p): MenuEntry => ({
      kind: "item",
      label: p.id === meId ? `${p.name} (you)` : p.name,
      lead: (
        <span aria-hidden className="contents">
          <EntityAvatar name={p.name} size={24} />
        </span>
      ),
      hint: `${p.open} open`,
      checked: chosen?.id === p.id,
      onSelect: () => onChange(p.id),
    })),
  ];
  return (
    <TaskMenu
      label="Whose tasks"
      align="start"
      entries={entries}
      trigger={
        <button
          type="button"
          className={cn(
            "inline-flex h-10 max-w-[240px] shrink-0 items-center gap-[7px] rounded-full px-3.5 text-[14px] font-semibold whitespace-nowrap transition-colors",
            surface === "soft" ? "bg-soft hover:bg-line" : "bg-card hover:bg-line",
          )}
        >
          {chosen ? (
            <span aria-hidden className="contents">
              <EntityAvatar name={chosen.name} size={24} className="bg-card" />
            </span>
          ) : (
            <Users aria-hidden className="size-4 shrink-0" />
          )}
          <span className="truncate">{chosen ? chosen.name : "All people"}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0" />
        </button>
      }
    />
  );
}

/** Move every overdue task at once: later today, tomorrow morning or next Monday. */
export function RescheduleAll({
  tasks,
  now,
  timeZone,
  onMove,
}: {
  tasks: readonly TaskView[];
  now: Date;
  timeZone: string;
  onMove: (at: Date) => void;
}) {
  const entries: MenuEntry[] = [
    { kind: "title", label: `Move all ${tasks.length} overdue to` },
    ...rescheduleAllOptions(now, timeZone).map((o): MenuEntry => ({
      kind: "item",
      label: o.label,
      icon: Clock,
      hint: o.hint,
      onSelect: () => onMove(o.at),
    })),
  ];
  return (
    <TaskMenu
      label="Move all overdue"
      entries={entries}
      trigger={
        <AppButton variant="ghost" size="sm" icon={AlarmClock}>
          Reschedule all
        </AppButton>
      }
    />
  );
}

/** "Move to": in an hour, later today, tomorrow, next week, or a date and time of your own. */
export function moveEntries(
  task: TaskView,
  now: Date,
  timeZone: string,
  onMove: (at: Date) => void,
  onPick: () => void,
): MenuEntry[] {
  return [
    { kind: "title", label: "Move to" },
    ...snoozeOptions(now, timeZone, new Date(task.dueAt)).map((o): MenuEntry => ({
      kind: "item",
      label: o.label,
      icon: Clock,
      hint: o.hint,
      onSelect: () => onMove(o.at),
    })),
    { kind: "item", label: "Pick a date and time…", icon: CalendarDays, onSelect: onPick },
  ];
}

/**
 * A task's ⋯ menu: open it, tick it off, edit it, open its record, move it (where the row has
 * no room for the snooze button), give it to someone else, delete it.
 */
export function taskMenuEntries({
  task,
  noun,
  canAssign,
  moves,
  onOpen,
  onToggle,
  onEdit,
  onGive,
  onDelete,
}: {
  task: TaskView;
  /** The record's noun in the organisation's words: "Opportunity". */
  noun: string;
  canAssign: boolean;
  /** The move part of the menu, when it belongs here. */
  moves: MenuEntry[] | null;
  onOpen: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onGive: () => void;
  onDelete: () => void;
}): MenuEntry[] {
  const done = !!task.doneAt;
  const can = task.canChange;
  const entries: MenuEntry[] = [
    { kind: "title", label: task.title },
    { kind: "item", label: "Open", icon: Eye, onSelect: onOpen },
  ];
  if (can) {
    entries.push({
      kind: "item",
      label: done ? "Reopen" : "Mark done",
      icon: done ? Undo2 : Check,
      onSelect: onToggle,
    });
  }
  if (can && !done) entries.push({ kind: "item", label: "Edit", icon: Pencil, onSelect: onEdit });
  entries.push({
    kind: "item",
    label: `Open the ${noun.toLowerCase()}`,
    icon: SUBJECT_ICON[task.subject.type],
    href: task.subject.href,
  });
  if (can && !done && moves) entries.push({ kind: "sep" }, ...moves);
  if (can && !done && canAssign) {
    entries.push(
      { kind: "sep" },
      { kind: "item", label: "Give to someone else", icon: UserRound, onSelect: onGive },
    );
  }
  if (can) {
    entries.push({ kind: "item", label: "Delete", icon: Trash2, danger: true, onSelect: onDelete });
  }
  return entries;
}
