"use client";

import { useCallback, useMemo, useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarRange, List, ListChecks, Plus, Zap } from "lucide-react";
import type { TaskKind } from "@prisma/client";

import { CallListButton } from "@/components/calls/call-dialog";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { LoadingVeil } from "@/components/shared/page-states";
import { ViewSwitch, type ViewOption } from "@/components/shared/view-switch";
import { useNow } from "@/components/tasks/task-bits";
import { TaskForm } from "@/components/tasks/task-form";
import { cn } from "@/lib/utils";
import { kindCounts, matchesTaskSearch, newTaskDue, weekStart } from "@/modules/tasks/service";
import type { MyTasks } from "@/modules/tasks/queries";
import {
  TASK_SCOPE_TITLE,
  type SubjectType,
  type TaskLayout,
  type TaskScope,
  type TaskView,
} from "@/modules/tasks/types";

import { Agenda } from "./agenda";
import { TaskDetailModal } from "./task-detail";
import type { KindFilter, Person } from "./task-controls";
import { useTaskActions, type TaskActions } from "./use-task-actions";
import { WeekPlanner } from "./week-planner";

const LAYOUTS: readonly ViewOption<TaskLayout>[] = [
  { key: "list", label: "List", icon: List },
  { key: "week", label: "Week", icon: CalendarRange },
];

type Focus = "title" | "date" | "owner";

/** What the add or edit dialog opens with. */
type FormState = {
  task?: TaskView;
  subject?: { type: SubjectType; id: string; label: string; person: string | null };
  kind?: TaskKind;
  due?: Date;
  ownerId?: string;
  focus?: Focus;
  /** The task just finished, when this is its next step. */
  from?: string;
};

/** What the agenda and the week planner both get. */
export type TaskPageProps = {
  /** Every task loaded, as it is now (changes show before the server confirms them). */
  all: TaskView[];
  /** After the search and the person filter. */
  base: TaskView[];
  /** After the kind tab too: what the view shows. */
  list: TaskView[];
  counts: Record<KindFilter, number>;
  now: Date;
  timeZone: string;
  team: boolean;
  canAdd: boolean;
  canAssign: boolean;
  people: Person[];
  meId: string;
  capped: boolean;
  filters: {
    q: string;
    setQ: (q: string) => void;
    kind: KindFilter;
    setKind: (kind: KindFilter) => void;
    who: string;
    setWho: (who: string) => void;
  };
  actions: TaskActions;
  on: {
    open: (task: TaskView) => void;
    edit: (task: TaskView, focus?: Focus) => void;
    addNext: (task: TaskView) => void;
    addOn: (day: string) => void;
  };
};

/**
 * The Tasks page (E14-02, redesigned 16 Dec 2026): the user's tasks (or everyone's, for
 * managers and admins) as an agenda or a week planner, switched with List | Week
 * (`?layout=week`). Adding a task asks which record it is for; a row or card opens the task.
 */
