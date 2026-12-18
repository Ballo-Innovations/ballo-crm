"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, Pencil, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { saveAccountPlanAction, setPlaybookTaskDoneAction } from "@/modules/abm/actions";
import { planProgress } from "@/modules/abm/service";
import {
  PLAN_TEXT_MAX,
  PLAYBOOK_MAX_TASKS,
  PLAYBOOK_TASK_MAX,
  type AccountPlanView,
  type PlaybookTask,
} from "@/modules/abm/types";

import { GeneratePlaybookButton } from "./generate-playbook";

const AREA =
  "bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none";
const INPUT =
  "bg-soft focus:border-ink focus:bg-card h-10 min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none";

type Errors = Record<string, string>;

/**
 * The account plan in the key account modal (E3-04): objectives, strategy and the playbook
 * checklist. Ticking a task saves at once (optimistic, rolled back with a message if the save
 * fails) and offers Undo; tasks past their due date show in red. "Edit plan" opens the editor
 * for the text and the task list. `heading: false` leaves the title to the modal's tab.
 */
export function AccountPlan({
  accountId,
  plan,
  heading = true,
}: {
  accountId: string;
  plan: AccountPlanView | null;
  heading?: boolean;
}) {
  const fmt = useFormat();
  const [editing, setEditing] = useState(false);
  // The plan as last saved; ticks and edits replace it without waiting for the page to reload.
  const [saved, setSaved] = useState(plan);
  const [seen, setSeen] = useState(plan);
  if (seen !== plan) {
    setSeen(plan);
    setSaved(plan);
  }

  return (
    <section
      aria-labelledby={heading ? "abm-plan-h" : undefined}
      aria-label={heading ? undefined : "Account plan"}
      className="flex flex-col gap-3"
    >
      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          heading ? "justify-between" : "justify-end",
        )}
      >
        {heading && (
          <h3 id="abm-plan-h" className="text-[15px] font-semibold">
            Account plan
          </h3>
        )}
        {!editing && (
          <div className="flex flex-wrap gap-2">
            {saved && (
              <AppButton
                variant="tertiary"
                size="sm"
                icon={Pencil}
                onClick={() => setEditing(true)}
              >
                Edit plan
              </AppButton>
            )}
            <GeneratePlaybookButton accountId={accountId} />
          </div>
        )}
      </div>

      {editing ? (
        <PlanEditor
          accountId={accountId}
          plan={saved}
          onCancel={() => setEditing(false)}
          onSaved={(p) => {
            setSaved(p);
            setEditing(false);
          }}
        />
      ) : saved ? (
        <div className="flex flex-col gap-3 text-sm">
          <div>
            <p className="text-mute text-xs">Objectives</p>
            {saved.objectives ? (
              <p className="whitespace-pre-line">{saved.objectives}</p>
            ) : (
              <p className="text-mute">Not written yet. Use Edit plan to add it.</p>
            )}
          </div>
          <div>
            <p className="text-mute text-xs">Strategy</p>
            {saved.strategy ? (
              <p className="whitespace-pre-line">{saved.strategy}</p>
            ) : (
              <p className="text-mute">Not written yet. Use Edit plan to add it.</p>
            )}
          </div>
          <Checklist accountId={accountId} playbook={saved.playbook} onSaved={setSaved} />
          <p className="text-mute text-xs">
            Updated {fmt.date(new Date(saved.updatedAt), { year: true })}
          </p>
        </div>
      ) : (
        <div className="bg-soft flex flex-col items-start gap-3 rounded-[18px] p-4 text-sm">
          <p className="text-mute">
            No account plan yet. Write the objectives and strategy, then add playbook tasks.
          </p>
          <AppButton size="sm" icon={Plus} onClick={() => setEditing(true)}>
            Write plan
          </AppButton>
        </div>
      )}
    </section>
  );
}

