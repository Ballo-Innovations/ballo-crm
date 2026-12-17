"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlarmClock,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Inbox,
  MoreHorizontal,
  Search,
} from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { NextStepPrompt } from "@/components/tasks/next-step";
import {
  DueChip,
  KindIcon,
  ReachLink,
  SourceChip,
  SUBJECT_ICON,
  Tick,
  timed,
} from "@/components/tasks/task-bits";
import { TaskMenu, useMediaQuery } from "@/components/tasks/task-menu";
import { cn } from "@/lib/utils";
import {
  doneSince,
  dueChip,
  groupHint,
  groupOf,
  isOverdue,
  nextOpenTask,
  reachFor,
  todayProgress,
  whenLabel,
} from "@/modules/tasks/service";
import {
  SUBJECT_WORD,
  TASK_GROUP_LABEL,
  TASK_GROUPS,
  TASK_KIND_PLURAL,
  type TaskGroup,
  type TaskView,
} from "@/modules/tasks/types";

import {
  KindTabs,
  moveEntries,
  RescheduleAll,
  TaskSearch,
  taskMenuEntries,
  WhoFilter,
} from "./task-controls";
import styles from "./tasks.module.css";
import type { TaskPageProps } from "./tasks-view";

const byDue = (a: TaskView, b: TaskView) =>
  a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id);
const byDoneDesc = (a: TaskView, b: TaskView) =>
  (b.doneAt ?? "").localeCompare(a.doneAt ?? "") || a.id.localeCompare(b.id);

/** Where the ⋯ menu also moves a task: the row has no room for its snooze button. */
const MOVES_IN_MENU = "(max-width: 1180px), (hover: none)";

/**
 * Option A, the agenda: one list grouped Overdue, Today, Tomorrow, This week, Later and Done, in
 * the organisation's time zone. Each row says what, for which record and person, whether a rule
 * or a sequence added it, and when; it calls, emails, messages or joins the meeting in one tap.
 */
