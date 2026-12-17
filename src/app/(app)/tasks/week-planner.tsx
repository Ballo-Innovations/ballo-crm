"use client";

import { useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
  MoreHorizontal,
  Plus,
} from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { LoadingVeil } from "@/components/shared/page-states";
import { NextStepPrompt } from "@/components/tasks/next-step";
import { KindIcon, SourceChip, SUBJECT_ICON, Tick, timed } from "@/components/tasks/task-bits";
import { TaskMenu, useMediaQuery, type MenuEntry } from "@/components/tasks/task-menu";
import { cn } from "@/lib/utils";
import {
  addDays,
  dayMoveOptions,
  dayOf,
  daysBetween,
  isOverdue,
  lateBy,
  longDayLabel,
  mondayOf,
  moveToDay,
  nextOpenTask,
  plannerSlot,
  shortDayLabel,
  timeOf,
  weekDays,
  weekRangeLabel,
  whenLabel,
} from "@/modules/tasks/service";
import { SUBJECT_WORD, type TaskView } from "@/modules/tasks/types";

import { NoMatch } from "./agenda";
import { KindTabs, RescheduleAll, TaskSearch, taskMenuEntries, WhoFilter } from "./task-controls";
import styles from "./tasks.module.css";
import type { TaskPageProps } from "./tasks-view";

const byDue = (a: TaskView, b: TaskView) =>
  a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id);
const byDone = (a: TaskView, b: TaskView) =>
  (a.doneAt ?? "").localeCompare(b.doneAt ?? "") || a.id.localeCompare(b.id);

type PlannerProps = TaskPageProps & {
  /** The Monday of the week shown. */
  week: string;
  /** Another week; null is this week. */
  onWeek: (monday: string | null) => void;
  navigating: boolean;
};

/**
 * Option B, the week planner: Monday to Sunday in columns with the overdue tray above. Drag a
 * card to another day (it keeps its time), or use its ⋯ menu; "+ Add" starts a task on that
 * day. On a phone one day shows at a time, picked from a strip.
 */