function Checklist({
  accountId,
  playbook,
  onSaved,
}: {
  accountId: string;
  playbook: PlaybookTask[];
  onSaved: (plan: AccountPlanView) => void;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const today = fmt.isoDate(new Date());
  // Ticks shown before the server confirms them, by task index.
  const [pending, setPending] = useState<Record<number, boolean>>({});
  const shown = playbook.map((t, i) => (i in pending ? { ...t, done: pending[i]! } : t));
  const { done, total, overdue } = planProgress(shown, today);
  const pct = total ? Math.round((done / total) * 100) : 0;

  /** Saves one tick; `undo` marks the call that reverses an earlier tick. */
  async function setDone(index: number, task: string, next: boolean, undo = false) {
    setPending((p) => ({ ...p, [index]: next }));
    const res = await setPlaybookTaskDoneAction(accountId, { index, task, done: next });
    setPending((p) => {
      const rest = { ...p };
      delete rest[index];
      return rest;
    });
    if (res.ok) {
      onSaved(res.data);
      // The list's plan column counts the ticks too.
      router.refresh();
      if (undo) notify.success("Change undone");
      else
        notify.success(next ? `Done: ${task}` : `Not done: ${task}`, {
          action: { label: "Undo", onClick: () => void setDone(index, task, !next, true) },
        });
      return;
    }
    // Rolled back: the tick goes back to what was saved.
    if (res.error.code === "CONFLICT") {
      notify.error(res.error.message);
      router.refresh();
    } else {
      notify.error(`"${task}" wasn't saved. ${res.error.message}`);
    }
  }

  function toggle(index: number) {
    const t = shown[index];
    if (!t || index in pending) return;
    void setDone(index, t.task, !t.done);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-mute text-xs">Playbook</p>
        {total > 0 && (
          <p className="text-mute text-xs tabular-nums" aria-live="polite">
            {done} of {total} done
          </p>
        )}
        {overdue > 0 && (
          <p className="text-danger inline-flex items-center gap-1 text-xs font-semibold">
            <AlertTriangle aria-hidden className="size-3.5" />
            {overdue} overdue
          </p>
        )}
      </div>
      {total > 0 && (
        <span
          role="img"
          aria-label={`${pct}% of tasks done`}
          className="bg-soft block h-1.5 overflow-hidden rounded-full"
        >
          <span className="bg-ink block h-full rounded-full" style={{ width: `${pct}%` }} />
        </span>
      )}
      {total ? (
        <ul aria-label="Playbook tasks" className="flex flex-col">
          {shown.map((t, i) => {
            const id = `${accountId}-task-${i}`;
            const late = !t.done && !!t.dueDate && t.dueDate < today;
            return (
              <li key={`${i}-${t.task}`} className="flex items-start gap-3 py-1.5">
                <span className="pt-0.5">
                  <KitCheckbox id={id} checked={t.done} onChange={() => void toggle(i)} />
                </span>
                <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                  <span className={cn("break-words", t.done && "text-mute line-through")}>
                    {t.task}
                  </span>
                  {t.dueDate && (
                    <span
                      className={cn(
                        "block text-xs",
                        late ? "text-danger font-semibold" : "text-mute",
                      )}
                    >
                      {late ? "Overdue," : "Due"} {fmt.day(t.dueDate, { year: true })}
                    </span>
                  )}
                </label>
                {i in pending && (
                  <span className="text-mute shrink-0 text-xs" role="status">
                    Saving
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-mute">No playbook tasks yet. Edit the plan to add some.</p>
      )}
    </div>
  );
}

type DraftTask = { key: number; task: string; done: boolean; dueDate: string };

function PlanEditor({
  accountId,
  plan,
  onCancel,
  onSaved,
}: {
  accountId: string;
  plan: AccountPlanView | null;
  onCancel: () => void;
  onSaved: (plan: AccountPlanView) => void;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [errors, setErrors] = useState<Errors>({});
  const [objectives, setObjectives] = useState(plan?.objectives ?? "");
  const [strategy, setStrategy] = useState(plan?.strategy ?? "");
  const [nextKey, setNextKey] = useState(plan?.playbook.length ?? 0);
  const [tasks, setTasks] = useState<DraftTask[]>(
    (plan?.playbook ?? []).map((t, key) => ({ key, ...t, dueDate: t.dueDate ?? "" })),
  );

  const patch = (key: number, change: Partial<DraftTask>) =>
    setTasks((ts) => ts.map((t) => (t.key === key ? { ...t, ...change } : t)));

  function addTask() {
    const key = nextKey;
    setTasks((ts) => [...ts, { key, task: "", done: false, dueDate: "" }]);
    setNextKey(key + 1);
    requestAnimationFrame(() => document.getElementById(`${accountId}-draft-${key}`)?.focus());
  }

  // Rows left completely empty are dropped rather than reported.
  const sent = tasks.filter((t) => t.task.trim() || t.dueDate);

  function save() {
    start(async () => {
      const playbook = sent.map(({ task, done, dueDate }) => ({ task, done, dueDate }));
      const res = await saveAccountPlanAction(accountId, { objectives, strategy, playbook });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        notify.error(
          res.error.code === "VALIDATION" ? "Check the highlighted fields." : res.error.message,
        );
        return;
      }
      setErrors({});
      notify.success("Account plan saved");
      onSaved(res.data);
      router.refresh();
    });
  }

  const err = (name: string) =>
    errors[name] ? (
      <span id={`${accountId}-${name}-err`} className="text-danger text-xs">
        {errors[name]}
      </span>
    ) : null;

  return (
    <form
      aria-label="Edit account plan"
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Objectives</span>
        <textarea
          name="objectives"
          rows={3}
          maxLength={PLAN_TEXT_MAX}
          value={objectives}
          onChange={(e) => setObjectives(e.target.value)}
          placeholder="What we want from this account this year"
          aria-invalid={!!errors.objectives}
          aria-describedby={errors.objectives ? `${accountId}-objectives-err` : undefined}
          className={cn(AREA, errors.objectives && "border-danger")}
        />
        {err("objectives")}
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Strategy</span>
        <textarea
          name="strategy"
          rows={3}
          maxLength={PLAN_TEXT_MAX}
          value={strategy}
          onChange={(e) => setStrategy(e.target.value)}
          placeholder="How we will get there"
          aria-invalid={!!errors.strategy}
          aria-describedby={errors.strategy ? `${accountId}-strategy-err` : undefined}
          className={cn(AREA, errors.strategy && "border-danger")}
        />
        {err("strategy")}
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-semibold">Playbook tasks</legend>
        {tasks.length === 0 && <p className="text-mute text-sm">No tasks yet.</p>}
        {tasks.map((t, i) => {
          const at = sent.indexOf(t);
          const taskErr = at >= 0 ? errors[`playbook.${at}.task`] : undefined;
          const dateErr = at >= 0 ? errors[`playbook.${at}.dueDate`] : undefined;
          return (
            <div key={t.key} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id={`${accountId}-draft-${t.key}`}
                  aria-label={`Task ${i + 1}`}
                  value={t.task}
                  maxLength={PLAYBOOK_TASK_MAX}
                  onChange={(e) => patch(t.key, { task: e.target.value })}
                  placeholder="What needs doing"
                  aria-invalid={!!taskErr}
                  className={cn(INPUT, "flex-1 basis-48", taskErr && "border-danger")}
                />
                <input
                  type="date"
                  aria-label={`Task ${i + 1} due date`}
                  value={t.dueDate}
                  onChange={(e) => patch(t.key, { dueDate: e.target.value })}
                  aria-invalid={!!dateErr}
                  className={cn(INPUT, "w-[150px]", dateErr && "border-danger")}
                />
                <button
                  type="button"
                  aria-label={`Remove task ${i + 1}`}
                  onClick={() => setTasks((ts) => ts.filter((x) => x.key !== t.key))}
                  className="hover:bg-soft grid size-10 shrink-0 place-items-center rounded-full"
                >
                  <X className="size-4" />
                </button>
              </div>
              {(taskErr || dateErr) && (
                <span className="text-danger text-xs">{taskErr ?? dateErr}</span>
              )}
            </div>
          );
        })}
        {errors.playbook && <span className="text-danger text-xs">{errors.playbook}</span>}
        <div>
          <AppButton
            type="button"
            variant="tertiary"
            size="sm"
            icon={Plus}
            onClick={addTask}
            disabled={tasks.length >= PLAYBOOK_MAX_TASKS}
          >
            Add task
          </AppButton>
        </div>
      </fieldset>

      <div className="flex justify-end gap-2.5">
        <AppButton type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={busy}>
          Save plan
        </AppButton>
      </div>
    </form>
  );
}