export function TasksView({
  data,
  layout,
  me,
  canAddRules,
}: {
  data: MyTasks;
  layout: TaskLayout;
  me: { id: string; name: string };
  /** Managers and admins may set up a rule that adds tasks. */
  canAddRules: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const word = useWord();
  const now = useNow(data.now);
  const timeZone = data.timeZone;
  const [navigating, startNav] = useTransition();
  const [shownLayout, setShownLayout] = useOptimistic(layout);
  const [shownScope, setShownScope] = useOptimistic(data.scope);
  const actions = useTaskActions({ tasks: data.tasks, timeZone, me, now });
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<KindFilter>("ALL");
  const [who, setWho] = useState("");
  const [form, setForm] = useState<FormState | null>(null);

  // The open task lives in the URL (`?open=<id>`) so it can be shared or reloaded, and here,
  // so opening one dialog and closing another happen in the same render.
  const urlOpen = params.get("open");
  const [openId, setOpenId] = useState(urlOpen);
  const [seenOpen, setSeenOpen] = useState(urlOpen);
  if (urlOpen !== seenOpen) {
    setSeenOpen(urlOpen);
    setOpenId(urlOpen);
  }
  const showTask = useCallback(
    (id: string | null) => {
      setOpenId(id);
      const next = new URLSearchParams(window.location.search);
      if (id) next.set("open", id);
      else next.delete("open");
      const s = next.toString();
      // The browser's own history call: Next keeps the page and only updates the URL it reads.
      window.history.replaceState(null, "", s ? `${pathname}?${s}` : pathname);
    },
    [pathname],
  );
  const closeTask = useCallback(() => showTask(null), [showTask]);
  const closeForm = useCallback(() => setForm(null), []);

  /** Another scope, layout or week comes from the server; the rest of the URL is kept. */
  function go(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }

  function setLayout(next: TaskLayout) {
    startNav(() => {
      setShownLayout(next);
      go({ layout: next === "list" ? null : next, week: null });
    });
  }

  function setScope(next: TaskScope) {
    setWho("");
    startNav(() => {
      setShownScope(next);
      go({ scope: next === "mine" ? null : next });
    });
  }

  function setWeek(monday: string | null) {
    startNav(() => go({ week: monday }));
  }

  const all = actions.tasks;
  const base = all.filter((t) => matchesTaskSearch(t, q) && (!who || t.owner.id === who));
  const counts = kindCounts(base);
  const list = kind === "ALL" ? base : base.filter((t) => t.kind === kind);
  const team = data.scope === "team";
  const canAssign = data.owners.length > 0;

  const people = useMemo(() => {
    const byId = new Map<string, Person>();
    for (const o of data.owners) byId.set(o.id, { id: o.id, name: o.name, open: 0 });
    for (const t of all) {
      const p = byId.get(t.owner.id) ?? { id: t.owner.id, name: t.owner.name, open: 0 };
      if (!t.doneAt) p.open += 1;
      byId.set(p.id, p);
    }
    return [...byId.values()].sort((a, b) =>
      a.id === me.id ? -1 : b.id === me.id ? 1 : a.name.localeCompare(b.name),
    );
  }, [data.owners, all, me.id]);

  const on: TaskPageProps["on"] = {
    open: (task) => showTask(task.id),
    edit: (task, focus) => {
      if (openId) showTask(null);
      setForm({ task, focus });
    },
    addNext: (task) =>
      setForm({
        subject: {
          type: task.subject.type,
          id: task.subject.id,
          label: task.subject.label,
          person: task.person?.name ?? null,
        },
        kind: task.kind,
        ownerId: task.owner.id,
        from: task.title,
      }),
    addOn: (day) => setForm({ due: newTaskDue(day, now, timeZone) }),
  };

  const shared: TaskPageProps = {
    all,
    base,
    list,
    counts,
    now,
    timeZone,
    team,
    canAdd: data.canAdd,
    canAssign,
    people,
    meId: me.id,
    capped: data.capped,
    filters: { q, setQ, kind, setKind, who, setWho },
    actions,
    on,
  };

  const listed = openId ? (all.find((t) => t.id === openId) ?? null) : null;
  const server = openId ? data.tasks.find((t) => t.id === openId) : undefined;
  const version = server
    ? `${server.doneAt}|${server.dueAt}|${server.owner.id}|${server.title}|${server.note}`
    : "";
  const empty = data.tasks.length === 0 && all.length === 0;
  const nouns = `${word("lead", { lower: true })}, ${word("deal", { lower: true })} or ${word("account", { lower: true })}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 className="text-[26px] font-bold tracking-tight">{TASK_SCOPE_TITLE[shownScope]}</h1>
        <ViewSwitch
          options={LAYOUTS}
          value={shownLayout}
          onChange={setLayout}
          label="View"
          className="max-[720px]:hidden"
        />
        <ViewSwitch
          options={LAYOUTS}
          value={shownLayout}
          onChange={setLayout}
          label="View"
          compact
          className="min-[721px]:hidden"
        />
        <span className="flex-1" />
        {data.canSeeTeam && (
          <ScopeSwitch value={shownScope} counts={data.counts} onChange={setScope} />
        )}
        {shownLayout === "list" && !empty && (
          <CallListButton
            source="tasks"
            label="Call list"
            count={data.callsDue}
            className="bg-card hover:bg-line max-[720px]:px-3.5"
          />
        )}
        {data.canAdd && (
          <AppButton
            variant="hero"
            icon={Plus}
            aria-label="Add task"
            onClick={() => setForm({})}
            className="max-[720px]:size-11 max-[720px]:p-0"
          >
            <span className="max-[720px]:hidden">Add task</span>
          </AppButton>
        )}
      </div>

      {empty ? (
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <div className="flex flex-col items-center gap-2 px-5 py-11 text-center">
            <span className="bg-soft mb-1.5 grid size-14 place-items-center rounded-full">
              <ListChecks aria-hidden className="size-[22px]" />
            </span>
            <h2 className="text-lg font-semibold">
              {team ? "No tasks in the team yet" : "No tasks yet"}
            </h2>
            <p className="text-mute max-w-[480px] text-sm leading-normal">
              A task is a call, email, message, meeting or to-do with a due time, on one of your{" "}
              {word("lead", { plural: true, lower: true })},{" "}
              {word("deal", { plural: true, lower: true })} or{" "}
              {word("account", { plural: true, lower: true })}. Add one here or from any record;
              your rules and sequences can add them too.
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2.5">
              {data.canAdd && (
                <AppButton icon={Plus} onClick={() => setForm({})}>
                  Add task
                </AppButton>
              )}
              {canAddRules && (
                <Link
                  href="/automations"
                  className="bg-soft hover:bg-line inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors"
                >
                  <Zap aria-hidden className="size-4" />
                  Set up a rule
                </Link>
              )}
            </div>
          </div>
        </section>
      ) : shownLayout === "week" ? (
        <WeekPlanner
          {...shared}
          week={data.week ?? weekStart(now, timeZone)}
          onWeek={setWeek}
          navigating={navigating}
        />
      ) : (
        <LoadingVeil loading={navigating} label="Loading tasks">
          <Agenda {...shared} />
        </LoadingVeil>
      )}

      <TaskDetailModal
        openId={openId}
        listed={listed}
        version={version}
        now={now}
        timeZone={timeZone}
        canAssign={canAssign}
        actions={actions}
        onEdit={on.edit}
        onClose={closeTask}
      />

      {form && (
        <DockedDrawer
          open
          onClose={closeForm}
          record={false}
          title={form.task ? "Edit task" : "Add task"}
          subtitle={
            form.from
              ? `Done: ${form.from}. What happens next?`
              : `Every task is for one ${nouns}, and shows there as a next step.`
          }
        >
          <TaskForm
            variant="dialog"
            task={form.task}
            subject={form.subject}
            owners={data.owners}
            me={me}
            initialKind={form.kind}
            initialDue={form.due}
            initialOwnerId={form.ownerId}
            focus={form.focus}
            onCancel={closeForm}
            onSaved={(task) => {
              const before = form.task ?? null;
              setForm(null);
              actions.saved(task, before);
            }}
          />
        </DockedDrawer>
      )}
    </>
  );
}

/** Mine | Everyone, with how many are open in each (managers and admins). */
function ScopeSwitch({
  value,
  counts,
  onChange,
}: {
  value: TaskScope;
  counts: { mine: number; team: number } | null;
  onChange: (next: TaskScope) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Whose tasks"
      className="bg-card inline-flex shrink-0 gap-0.5 rounded-full p-1 max-[720px]:order-9 max-[720px]:w-full"
    >
      {(["mine", "team"] as const).map((s) => {
        const on = value === s;
        return (
          <button
            key={s}
            type="button"
            aria-pressed={on}
            onClick={() => !on && onChange(s)}
            className={cn(
              "inline-flex h-[30px] items-center gap-1.5 rounded-full px-[13px] text-[13.5px] font-semibold whitespace-nowrap transition-colors max-[720px]:flex-1 max-[720px]:justify-center",
              on ? "bg-ink text-shell" : "text-mute hover:text-ink",
            )}
          >
            {s === "mine" ? "Mine" : "Everyone"}
            {counts && (
              <span
                className={cn(
                  "ml-0.5 rounded-full px-1.5 text-[11.5px] font-bold tabular-nums",
                  on ? "bg-[color-mix(in_srgb,var(--shell)_20%,transparent)]" : "bg-soft text-ink",
                )}
              >
                {s === "mine" ? counts.mine : counts.team}
                <span className="sr-only"> open</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