export function Agenda(props: TaskPageProps) {
  const { all, list, counts, now, timeZone, team, filters, actions, capped } = props;
  const word = useWord();
  const movesInMenu = useMediaQuery(MOVES_IN_MENU);
  const [showDone, setShowDone] = useState(false);
  const since = doneSince(now, timeZone);
  const recent = (t: TaskView) => !t.doneAt || new Date(t.doneAt) >= since;
  const shown = list.filter(recent);
  const progress = todayProgress(all.filter(recent).map(timed), now, timeZone);
  const openN = shown.filter((t) => !t.doneAt).length;
  const justDone = actions.justDone;
  const filtered = filters.kind !== "ALL" || !!filters.q.trim() || !!filters.who;
  const plain = filters.kind === "ALL" && !filters.q.trim();

  const groups = TASK_GROUPS.map((group) => {
    const items =
      group === "done"
        ? shown.filter((t) => t.doneAt && t.id !== justDone).sort(byDoneDesc)
        : shown
            .filter((t) =>
              // A task ticked off a moment ago stays where it was, with its next-step prompt.
              t.doneAt
                ? t.id === justDone &&
                  groupOf({ dueAt: new Date(t.dueAt), doneAt: null }, now, timeZone) === group
                : groupOf(timed(t), now, timeZone) === group,
            )
            .sort(byDue);
    return { group, items };
  }).filter((g) => g.items.length > 0);

  const dueNow = shown.some((t) => {
    if (t.doneAt) return false;
    const g = groupOf(timed(t), now, timeZone);
    return g === "overdue" || g === "today";
  });
  const nextUp = shown.filter((t) => !t.doneAt).sort(byDue)[0] ?? null;
  const nothing = !shown.length || (filtered && !openN && !shown.some((t) => t.id === justDone));

  return (
    <section aria-label="Tasks" className="bg-card rounded-card p-4 md:p-[26px]">
      <TodayLine {...progress} />
      <KindTabs
        counts={counts}
        value={filters.kind}
        onChange={filters.setKind}
        controls="task-list"
        className="mb-3.5"
      />
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <TaskSearch
          value={filters.q}
          onChange={filters.setQ}
          className="max-w-[380px] flex-[1_1_260px] max-[720px]:max-w-none max-[720px]:flex-[1_1_100%]"
        />
        {team && (
          <WhoFilter
            people={props.people}
            value={filters.who}
            meId={props.meId}
            onChange={filters.setWho}
          />
        )}
        <span className="flex-1" />
        <span
          aria-live="polite"
          className="text-mute text-[13px] whitespace-nowrap max-[720px]:hidden"
        >
          {openN} open {openN === 1 ? "task" : "tasks"}
        </span>
      </div>

      <div id="task-list" className={cn(styles.list, team && styles.team)}>
        {nothing ? (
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
        ) : (
          <>
            {plain && !dueNow && (
              <div
                role="status"
                className="bg-soft text-mute mt-4 flex items-start gap-3 rounded-2xl px-4 py-3.5 text-[14px]"
              >
                <CircleCheck aria-hidden className="text-ink mt-px size-[18px] shrink-0" />
                <span>
                  <b className="text-ink font-semibold">All clear for today.</b> Nothing is overdue
                  or due today.
                  {nextUp && ` Next: ${nextUp.title}, ${whenLabel(nextUp.dueAt, now, timeZone)}.`}
                </span>
              </div>
            )}
            {groups.map(({ group, items }) => (
              <Group
                key={group}
                group={group}
                count={items.length}
                hint={groupHint(group, now, timeZone)}
                right={
                  group === "overdue" && items.filter((t) => !t.doneAt).length > 1 ? (
                    <RescheduleAll
                      tasks={items.filter((t) => !t.doneAt)}
                      now={now}
                      timeZone={timeZone}
                      onMove={(at) =>
                        actions.move(
                          items.filter((t) => !t.doneAt),
                          () => at,
                        )
                      }
                    />
                  ) : group === "done" ? (
                    <AppButton
                      variant="ghost"
                      size="sm"
                      aria-expanded={showDone}
                      aria-controls="group-done-list"
                      onClick={() => setShowDone((v) => !v)}
                    >
                      {showDone ? "Hide" : "Show"}
                      {showDone ? (
                        <ChevronDown aria-hidden className="size-4" />
                      ) : (
                        <ChevronRight aria-hidden className="size-4" />
                      )}
                    </AppButton>
                  ) : null
                }
              >
                {(group !== "done" || showDone) && (
                  <ul id={`group-${group}-list`} className="flex flex-col gap-1.5">
                    {items.map((task) => (
                      <AgendaItem
                        key={task.id}
                        task={task}
                        movesInMenu={movesInMenu}
                        noun={word(SUBJECT_WORD[task.subject.type])}
                        {...props}
                      />
                    ))}
                  </ul>
                )}
              </Group>
            ))}
            {capped && (
              <p className="text-mute mt-4 text-center text-[13px]">
                Showing the 300 open tasks due first. Finish or move some to see the rest.
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** "Today ▬▬▬ 3 of 7 done · 2 overdue": how the day is going. */
function TodayLine({ done, total, overdue }: { done: number; total: number; overdue: number }) {
  const pct = total ? Math.round((done / total) * 100) : 100;
  return (
    <div className="text-mute mb-4 flex flex-wrap items-center gap-3 text-[13.5px]">
      <b className="text-ink text-[15px] font-semibold">Today</b>
      <span
        role="progressbar"
        aria-label="Done today"
        aria-valuemin={0}
        aria-valuemax={Math.max(total, 1)}
        aria-valuenow={total ? done : 1}
        aria-valuetext={`${done} of ${total} done`}
        className="bg-line h-1.5 min-w-[90px] flex-[0_1_220px] overflow-hidden rounded-full"
      >
        <i
          className="bg-ink block h-full rounded-full transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      </span>
      <span>
        {done} of {total} done
      </span>
      {overdue > 0 && (
        <span className="text-danger inline-flex items-center gap-[5px] font-semibold">
          <CircleAlert aria-hidden className="size-3.5" />
          {overdue} overdue
        </span>
      )}
    </div>
  );
}

function Group({
  group,
  count,
  hint,
  right,
  children,
}: {
  group: TaskGroup;
  count: number;
  hint: string;
  right: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`group-${group}`} className="mt-[18px]">
      <div className="flex min-h-[34px] flex-wrap items-center gap-2 px-1 pb-2">
        <h2
          id={`group-${group}`}
          className="inline-flex items-center gap-1.5 text-[15px] font-semibold"
        >
          {group === "overdue" && <CircleAlert aria-hidden className="text-danger size-[15px]" />}
          {TASK_GROUP_LABEL[group]}
        </h2>
        <span className="bg-soft text-mute rounded-full px-2 py-px text-[12px] font-semibold tabular-nums">
          {count}
          <span className="sr-only"> {count === 1 ? "task" : "tasks"}</span>
        </span>
        {hint && <span className="text-mute text-[13px]">{hint}</span>}
        <span className="flex-1" />
        {right}
      </div>
      {children}
    </section>
  );
}

/** A row, and under the one just ticked off, what happens next for its record. */
function AgendaItem(props: TaskPageProps & { task: TaskView; movesInMenu: boolean; noun: string }) {
  const { task, all, actions, on, now, timeZone, canAdd } = props;
  if (task.id !== actions.justDone || !task.doneAt) return <AgendaRow {...props} />;
  const next = nextOpenTask(
    all.map((t) => ({ ...timed(t), id: t.id, subject: t.subject, title: t.title })),
    task,
  );
  return (
    <>
      <AgendaRow {...props} />
      <li className="list-none">
        <NextStepPrompt
          record={task.subject.label}
          next={next ? { title: next.title, when: whenLabel(next.dueAt, now, timeZone) } : null}
          canAdd={canAdd}
          onAdd={() => {
            actions.dismissJustDone();
            on.addNext(task);
          }}
          onDismiss={actions.dismissJustDone}
        />
      </li>
    </>
  );
}

function AgendaRow({
  task,
  noun,
  movesInMenu,
  now,
  timeZone,
  team,
  canAssign,
  actions,
  on,
}: TaskPageProps & { task: TaskView; movesInMenu: boolean; noun: string }) {
  const done = !!task.doneAt;
  const chip = dueChip(timed(task), now, timeZone);
  const reach = reachFor(task);
  const SubjectIcon = SUBJECT_ICON[task.subject.type];
  const moveTo = (at: Date) => actions.move([task], () => at);
  const pick = () => on.edit(task, "date");
  const menu = taskMenuEntries({
    task,
    noun,
    canAssign,
    moves: movesInMenu ? moveEntries(task, now, timeZone, moveTo, pick) : null,
    onOpen: () => on.open(task),
    onToggle: () => actions.toggle(task),
    onEdit: () => on.edit(task),
    onGive: () => on.edit(task, "owner"),
    onDelete: () => actions.remove(task),
  });
  const late = !done && isOverdue(timed(task), now);

  return (
    <li
      data-task-id={task.id}
      data-state={done ? "done" : late ? "overdue" : "open"}
      onClick={(e) => {
        // The row opens the task; its buttons and links do their own thing.
        if ((e.target as HTMLElement).closest("button, a, input, [role='menu']")) return;
        on.open(task);
      }}
      className={cn(
        styles.row,
        "bg-soft hover:bg-line min-h-[62px] cursor-pointer rounded-2xl py-2.5 pr-3 pl-3.5 transition-[background-color,box-shadow] duration-150",
        actions.flash === task.id && styles.flash,
      )}
    >
      <span className={styles.tick}>
        <Tick
          done={done}
          title={task.title}
          disabled={!task.canChange}
          onClick={() => actions.toggle(task)}
        />
      </span>
      <span className={styles.kind}>
        <KindIcon kind={task.kind} className="bg-card" />
      </span>
      <span className={styles.main}>
        <button
          type="button"
          onClick={() => on.open(task)}
          className={cn(
            styles.title,
            "block w-full truncate text-left text-[14.5px] font-semibold",
            done && "text-mute font-medium line-through decoration-[1.5px]",
          )}
        >
          {task.title}
        </button>
        <span className="text-mute mt-[3px] flex min-w-0 items-center gap-[5px] text-[12.5px] whitespace-nowrap">
          <SubjectIcon aria-hidden className="size-[13px] shrink-0" />
          <span className="shrink-0">{noun}</span>
          <Link
            href={task.subject.href}
            title={`Open ${task.subject.label}`}
            className="text-ink decoration-bar2 min-w-0 truncate font-medium underline underline-offset-[3px] hover:decoration-current"
          >
            {task.subject.label}
          </Link>
          {task.person && (
            <span className={cn(styles.person, "min-w-0 truncate")}>· {task.person.name}</span>
          )}
          <SourceChip task={task} mini className={styles.sourceMini} />
        </span>
      </span>
      <span className={styles.meta}>
        <span className={styles.source}>
          <SourceChip task={task} />
        </span>
        <span className={styles.due}>
          <DueChip {...chip} />
        </span>
        {team && (
          <span className={styles.owner}>
            <span
              title={task.owner.name}
              className="inline-flex min-w-0 items-center gap-2 text-[13.5px] font-medium"
            >
              <EntityAvatar name={task.owner.name} size={24} className="bg-card" />
              <span className={cn(styles.ownerName, "truncate")}>
                {task.owner.name.split(" ")[0]}
              </span>
            </span>
          </span>
        )}
      </span>
      <span className={styles.acts}>
        {reach && <ReachLink reach={reach} />}
        {!done && task.canChange && (
          <span className={styles.snooze}>
            <TaskMenu
              label="Move to"
              entries={moveEntries(task, now, timeZone, moveTo, pick)}
              trigger={
                <button
                  type="button"
                  aria-label={`Snooze or move: ${task.title}`}
                  title="Snooze or move"
                  className={cn(
                    styles.reveal,
                    "bg-card hover:bg-shell grid size-[34px] place-items-center rounded-full",
                  )}
                >
                  <AlarmClock aria-hidden className="size-[15px]" />
                </button>
              }
            />
          </span>
        )}
        <TaskMenu
          label="Task actions"
          entries={menu}
          trigger={
            <button
              type="button"
              aria-label={`More for ${task.title}`}
              title="More"
              className={cn(
                styles.reveal,
                "bg-card hover:bg-shell grid size-[34px] place-items-center rounded-full",
              )}
            >
              <MoreHorizontal aria-hidden className="size-[15px]" />
            </button>
          }
        />
      </span>
    </li>
  );
}

/** Search or a tab matched nothing open. */
export function NoMatch({
  q,
  kind,
  whoName,
  onClearSearch,
  onReset,
}: {
  q: string;
  kind: TaskPageProps["filters"]["kind"];
  whoName: string | null;
  onClearSearch: () => void;
  onReset: () => void;
}) {
  const query = q.trim();
  const Icon = query ? Search : Inbox;
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-11 text-center">
      <span className="bg-soft mb-1.5 grid size-14 place-items-center rounded-full">
        <Icon aria-hidden className="size-[22px]" />
      </span>
      <h3 className="text-lg font-semibold">
        {query
          ? `No tasks match "${query}"`
          : `No open ${kind === "ALL" ? "tasks" : TASK_KIND_PLURAL[kind].toLowerCase()}`}
      </h3>
      <p className="text-mute max-w-[420px] text-sm leading-normal">
        {query
          ? "Search looks at task titles, record names and people. Check the spelling, or clear the search."
          : `Nothing open matches ${whoName ? `${whoName.split(" ")[0]}'s tasks and ` : ""}this filter.`}
      </p>
      <AppButton variant="tertiary" className="mt-2" onClick={query ? onClearSearch : onReset}>
        {query ? "Clear search" : "Show all tasks"}
      </AppButton>
    </div>
  );
}
