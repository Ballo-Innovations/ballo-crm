"use client";

import { ArrowDown, ArrowUp, Info, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";

import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";
import { isOpenStage } from "@/modules/pipeline/service";
import {
  MAX_OPEN_STAGES,
  MAX_STAGE_NAME,
  MIN_OPEN_STAGES,
  type StageField,
  type StageKey,
  type StageRow,
  WON_STAGE,
} from "@/modules/pipeline/types";

const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors aria-invalid:border-danger";

const iconButton =
  "bg-card text-ink hover:bg-line inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-35";

/** Messages by row and field, e.g. `"2.name"` (see `stageFieldErrors`). */
export type StageErrors = Record<string, string>;

/**
 * One row of the editor: a stage as it is sent to the server, plus an id that only the screen
 * uses to keep track of the row while it moves (the server ignores it).
 */
export type EditorStage = StageRow & { uid: string };

let nextUid = 0;
/** Rows for the editor, from the stages the server sent. */
export function toEditorStages(stages: readonly StageRow[]): EditorStage[] {
  return stages.map((s) => ({ ...s, uid: s.stage ?? `new-${nextUid++}` }));
}

/**
 * The messages still worth showing after a change. A message stays until its own field
 * changes; once rows move, are added or removed, the row numbers they name no longer match, so
 * all of them go (the next save checks everything again).
 */
export function errorsAfterChange(
  errors: StageErrors,
  before: readonly EditorStage[],
  after: readonly EditorStage[],
  touched: readonly { uid: string; fields: readonly StageField[] }[],
): StageErrors {
  const sameRows =
    before.length === after.length && before.every((s, i) => s.uid === after[i]!.uid);
  if (!sameRows) return {};
  const gone = new Set(
    touched.flatMap(({ uid, fields }) => {
      const i = before.findIndex((s) => s.uid === uid);
      return fields.map((f) => `${i}.${f}`);
    }),
  );
  return Object.fromEntries(Object.entries(errors).filter(([k]) => !gone.has(k)));
}

/**
 * An organisation's pipeline as it sets it (E12-17): its open stages in order, each with a name
 * and a win probability, which it can move, remove and add to; then won and lost, whose names
 * only are its to choose. Onboarding and Settings, Pipeline stages both edit with this, so the
 * two screens cannot drift apart (ADR-005, E12-18).
 *
 * A rule's message shows under the field it is about. A stage that holds deals cannot be
 * removed: its remove button is locked and the row says why.
 */
export function StageEditor({
  stages,
  onChange,
  errors = {},
  deals = {},
  disabled,
}: {
  stages: EditorStage[];
  /** The whole list after a change, and the rows whose messages should go (by uid). */
  onChange: (stages: EditorStage[], touched: { uid: string; fields: StageField[] }[]) => void;
  errors?: StageErrors;
  /** Deals held per stage key; leave out where there cannot be any yet (onboarding). */
  deals?: Partial<Record<StageKey, number>>;
  disabled?: boolean;
}) {
  const list = useRef<HTMLUListElement>(null);
  const focusUid = useRef<string | null>(null);
  const open = stages.filter((s) => isOpenStage(s.stage ?? ""));
  const closed = stages.filter((s) => !isOpenStage(s.stage ?? ""));

  useEffect(() => {
    if (!focusUid.current) return;
    list.current?.querySelector<HTMLElement>(`[data-uid="${focusUid.current}"] input`)?.focus();
    focusUid.current = null;
  });

  const commit = (nextOpen: EditorStage[], touched: { uid: string; fields: StageField[] }[]) =>
    onChange([...nextOpen, ...closed], touched);

  const edit = (uid: string, patch: Partial<StageRow>) => {
    onChange(
      stages.map((s) => (s.uid === uid ? { ...s, ...patch } : s)),
      [{ uid, fields: Object.keys(patch) as StageField[] }],
    );
  };

  const move = (i: number, dir: -1 | 1) => {
    const next = [...open];
    [next[i], next[i + dir]] = [next[i + dir]!, next[i]!];
    // Order rules (probabilities going up) are checked again on save; clear the old messages.
    commit(
      next,
      next.map((s) => ({ uid: s.uid, fields: ["probability"] })),
    );
  };

  const remove = (uid: string) =>
    commit(
      open.filter((s) => s.uid !== uid),
      open.map((s) => ({ uid: s.uid, fields: ["name", "probability"] })),
    );

  const add = () => {
    const last = open[open.length - 1];
    const row: EditorStage = {
      uid: `new-${nextUid++}`,
      stage: null,
      name: "",
      probability: last && !Number.isNaN(last.probability) ? last.probability : 0.5,
    };
    focusUid.current = row.uid;
    commit([...open, row], []);
  };

  const rowFor = (s: EditorStage) => {
    const index = stages.indexOf(s);
    const isOpen = open.includes(s);
    const at = open.indexOf(s);
    const label = s.name.trim() || (s.stage ? "this" : "the new");
    const held = s.stage ? (deals[s.stage] ?? 0) : 0;
    const id = (part: string) => `stage-${s.uid}-${part}`;
    const error = (field: StageField) => errors[`${index}.${field}`];
    const notes = (["name", "probability"] as const).filter((f) => error(f));
    return (
      <li
        key={s.uid}
        data-uid={s.uid}
        data-testid={`stage-${s.stage ?? s.uid}`}
        className="bg-main grid grid-cols-[1fr_auto] items-center gap-2.5 rounded-[22px] p-3 md:grid-cols-[1fr_auto_auto]"
      >
        <input
          aria-label={
            isOpen
              ? `Name of open stage ${at + 1}`
              : s.stage === WON_STAGE
                ? "Name of the won stage"
                : "Name of the lost stage"
          }
          aria-invalid={error("name") ? true : undefined}
          aria-describedby={error("name") ? id("name-error") : undefined}
          value={s.name}
          maxLength={MAX_STAGE_NAME}
          placeholder={isOpen ? "Stage name" : undefined}
          disabled={disabled}
          onChange={(e) => edit(s.uid, { name: e.target.value })}
          className={cn(fieldClass, "col-span-2 md:col-span-1")}
        />
        {isOpen ? (
          <label className="text-mute flex items-center gap-2 text-sm">
            <input
              aria-label={`Win probability of ${s.name.trim() || `open stage ${at + 1}`}, percent`}
              aria-invalid={error("probability") ? true : undefined}
              aria-describedby={error("probability") ? id("probability-error") : undefined}
              type="number"
              inputMode="numeric"
              min={1}
              max={99}
              disabled={disabled}
              value={Number.isNaN(s.probability) ? "" : Math.round(s.probability * 100)}
              onChange={(e) =>
                edit(s.uid, {
                  probability: e.target.value === "" ? NaN : Number(e.target.value) / 100,
                })
              }
              className={cn(fieldClass, "w-[84px] text-right tabular-nums")}
            />
            % win
          </label>
        ) : (
          <span className="text-mute text-sm">
            {s.stage === WON_STAGE ? "100% (won)" : "0% (lost)"}
          </span>
        )}
        {isOpen ? (
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              className={iconButton}
              aria-label={`Move ${label} stage up`}
              disabled={disabled || at === 0}
              onClick={() => move(at, -1)}
            >
              <ArrowUp aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              className={iconButton}
              aria-label={`Move ${label} stage down`}
              disabled={disabled || at === open.length - 1}
              onClick={() => move(at, 1)}
            >
              <ArrowDown aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              className={iconButton}
              aria-label={`Remove ${label} stage`}
              aria-describedby={held > 0 ? id("locked") : undefined}
              disabled={disabled || held > 0 || open.length <= MIN_OPEN_STAGES}
              title={
                held > 0
                  ? undefined
                  : open.length <= MIN_OPEN_STAGES
                    ? `Keep at least ${MIN_OPEN_STAGES} open stages.`
                    : undefined
              }
              onClick={() => remove(s.uid)}
            >
              <Trash2 aria-hidden className="size-4" />
            </button>
          </div>
        ) : (
          <span className="hidden md:block" />
        )}
        {notes.map((field) => (
          <p
            key={field}
            id={id(`${field}-error`)}
            data-testid={`stage-${s.stage ?? s.uid}-${field}-error`}
            className="text-danger col-span-full flex items-start gap-1.5 px-2 text-[13px] font-medium"
          >
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {error(field)}
          </p>
        ))}
        {isOpen && held > 0 && (
          <p
            id={id("locked")}
            data-testid={`stage-${s.stage}-locked`}
            className="text-mute col-span-full flex items-start gap-1.5 px-2 text-[13px]"
          >
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {held === 1
              ? "Holds 1 deal, so it cannot be removed. Move the deal to another stage first."
              : `Holds ${held} deals, so it cannot be removed. Move them to another stage first.`}
          </p>
        )}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-2.5">
      <ul ref={list} aria-label="Open stages, in order" className="flex flex-col gap-2.5">
        {open.map(rowFor)}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <AppButton
          variant="tertiary"
          size="sm"
          icon={Plus}
          onClick={add}
          disabled={disabled || open.length >= MAX_OPEN_STAGES}
        >
          Add a stage
        </AppButton>
        <span className="text-mute text-[13px]">
          {open.length >= MAX_OPEN_STAGES
            ? `That is the most: ${MAX_OPEN_STAGES} open stages.`
            : `${open.length} of up to ${MAX_OPEN_STAGES} open stages.`}
        </span>
      </div>
      <ul aria-label="Closed stages" className="mt-1 flex flex-col gap-2.5">
        {closed.map(rowFor)}
      </ul>
    </div>
  );
}
