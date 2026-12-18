"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlarmClock, ArrowUpRight, Check, Kanban, Pencil, Trash2, Undo2 } from "lucide-react";
import { TaskKind } from "@prisma/client";

import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { LoaderPill } from "@/components/shared/page-states";
import { GradeBadge, Pill } from "@/components/shared/pills";
import {
  DueChip,
  KindIcon,
  ReachLink,
  SourceChip,
  SUBJECT_ICON,
  timed,
} from "@/components/tasks/task-bits";
import { TaskMenu } from "@/components/tasks/task-menu";
import { getTaskDetailAction } from "@/modules/tasks/actions";
import { displayNote, dueChip, reachFor, whenLabel } from "@/modules/tasks/service";
import {
  SUBJECT_WORD,
  TASK_KIND_LABEL,
  type TaskDetail,
  type TaskView,
} from "@/modules/tasks/types";

import { moveEntries } from "./task-controls";
import type { TaskActions } from "./use-task-actions";

type Loaded = { id: string; detail: TaskDetail | null; failed: "missing" | "error" | null };

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * One task, opened from its row or card (`?open=<id>`): what and when, who added it, the record
 * it is for with the person to reach and one tap to call, email, message or join, the note, and
 * what happened to it. Done, edit, snooze and delete are at the bottom.
 */
export function TaskDetailModal({
  openId,
  listed,
  version,
  now,
  timeZone,
  canAssign,
  actions,
  onEdit,
  onClose,
}: {
  openId: string | null;
  /** The task as the page has it, when it is in the list. */
  listed: TaskView | null;
  /** Changes when the server's copy of the task changes, so the history reloads. */
  version: string;
  now: Date;
  timeZone: string;
  canAssign: boolean;
  actions: TaskActions;
  onEdit: (task: TaskView, focus?: "title" | "date" | "owner") => void;
  onClose: () => void;
}) {
  const word = useWord();
  const fmt = useFormat();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!openId) return;
    let live = true;
    getTaskDetailAction(openId)
      .then((res) => {
        if (!live) return;
        setLoaded(
          res.ok
            ? { id: openId, detail: res.data, failed: null }
            : {
                id: openId,
                detail: null,
                failed: res.error.code === "NOT_FOUND" ? "missing" : "error",
              },
        );
      })
      .catch(() => {
        if (live) setLoaded({ id: openId, detail: null, failed: "error" });
      });
    return () => {
      live = false;
    };
  }, [openId, version, attempt]);

  const current = loaded && loaded.id === openId ? loaded : null;
  const task = openId ? (listed ?? current?.detail?.task ?? null) : null;
  const detail = current?.detail ?? null;
  const done = !!task?.doneAt;

  const footer =
    task && task.canChange ? (
      <div className="flex w-full flex-wrap items-center gap-2">
        <AppButton
          variant="ghost"
          size="sm"
          icon={Trash2}
          className="text-danger"
          onClick={() => {
            onClose();
            actions.remove(task);
          }}
        >
          Delete
        </AppButton>
        {!done && (
          <>
            <AppButton variant="tertiary" size="sm" icon={Pencil} onClick={() => onEdit(task)}>
              Edit
            </AppButton>
            <TaskMenu
              label="Move to"
              side="top"
              align="start"
              entries={moveEntries(
                task,
                now,
                timeZone,
                (at) => {
                  onClose();
                  actions.move([task], () => at);
                },
                () => onEdit(task, "date"),
              )}
              trigger={
                <AppButton variant="tertiary" size="sm" icon={AlarmClock}>
                  Snooze
                </AppButton>
              }
            />
          </>
        )}
        <AppButton
          icon={done ? Undo2 : Check}
          onClick={() => actions.toggle(task)}
          className="ml-auto max-[720px]:order-9 max-[720px]:ml-0 max-[720px]:w-full"
        >
          {done ? "Reopen" : "Mark done"}
        </AppButton>
      </div>
    ) : undefined;

  return (
    <DockedDrawer
      open={!!openId}
      onClose={onClose}
      record={false}
      title={task?.title ?? "Task"}
      subtitle={
        task
          ? `${TASK_KIND_LABEL[task.kind]} · ${
              task.doneAt
                ? `Done ${whenLabel(task.doneAt, now, timeZone)}`
                : `Due ${whenLabel(task.dueAt, now, timeZone)}`
            }`
          : undefined
      }
      avatar={task ? <KindIcon kind={task.kind} size="lg" /> : undefined}
      footer={footer}
    >
      {!openId ? null : !task ? (
        current?.failed ? (
          <div role="alert" className="flex flex-col items-start gap-3 py-4">
            <p className="text-[15px] font-semibold">
              {current.failed === "missing"
                ? "This task isn't available"
                : "Couldn't load this task"}
            </p>
            <p className="text-mute text-sm">
              {current.failed === "missing"
                ? "It may have been deleted, or it is on a record you can't open."
                : "Your data is safe. This is usually a dropped connection, so try again in a moment."}
            </p>
            {current.failed === "error" ? (
              <AppButton onClick={() => setAttempt((n) => n + 1)}>Try again</AppButton>
            ) : (
              <AppButton variant="secondary" onClick={onClose}>
                Close
              </AppButton>
            )}
          </div>
        ) : (
          <div className="grid place-items-center py-10">
            <LoaderPill label="Loading the task" />
          </div>
        )
      ) : (
        <TaskBody
          task={task}
          detail={detail}
          noun={word(SUBJECT_WORD[task.subject.type])}
          contactWord={word("contact")}
          now={now}
          timeZone={timeZone}
          canGive={canAssign && task.canChange && !done}
          onGive={() => onEdit(task, "owner")}
          relative={fmt.relative}
          money={fmt.valueCompact}
        />
      )}
    </DockedDrawer>
  );
}