export function WeekPlanner(props: PlannerProps) {
  const { all, list, counts, now, timeZone, team, filters, actions, on, week } = props;
  const today = dayOf(now, timeZone);
  const thisMonday = mondayOf(today);
  const days = weekDays(week);
  const fine = useMediaQuery("(pointer: fine)");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [dragging, setDragging] = useState<TaskView | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const selected =
    picked && days.includes(picked) ? picked : days.includes(today) ? today : days[0];

  const late = list.filter((t) => !t.doneAt && isOverdue(timed(t), now)).sort(byDue);
  const byDay = new Map<string, TaskView[]>(days.map((d) => [d, []]));
  for (const t of list) {
    const slot = plannerSlot(timed(t), now, timeZone);
    if (slot !== "overdue") byDay.get(slot)?.push(t);
  }
  const inWeek = days.some((d) => (byDay.get(d) ?? []).length > 0);
  const filtered = filters.kind !== "ALL" || !!filters.q.trim() || !!filters.who;
  const titleOf = (id: string | number) => all.find((t) => t.id === id)?.title ?? "The task";
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} is over ${longDayLabel(String(over.id))}.`
        : `${titleOf(active.id)} is not over a day.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} moved to ${longDayLabel(String(over.id))}.`
        : `${titleOf(active.id)} was put back.`,
    onDragCancel: ({ active }) => `${titleOf(active.id)} was put back.`,
  };

  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const day = e.over ? String(e.over.id) : null;
    const task = all.find((t) => t.id === e.active.id);
    if (!day || !task) return;
    actions.move([task], (t) => moveToDay(new Date(t.dueAt), day, now, timeZone));
  }

  const justDone = actions.justDone ? all.find((t) => t.id === actions.justDone) : undefined;
  const next = justDone
    ? nextOpenTask(
        all.map((t) => ({ ...timed(t), id: t.id, subject: t.subject, title: t.title })),
        justDone,
      )
    : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Previous week"
            title="Previous week"
            onClick={() => {
              const prev = addDays(week, -7);
              props.onWeek(prev === thisMonday ? null : prev);
            }}
            className="bg-card hover:bg-line grid size-11 place-items-center rounded-full transition-colors"
          >
            <ChevronLeft aria-hidden className="size-5" />
          </button>
          <AppButton
            size="sm"
            variant="tertiary"
            aria-current={week === thisMonday ? "date" : undefined}
            onClick={() => props.onWeek(null)}
            className="bg-card hover:bg-line"
          >
            This week
          </AppButton>
          <button
            type="button"
            aria-label="Next week"
            title="Next week"
            onClick={() => {
              const nextWeek = addDays(week, 7);
              props.onWeek(nextWeek === thisMonday ? null : nextWeek);
            }}
            className="bg-card hover:bg-line grid size-11 place-items-center rounded-full transition-colors"
          >
            <ChevronRight aria-hidden className="size-5" />
          </button>
        </div>
        <b
          aria-live="polite"
          className="mx-1.5 text-[16px] font-semibold whitespace-nowrap max-[720px]:mx-0.5 max-[720px]:text-[15px]"
        >
          {weekRangeLabel(week)}
        </b>
        <span className="flex-1" />
        <TaskSearch
          surface="card"
          value={filters.q}
          onChange={filters.setQ}
          className="flex-[0_1_300px] max-[720px]:flex-[1_1_100%]"
        />
        {team && (
          <WhoFilter
            surface="card"
            people={props.people}
            value={filters.who}
            meId={props.meId}
            onChange={filters.setWho}
          />
        )}
      </div>
      <KindTabs
        surface="card"
        counts={counts}
        value={filters.kind}
        onChange={filters.setKind}
        controls="task-week"
      />

      {justDone?.doneAt && (
        <NextStepPrompt
          className="bg-card"
          record={justDone.subject.label}
          next={next ? { title: next.title, when: whenLabel(next.dueAt, now, timeZone) } : null}
          canAdd={props.canAdd}
          onAdd={() => {
            actions.dismissJustDone();
            on.addNext(justDone);
          }}
          onDismiss={actions.dismissJustDone}
        />
      )}

      <LoadingVeil loading={props.navigating} label="Loading the week">
        <div id="task-week">
          {filtered && !late.length && !inWeek ? (
            <section className="bg-card rounded-card">
              <NoMatch
                q={filters.q}
                kind={filters.kind}
                whoName={props.people.find((p) => p.id === filters.who)?.name ?? null}
                onClearSearch={() => filters.setQ("")}
                onReset={() => {
                  filters.setKind("ALL");
                  filters.setWho("");
                }}
              />
            </section>
          ) : (
            <DndContext
              sensors={sensors}
              accessibility={{ announcements }}
              onDragStart={(e) => setDragging(all.find((t) => t.id === e.active.id) ?? null)}
              onDragCancel={() => setDragging(null)}
              onDragEnd={onDragEnd}
            >
              {late.length > 0 && (
                <section aria-labelledby="lane-heading" className="bg-card mb-3 rounded-3xl p-3.5">
                  <div className="flex flex-wrap items-center gap-2 px-1 pb-2.5">
                    <h2
                      id="lane-heading"
                      className="inline-flex items-center gap-1.5 text-[15px] font-semibold"
                    >
                      <CircleAlert aria-hidden className="text-danger size-[15px]" />
                      Overdue
                    </h2>
                    <span className="bg-soft text-mute rounded-full px-2 py-px text-[12px] font-semibold tabular-nums">
                      {late.length}
                      <span className="sr-only"> {late.length === 1 ? "task" : "tasks"}</span>
                    </span>
                    <span className="text-mute text-[13px]">
                      <span className={styles.fineOnly}>
                        Drag a card onto a day to give it a new date, or tick it off.
                      </span>
                      <span className={styles.coarseOnly}>
                        Use ⋯ on a card to move it to a day.
                      </span>
                    </span>
                    <span className="flex-1" />
                    {late.length > 1 && (
                      <RescheduleAll
                        tasks={late}
                        now={now}
                        timeZone={timeZone}
                        onMove={(at) => actions.move(late, () => at)}
                      />
                    )}
                  </div>
                  <div className={styles.laneCards}>
                    {late.map((t) => (
                      <WeekCard key={t.id} {...props} task={t} inLane draggable={fine} />
                    ))}
                  </div>
                </section>
              )}

              <div
                role="tablist"
                aria-label="Day"
                className={cn(
                  styles.strip,
                  "mb-3 [scrollbar-width:none] gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden",
                )}
              >
                {days.map((d) => {
                  const n = (byDay.get(d) ?? []).filter((t) => !t.doneAt).length;
                  const chosen = d === selected;
                  return (
                    <button
                      key={d}
                      type="button"
                      role="tab"
                      aria-selected={chosen}
                      aria-controls={`day-${d}`}
                      onClick={() => setPicked(d)}
                      className={cn(
                        "inline-flex h-9 shrink-0 items-center gap-[7px] rounded-full px-4 text-[14px] font-medium whitespace-nowrap",
                        chosen ? "bg-ink text-shell" : "bg-card hover:bg-line",
                      )}
                    >
                      {d === today ? "Today" : shortDayLabel(d)}
                      {n > 0 && (
                        <span
                          className={cn(
                            "rounded-full px-[7px] py-px text-[12px] font-semibold tabular-nums",
                            chosen
                              ? "bg-[color-mix(in_srgb,var(--shell)_18%,transparent)]"
                              : "bg-soft text-mute",
                          )}
                        >
                          {n}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className={styles.week}>
                {days.map((d) => (
                  <DayColumn
                    key={d}
                    {...props}
                    day={d}
                    today={today}
                    selected={d === selected}
                    items={byDay.get(d) ?? []}
                    draggable={fine}
                  />
                ))}
              </div>

              <DragOverlay dropAnimation={null}>
                {dragging ? <CardBody {...props} task={dragging} overlay /> : null}
              </DragOverlay>
            </DndContext>
          )}
        </div>
      </LoadingVeil>
    </div>
  );
}

function DayColumn(
  props: PlannerProps & {
    day: string;
    today: string;
    selected: boolean;
    items: TaskView[];
    draggable: boolean;
  },
) {
  const { day, today, selected, items, canAdd, on } = props;
  const past = daysBetween(today, day) < 0;
  const isToday = day === today;
  const { setNodeRef, isOver } = useDroppable({ id: day, disabled: past });
  const open = items.filter((t) => !t.doneAt).sort(byDue);
  const done = items.filter((t) => t.doneAt).sort(byDone);
  return (
    <section
      ref={setNodeRef}
      id={`day-${day}`}
      aria-label={`${longDayLabel(day)}: ${open.length} open ${open.length === 1 ? "task" : "tasks"}`}
      className={cn(
        styles.day,
        isToday && styles.today,
        isOver && styles.drop,
        selected && styles.selected,
        "bg-card rounded-[20px] px-[7px] pt-2.5 pb-2",
      )}
    >
      <header className="flex min-h-[30px] items-center gap-1.5 px-[5px] pt-0.5 pb-1.5">
        <b className={cn("text-[15px] font-semibold whitespace-nowrap", past && "text-mute")}>
          {shortDayLabel(day)}
        </b>
        {isToday ? (
          <span className="bg-ink text-shell rounded-full px-[7px] py-px text-[11px] font-bold">
            Today
          </span>
        ) : past ? (
          <small className="text-mute text-[12px] whitespace-nowrap">
            {done.length ? `${done.length} done` : "Past"}
          </small>
        ) : null}
        {!past && (
          <span className="bg-soft text-mute ml-auto rounded-full px-2 py-px text-[12px] font-semibold tabular-nums">
            {open.length}
            <span className="sr-only"> open</span>
          </span>
        )}
      </header>
      {open.map((t) => (
        <WeekCard key={t.id} {...props} task={t} />
      ))}
      {done.map((t) => (
        <WeekCard key={t.id} {...props} task={t} />
      ))}
      {!open.length && !done.length && (
        <div className="border-bar2 text-mute rounded-[14px] border-[1.5px] border-dashed px-2 py-4 text-center text-[12.5px]">
          {past ? "Nothing done" : "Nothing planned"}
        </div>
      )}
      {!past && canAdd && (
        <button
          type="button"
          onClick={() => on.addOn(day)}
          aria-label={`Add a task on ${longDayLabel(day)}`}
          className="text-mute hover:bg-soft hover:text-ink mt-auto inline-flex h-8 shrink-0 items-center justify-center gap-[5px] rounded-full text-[12.5px] font-semibold transition-colors"
        >
          <Plus aria-hidden className="size-3.5" />
          Add
        </button>
      )}
    </section>
  );
}

/** A card that can be dragged to another day (with a mouse or pen), unless it is done. */
function WeekCard(props: PlannerProps & { task: TaskView; inLane?: boolean; draggable: boolean }) {
  const { task, draggable } = props;
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: task.id,
    disabled: !draggable || !!task.doneAt || !task.canChange,
  });
  return (
    <CardBody
      {...props}
      nodeRef={setNodeRef}
      listeners={draggable ? listeners : undefined}
      dragging={isDragging}
    />
  );
}

function CardBody({
  task,
  inLane,
  overlay,
  nodeRef,
  listeners,
  dragging,
  draggable,
  now,
  timeZone,
  team,
  canAssign,
  actions,
  on,
}: PlannerProps & {
  task: TaskView;
  inLane?: boolean;
  overlay?: boolean;
  nodeRef?: (el: HTMLElement | null) => void;
  listeners?: ReturnType<typeof useDraggable>["listeners"];
  dragging?: boolean;
  draggable?: boolean;
}) {
  const word = useWord();
  const done = !!task.doneAt;
  const late = !done && isOverdue(timed(task), now);
  const noun = word(SUBJECT_WORD[task.subject.type]);
  const SubjectIcon = SUBJECT_ICON[task.subject.type];
  const time = task.doneAt
    ? `Done ${timeOf(task.doneAt, timeZone)}`
    : late
      ? inLane
        ? `${shortDayLabel(dayOf(task.dueAt, timeZone))}, overdue ${lateBy(new Date(task.dueAt), now)}`
        : `Overdue ${lateBy(new Date(task.dueAt), now)}`
      : timeOf(task.dueAt, timeZone);
  const canDrag = !!draggable && !done && task.canChange;

  const moves: MenuEntry[] = [
    { kind: "title", label: "Move to another day, same time" },
    ...dayMoveOptions(timed(task), now, timeZone).map((o): MenuEntry => ({
      kind: "item",
      label: o.label,
      icon: CalendarDays,
      onSelect: () =>
        actions.move([task], (t) => moveToDay(new Date(t.dueAt), o.day, now, timeZone)),
    })),
    {
      kind: "item",
      label: "Pick a date and time…",
      icon: Clock,
      onSelect: () => on.edit(task, "date"),
    },
  ];
  const menu = taskMenuEntries({
    task,
    noun,
    canAssign,
    moves,
    onOpen: () => on.open(task),
    onToggle: () => actions.toggle(task),
    onEdit: () => on.edit(task),
    onGive: () => on.edit(task, "owner"),
    onDelete: () => actions.remove(task),
  });

  return (
    <article
      ref={nodeRef}
      {...listeners}
      data-task-id={task.id}
      onClick={(e) => {
        if (overlay) return;
        if ((e.target as HTMLElement).closest("button, a, [role='menu']")) return;
        on.open(task);
      }}
      className={cn(
        "bg-soft hover:bg-line flex min-w-0 flex-col gap-[5px] rounded-[14px] py-2 pr-2 pl-[9px] transition-[background-color,box-shadow] duration-150",
        canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        dragging && "opacity-35",
        overlay && "bg-line cursor-grabbing shadow-[0_18px_48px_rgb(0_0_0/0.18)]",
        actions.flash === task.id && styles.flash,
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {/* a press on the tick or the menu is never the start of a drag */}
        <span className="inline-flex" onPointerDown={(e) => e.stopPropagation()}>
          <Tick
            small
            done={done}
            title={task.title}
            disabled={!task.canChange || overlay}
            onClick={() => actions.toggle(task)}
          />
        </span>
        <span
          className={cn(
            "min-w-0 truncate text-[12.5px] font-semibold tabular-nums",
            late && "text-danger",
            done && "text-mute font-medium",
          )}
        >
          {time}
        </span>
        <span className="flex-1" />
        {!done && !overlay && (
          <span className="inline-flex" onPointerDown={(e) => e.stopPropagation()}>
            <TaskMenu
              label="Task actions"
              entries={menu}
              trigger={
                <button
                  type="button"
                  aria-label={`More for ${task.title}`}
                  title="Move or more"
                  className="bg-card hover:bg-shell grid size-[26px] shrink-0 place-items-center rounded-full"
                >
                  <MoreHorizontal aria-hidden className="size-3.5" />
                </button>
              }
            />
          </span>
        )}
      </div>
      <button
        type="button"
        tabIndex={overlay ? -1 : undefined}
        onClick={() => on.open(task)}
        className={cn(
          styles.cardTitle,
          "text-left text-[13px] leading-[1.3] font-semibold",
          done && "text-mute font-medium line-through",
        )}
      >
        {task.title}
      </button>
      <div className="text-mute flex min-w-0 items-center gap-[5px] text-[12px]">
        <SubjectIcon aria-hidden className="size-3 shrink-0" />
        <span className="truncate" title={`${noun}: ${task.subject.label}`}>
          {task.subject.label}
        </span>
      </div>
      <div className="flex min-h-6 items-center gap-[5px]">
        <KindIcon kind={task.kind} size="sm" className="bg-card" />
        <SourceChip task={task} mini />
        <span className="flex-1" />
        {team && <EntityAvatar name={task.owner.name} size={24} className="bg-card" />}
      </div>
    </article>
  );
}
