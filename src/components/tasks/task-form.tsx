"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { Check, Info, Search, X } from "lucide-react";
import type { TaskKind } from "@prisma/client";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import {
  createTaskAction,
  searchTaskSubjectsAction,
  updateTaskAction,
} from "@/modules/tasks/actions";
import { cleanTaskTitle, dueFields, quickDueOptions, zoneCity } from "@/modules/tasks/service";
import {
  DEFAULT_DUE_TIME,
  SUBJECT_WORD,
  TASK_KIND_LABEL,
  TASK_KINDS,
  type TaskSubject,
  type TaskSubjectOption,
  type TaskView,
} from "@/modules/tasks/types";

import { KIND_ICON, SUBJECT_ICON } from "./task-bits";

const FORM_TOAST = "task-form";
const DAY_MS = 24 * 60 * 60 * 1000;
const SEARCH_DELAY_MS = 250;
/** Where a field's error sends the focus, first one first. */
const FIELD_ORDER = ["title", "subject", "dueDate", "dueTime", "ownerId", "note"] as const;

type Due = { dueDate: string; dueTime: string };

/** The errors left once these fields are fine again. */
function without(errors: Record<string, string>, ...fields: string[]): Record<string, string> {
  const next = { ...errors };
  for (const f of fields) delete next[f];
  return next;
}

/**
 * Add or edit a task. Date and time are read on the organisation's clock (the server stores
 * UTC). In a record's panel the record is given; on the Tasks page (`variant="dialog"`) the form
 * asks which lead, deal or account it is for, since every task belongs to exactly one. The owner
 * field shows only to people who may give a task to someone else (managers and admins).
 */