function TaskBody({
  task,
  detail,
  noun,
  contactWord,
  now,
  timeZone,
  canGive,
  onGive,
  relative,
  money,
}: {
  task: TaskView;
  detail: TaskDetail | null;
  noun: string;
  contactWord: string;
  now: Date;
  timeZone: string;
  canGive: boolean;
  onGive: () => void;
  relative: (at: string) => string;
  money: (minor: number) => string;
}) {
  const done = !!task.doneAt;
  const chip = dueChip(timed(task), now, timeZone);
  const SubjectIcon = SUBJECT_ICON[task.subject.type];
  const record = detail?.record ?? null;
  const person = task.person;
  const note = displayNote(task.note);
  // Every way to reach the person, not only the task's own kind.
  const reaches = done
    ? []
    : [TaskKind.CALL, TaskKind.MESSAGE, TaskKind.EMAIL, TaskKind.MEETING]
        .map((kind) => reachFor({ ...task, kind }))
        .filter((r) => r !== null);
  const reachLabel = {
    call: "Call",
    whatsapp: "WhatsApp",
    email: "Email",
    join: "Join the video call",
  };
  const owner = (
    <>
      <span aria-hidden className="contents">
        <EntityAvatar name={task.owner.name} size={24} className="-ml-1.5 size-5" />
      </span>
      {task.owner.name}
    </>
  );

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <DueChip {...chip} />
        <SourceChip task={task} />
        {canGive ? (
          <button
            type="button"
            onClick={onGive}
            aria-label={`Owner: ${task.owner.name}. Give it to someone else`}
            className="bg-card hover:bg-soft inline-flex h-[26px] items-center gap-[5px] rounded-full px-2.5 text-[12.5px] font-medium shadow-[inset_0_0_0_1px_var(--line)]"
          >
            {owner}
          </button>
        ) : (
          <span className="bg-card inline-flex h-[26px] items-center gap-[5px] rounded-full px-2.5 text-[12.5px] font-medium shadow-[inset_0_0_0_1px_var(--line)]">
            <span className="sr-only">Owner: </span>
            {owner}
          </span>
        )}
      </div>

      <section
        aria-label={`${noun}: ${task.subject.label}`}
        className="bg-soft rounded-[20px] px-4 pt-3.5 pb-4"
      >
        <div className="flex items-center gap-3">
          <EntityAvatar name={task.subject.label} size={40} className="bg-card" />
          <span className="min-w-0 flex-1">
            <small className="text-mute inline-flex items-center gap-[5px] text-[12.5px]">
              <SubjectIcon aria-hidden className="size-[13px]" />
              {noun}
            </small>
            <b className="block text-[15.5px] font-semibold break-words">{task.subject.label}</b>
          </span>
          <Link
            href={task.subject.href}
            className="bg-card hover:bg-line inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors"
          >
            <ArrowUpRight aria-hidden className="size-4" />
            Open
          </Link>
        </div>
        {record && (record.status || record.amount !== null || record.grade || record.info) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {record.status && (
              <Pill className="bg-card inline-flex items-center gap-1">
                {task.subject.type === "opportunity" && <Kanban aria-hidden className="size-3.5" />}
                {record.status}
              </Pill>
            )}
            {record.amount !== null && (
              <Pill className="bg-card tabular-nums">{money(record.amount)}</Pill>
            )}
            {record.grade && (
              <GradeBadge grade={record.grade.grade} score={record.grade.score ?? undefined} />
            )}
            {record.info && <Pill className="bg-card">{record.info}</Pill>}
          </div>
        )}
        {(person || record?.lastActivity) && (
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13.5px]">
            {person && (
              <>
                <dt className="text-mute">{contactWord}</dt>
                <dd className="break-words">
                  {person.name}
                  {person.role ? `, ${person.role}` : ""}
                </dd>
              </>
            )}
            {person?.phone && (
              <>
                <dt className="text-mute">Phone</dt>
                <dd className="tabular-nums">{person.phone}</dd>
              </>
            )}
            {person?.email && (
              <>
                <dt className="text-mute">Email</dt>
                <dd className="break-words">{person.email}</dd>
              </>
            )}
            {record?.lastActivity && (
              <>
                <dt className="text-mute">Last activity</dt>
                <dd className="break-words">
                  {record.lastActivity.title}, {relative(record.lastActivity.at)}
                </dd>
              </>
            )}
          </dl>
        )}
        {reaches.length > 0 && (
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {reaches.map((r) => (
              <ReachLink key={r.kind} reach={r} labelled={reachLabel[r.kind]} />
            ))}
          </div>
        )}
      </section>

      {note && (
        <section>
          <h3 className="mb-2 text-[14px] font-semibold">Note</h3>
          <p className="bg-soft rounded-2xl px-3.5 py-3 text-[14px] leading-normal break-words whitespace-pre-line">
            {note}
          </p>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-[14px] font-semibold">History</h3>
        {detail ? (
          <ol className="flex flex-col">
            {detail.history.map((h, i) => (
              <li key={i} className="relative pb-3 pl-[22px] text-[13.5px] last:pb-0">
                <span
                  aria-hidden
                  className="bg-ink absolute top-[5px] left-1 size-[9px] rounded-full"
                />
                {i < detail.history.length - 1 && (
                  <span
                    aria-hidden
                    className="bg-bar2 absolute top-[17px] bottom-0.5 left-2 w-[1.5px]"
                  />
                )}
                <b className="block font-semibold">{h.label}</b>
                <small className="text-mute block text-[12.5px]">
                  {capital(whenLabel(h.at, now, timeZone))}
                </small>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-mute text-[13.5px]">Loading what happened to it…</p>
        )}
      </section>
    </>
  );
}