export function TaskForm({
  subject,
  task,
  owners,
  me,
  suggestedTitle,
  initialKind,
  initialDue,
  initialOwnerId,
  focus = "title",
  variant = "panel",
  onSaved,
  onCancel,
}: {
  /**
   * The record it is for. With a label (the dialog) it shows as a chip that can be changed;
   * without one (a record's panel) it is simply where the task goes.
   */
  subject?: TaskSubject & { label?: string; person?: string | null };
  /** The task being edited; none for a new one. */
  task?: TaskView;
  owners: { id: string; name: string }[];
  /** The signed-in user, offered first as "Me (name)" when the owner field shows. */
  me?: { id: string; name: string };
  suggestedTitle?: string;
  initialKind?: TaskKind;
  /** When a new task is due: a day picked in the planner. Tomorrow 09:00 otherwise. */
  initialDue?: Date;
  initialOwnerId?: string;
  /** The field to start in (the dialog): "Pick a date and time" starts in the date. */
  focus?: "title" | "date" | "owner";
  variant?: "panel" | "dialog";
  onSaved: (task: TaskView) => void;
  onCancel: () => void;
}) {
  const fmt = useFormat();
  const word = useWord();
  const timeZone = fmt.timeZone;
  const dialog = variant === "dialog";
  const [opened] = useState(() => new Date());
  const [kind, setKind] = useState<TaskKind>(task?.kind ?? initialKind ?? "TODO");
  const [due, setDue] = useState<Due>(() =>
    task
      ? dueFields(task.dueAt, timeZone)
      : initialDue
        ? dueFields(initialDue, timeZone)
        : {
            dueDate: dueFields(new Date(opened.getTime() + DAY_MS), timeZone).dueDate,
            dueTime: DEFAULT_DUE_TIME,
          },
  );
  // The record given without a label is fixed (a record's panel); with one, it can be changed.
  const fixed = subject && !subject.label ? { type: subject.type, id: subject.id } : null;
  const [record, setRecord] = useState<TaskSubjectOption | null>(() =>
    subject?.label
      ? { type: subject.type, id: subject.id, label: subject.label, person: subject.person ?? null }
      : task
        ? {
            type: task.subject.type,
            id: task.subject.id,
            label: task.subject.label,
            person: task.person?.name ?? null,
          }
        : null,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const titleRef = useRef<HTMLInputElement>(null);
  const recordRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const ownerRef = useRef<HTMLSelectElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const whenId = useId();
  const quick = useMemo(() => quickDueOptions(opened, timeZone), [opened, timeZone]);
  const name = task ? "Edit task" : "Add task";

  // The dialog opens on the field it was opened for, once the modal has taken the focus.
  useEffect(() => {
    if (!dialog) return;
    const target = focus === "date" ? dateRef : focus === "owner" ? ownerRef : titleRef;
    const frame = requestAnimationFrame(() => target.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [dialog, focus]);

  function focusFirst(fields: Record<string, string>) {
    const refs = {
      title: titleRef,
      subject: recordRef,
      dueDate: dateRef,
      dueTime: timeRef,
      ownerId: ownerRef,
      note: noteRef,
    };
    const first = FIELD_ORDER.find((f) => fields[f]);
    if (first) refs[first].current?.focus();
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      kind,
      title: String(fd.get("title") ?? ""),
      dueDate: due.dueDate,
      dueTime: due.dueTime,
      note: String(fd.get("note") ?? ""),
      ownerId: String(fd.get("ownerId") ?? ""),
    };
    const target = fixed ?? (record ? { type: record.type, id: record.id } : null);
    if (!task && !target) {
      const missing: Record<string, string> = {
        subject: `Pick the ${word("lead", { lower: true })}, ${word("deal", { lower: true })} or ${word("account", { lower: true })} this task is for.`,
      };
      if (!cleanTaskTitle(input.title)) missing.title = "Say what needs doing.";
      setErrors(missing);
      focusFirst(missing);
      return;
    }
    startSaving(async () => {
      const res = task
        ? await updateTaskAction(task.id, input)
        : await createTaskAction(target, input);
      if (res.ok) {
        if (!dialog) {
          notify.dismiss(FORM_TOAST);
          notify.success(task ? "Task saved" : "Task added");
        }
        onSaved(res.data);
        return;
      }
      const fields = res.error.fields ?? {};
      setErrors(fields);
      if (res.error.fields) {
        focusFirst(fields);
        if (!dialog) notify.error("Fix the highlighted fields", { id: FORM_TOAST });
      } else notify.error(res.error.message);
    });
  }

  const ownerDefault = task
    ? owners.some((o) => o.id === task.owner.id) || task.owner.id === me?.id
      ? task.owner.id
      : ""
    : (initialOwnerId ?? me?.id ?? "");

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={name}
      className={cn("flex flex-col", dialog ? "flex-1 gap-3" : "bg-soft gap-1 rounded-[22px] p-3")}
    >
      <div role="radiogroup" aria-label="Kind of task" className="flex flex-wrap gap-1.5">
        {TASK_KINDS.map((k) => {
          const Icon = KIND_ICON[k];
          const on = kind === k;
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setKind(k)}
              className={cn(
                "inline-flex items-center gap-[7px] rounded-full font-semibold whitespace-nowrap transition-colors",
                dialog
                  ? "h-[38px] pr-3.5 pl-[11px] text-[13.5px]"
                  : "h-[34px] pr-3 pl-2.5 text-[13px]",
                on
                  ? "bg-ink text-shell"
                  : dialog
                    ? "bg-soft hover:bg-line"
                    : "bg-card hover:bg-line",
              )}
            >
              <Icon aria-hidden className="size-[15px]" />
              {TASK_KIND_LABEL[k]}
            </button>
          );
        })}
      </div>
      {errors.kind && <p className="text-danger text-xs">{errors.kind}</p>}

      <PillField
        ref={titleRef}
        name="title"
        label="What needs doing"
        defaultValue={task?.title ?? suggestedTitle ?? ""}
        maxLength={140}
        error={errors.title}
        autoFocus={!dialog}
        autoComplete="off"
      />

      {dialog && !fixed && (
        <RecordPicker
          value={record}
          onChange={(next) => {
            setRecord(next);
            if (next) setErrors((e) => without(e, "subject"));
          }}
          locked={!!task}
          error={errors.subject}
          inputRef={recordRef}
        />
      )}

      <div className={cn("flex flex-col", dialog ? "gap-2 pt-1" : "gap-1 pt-2")}>
        <p id={whenId} className="pl-2 text-[13px] font-semibold">
          When
        </p>
        <div role="group" aria-labelledby={whenId} className="flex flex-wrap gap-1.5">
          {quick.map((q) => {
            const on = q.dueDate === due.dueDate && q.dueTime === due.dueTime;
            return (
              <button
                key={q.label}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setDue({ dueDate: q.dueDate, dueTime: q.dueTime });
                  setErrors((e) => without(e, "dueDate", "dueTime"));
                }}
                className={cn(
                  "h-8 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors",
                  on
                    ? "bg-ink text-shell"
                    : dialog
                      ? "bg-soft hover:bg-line"
                      : "bg-card hover:bg-line",
                )}
              >
                {q.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2 max-[400px]:grid-cols-1">
          <PillField
            ref={dateRef}
            name="dueDate"
            type="date"
            label="Due date"
            value={due.dueDate}
            onChange={(e) => setDue((d) => ({ ...d, dueDate: e.target.value }))}
            error={errors.dueDate}
          />
          <PillField
            ref={timeRef}
            name="dueTime"
            type="time"
            label="Time"
            value={due.dueTime}
            onChange={(e) => setDue((d) => ({ ...d, dueTime: e.target.value }))}
            error={errors.dueTime}
          />
        </div>
        {!errors.dueDate && !errors.dueTime && (
          <p className="text-mute pl-[18px] text-xs">
            {zoneCity(timeZone)} time. The owner gets a reminder when it is due.
          </p>
        )}
      </div>

      {owners.length > 0 && (
        <label className="flex flex-col gap-1.5 pt-3">
          <span className={cn("pl-2 text-[13px] font-semibold", errors.ownerId && "text-danger")}>
            Who does it
          </span>
          <select
            ref={ownerRef}
            name="ownerId"
            defaultValue={ownerDefault}
            aria-invalid={errors.ownerId ? true : undefined}
            className={cn(
              "focus:border-ink rounded-full border-[1.5px] border-transparent outline-none",
              dialog
                ? "bg-soft focus:bg-card h-[50px] px-[18px] text-[15px]"
                : "bg-card h-[46px] px-4 text-sm",
              errors.ownerId && "border-danger",
            )}
          >
            {me ? (
              <option value={me.id}>Me ({me.name})</option>
            ) : (
              !task && <option value="">Me</option>
            )}
            {/* Someone who no longer sells here still shows as the owner until it is changed. */}
            {task && ownerDefault === "" && <option value="">{task.owner.name}</option>}
            {owners
              .filter((o) => o.id !== me?.id)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
          {errors.ownerId ? (
            <span className="text-danger pl-[18px] text-xs">{errors.ownerId}</span>
          ) : (
            dialog && (
              <span className="text-mute pl-[18px] text-xs">Someone else gets a notification.</span>
            )
          )}
        </label>
      )}

      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("pl-2 text-[13px] font-semibold", errors.note && "text-danger")}>
          Note (optional)
        </span>
        <textarea
          ref={noteRef}
          name="note"
          rows={dialog ? 3 : 2}
          maxLength={1000}
          defaultValue={task?.note ?? ""}
          aria-invalid={errors.note ? true : undefined}
          className={cn(
            "focus:border-ink border-[1.5px] text-sm font-normal outline-none",
            dialog
              ? "bg-soft focus:bg-card rounded-[22px] border-transparent px-[18px] py-3 text-[15px]"
              : "bg-card border-line rounded-[16px] px-3.5 py-2.5",
            errors.note && "border-danger",
          )}
        />
        {errors.note && <span className="text-danger pl-[18px] text-xs">{errors.note}</span>}
      </label>

      {dialog ? (
        <DrawerActions>
          <AppButton variant="secondary" onClick={onCancel} disabled={saving}>
            Cancel
          </AppButton>
          <AppButton type="submit" icon={Check} loading={saving}>
            {task ? "Save task" : "Add task"}
          </AppButton>
        </DrawerActions>
      ) : (
        <div className="mt-3 flex gap-2">
          <AppButton type="submit" size="sm" loading={saving}>
            {task ? "Save task" : "Add task"}
          </AppButton>
          <AppButton
            type="button"
            size="sm"
            variant="secondary"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </AppButton>
        </div>
      )}
    </form>
  );
}

type Found =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; q: string; options: TaskSubjectOption[] };

/**
 * "For": search the user's leads, deals and accounts by name or person, or pick a recent one.
 * A combobox: ↑ ↓ move through the matches, Enter picks one, Esc clears the search.
 */
function RecordPicker({
  value,
  onChange,
  locked,
  error,
  inputRef,
}: {
  value: TaskSubjectOption | null;
  onChange: (next: TaskSubjectOption | null) => void;
  /** An edited task keeps its record. */
  locked: boolean;
  error?: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const word = useWord();
  const id = useId();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found>({ status: "loading" });
  const [searching, setSearching] = useState(true);
  const [active, setActive] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const changeRef = useRef<HTMLButtonElement>(null);
  const turn = useRef(0);

  useEffect(() => {
    if (value) return;
    const mine = ++turn.current;
    const timer = setTimeout(
      async () => {
        const res = await searchTaskSubjectsAction(q).catch(() => null);
        if (mine !== turn.current) return;
        setSearching(false);
        if (res?.ok) {
          setFound({ status: "ready", q, options: res.data });
          setActive(0);
        } else setFound({ status: "error" });
      },
      q ? SEARCH_DELAY_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [q, value, attempt]);

  const noun = (type: TaskSubjectOption["type"]) => word(SUBJECT_WORD[type]);
  const label = (
    <span className={cn("pl-2 text-[13px] font-semibold", error && "text-danger")}>For</span>
  );

  if (value) {
    const Icon = SUBJECT_ICON[value.type];
    return (
      <div className="flex flex-col gap-1.5 pt-1">
        {label}
        <div className="bg-soft flex items-center gap-3 rounded-[18px] py-2 pr-2 pl-2.5">
          <EntityAvatar name={value.label} size={32} className="bg-card" />
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[14.5px] font-semibold">{value.label}</b>
            <small className="text-mute flex items-center gap-1 truncate text-[12.5px]">
              <Icon aria-hidden className="size-3 shrink-0" />
              {noun(value.type)}
              {value.person ? ` · ${value.person}` : ""}
            </small>
          </span>
          {!locked && (
            <button
              ref={changeRef}
              type="button"
              aria-label="Change the record"
              title="Change the record"
              onClick={() => {
                onChange(null);
                setQ("");
                setSearching(true);
                requestAnimationFrame(() => inputRef.current?.focus());
              }}
              className="bg-card hover:bg-line grid size-[34px] shrink-0 place-items-center rounded-full transition-colors"
            >
              <X aria-hidden className="size-4" />
            </button>
          )}
        </div>
      </div>
    );
  }

  const inputId = `${id}-q`;
  const listId = `${id}-list`;
  const errId = `${id}-err`;
  const options = found.status === "ready" ? found.options : [];
  const pick = (option: TaskSubjectOption) => {
    onChange(option);
    requestAnimationFrame(() => changeRef.current?.focus());
  };

  return (
    <div className="flex flex-col gap-1.5 pt-1">
      <label htmlFor={inputId} className="contents">
        {label}
      </label>
      <div
        className={cn(
          "bg-soft focus-within:bg-card focus-within:border-ink flex h-[50px] items-center gap-2.5 rounded-full border-[1.5px] border-transparent px-[18px] transition-colors",
          error && "border-danger focus-within:border-danger",
        )}
      >
        <Search aria-hidden className="text-mute size-4 shrink-0" />
        <input
          ref={inputRef}
          id={inputId}
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          value={q}
          autoComplete="off"
          placeholder={`Search ${word("lead", { plural: true, lower: true })}, ${word("deal", { plural: true, lower: true })} or ${word("account", { plural: true, lower: true })}`}
          onChange={(e) => {
            setQ(e.target.value);
            setSearching(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              if (!options.length) return;
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((i) => (i + step + options.length) % options.length);
            } else if (e.key === "Enter") {
              // Enter picks the highlighted record rather than sending the form.
              e.preventDefault();
              if (options[active]) pick(options[active]);
            } else if (e.key === "Escape" && q) {
              e.preventDefault();
              setQ("");
              setSearching(true);
            }
          }}
          className="placeholder:text-mute h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none"
        />
      </div>
      {error && (
        <p id={errId} className="text-danger flex items-center gap-1 pl-[18px] text-xs">
          <Info aria-hidden className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
      {!q && options.length > 0 && (
        <p aria-hidden className="text-mute px-3 pt-1 text-[12px] font-semibold">
          Recent
        </p>
      )}
      <div
        id={listId}
        role="listbox"
        aria-label={q ? "Matching records" : "Recent records"}
        aria-busy={searching}
        className="flex flex-col gap-0.5"
      >
        {options.map((o, i) => {
          const Icon = SUBJECT_ICON[o.type];
          return (
            <div
              key={`${o.type}:${o.id}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // keep the focus in the search box while a mouse picks
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o)}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-2xl px-3 py-2.5",
                i === active && "bg-soft",
              )}
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{o.label}</span>
                <small className="text-mute block truncate text-[12px]">
                  {noun(o.type)}
                  {o.person ? ` · ${o.person}` : ""}
                </small>
              </span>
            </div>
          );
        })}
      </div>
      {found.status === "ready" && !searching && found.q && options.length === 0 && (
        <p role="status" className="text-mute mx-3 my-1 text-[13.5px]">
          Nothing matches &ldquo;{found.q}&rdquo;. Search by name or person.
        </p>
      )}
      {found.status === "error" && !searching && (
        <p
          role="alert"
          className="text-mute mx-3 my-1 flex flex-wrap items-center gap-2 text-[13.5px]"
        >
          Couldn&apos;t search just now.
          <button
            type="button"
            onClick={() => {
              setSearching(true);
              setAttempt((n) => n + 1);
            }}
            className="text-ink font-semibold underline underline-offset-2"
          >
            Try again
          </button>
        </p>
      )}
    </div>
  );
}
