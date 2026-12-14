"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { CustomFieldType } from "@prisma/client";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { CF_TYPE_LABEL, CF_TYPES } from "@/modules/customfields/types";
import {
  archiveRecordTypeAction,
  createRecordTypeAction,
  deleteRecordTypeAction,
  moveRecordTypeAction,
  updateRecordTypeAction,
} from "@/modules/recordtypes/actions";
import { typeHref } from "@/modules/recordtypes/service";
import {
  FIELDS_MAX,
  LINK_KEYS,
  LINK_NOUN,
  type LinkKey,
  type RecordTypeSettings,
} from "@/modules/recordtypes/types";

const SELECT =
  "bg-card focus:border-ink h-[50px] w-full rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none disabled:opacity-60";
const TEXTAREA =
  "bg-card focus:border-ink rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none";

type Errors = Record<string, string>;
type TypeRow = RecordTypeSettings["types"][number];

/** One field as the form holds it; `key` is set for a field the type already has. */
type Draft = {
  id: number;
  key?: string;
  label: string;
  type: CustomFieldType;
  options: string;
  required: boolean;
};

let nextDraftId = 1;
const blankDraft = (): Draft => ({
  id: nextDraftId++,
  label: "",
  type: "TEXT",
  options: "",
  required: false,
});

export function RecordTypesLoading() {
  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      <LoaderPill label="Loading record types" />
      <GhostRows count={3} />
    </section>
  );
}

/**
 * Settings, Record types (E22-02): an admin defines the organisation's own kinds of record
 * (Policy, Property, Plot), what each links to and its fields, orders them in the menu,
 * archives one (hidden, records kept) or deletes an empty one.
 */
export function RecordTypesTab({ view }: { view: RecordTypeSettings | "error" }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the record types" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const { types, limit } = view;
  const full = limit !== null && types.length >= limit;
  const active = types.filter((t) => !t.archived);
  const addButton = (
    <AppButton size="sm" icon={Plus} onClick={() => setAdding(true)} disabled={full}>
      Add a record type
    </AppButton>
  );
  return (
    <section className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-mute max-w-[600px] text-sm">
          Kinds of record that are particular to your work, such as policies, properties, plots or
          shipments. Each gets its own page in the menu, its own fields, and can be linked to the
          records you already keep.
        </p>
        {!adding && types.length > 0 && addButton}
      </div>
      {limit !== null && (
        <p className="text-mute text-[13px]" data-type-usage>
          {`${types.length} of ${limit} record types on your plan.`}
          {full && !adding && " Delete one you no longer need, or move up a plan to add more."}
        </p>
      )}

      {adding && <TypeForm onDone={() => setAdding(false)} />}

      {types.length === 0 && !adding ? (
        <EmptyState
          title="No record types of your own yet"
          text="Add one for anything your team keeps track of that isn't a built-in record."
          actions={addButton}
        />
      ) : (
        <ul aria-label="Record types" className="flex flex-col gap-2">
          {types.map((t) => {
            const i = active.findIndex((a) => a.id === t.id);
            return <TypeItem key={t.id} type={t} first={i === 0} last={i === active.length - 1} />;
          })}
        </ul>
      )}
    </section>
  );
}

function TypeItem({ type, first, last }: { type: TypeRow; first: boolean; last: boolean }) {
  const router = useRouter();
  const w = useWord();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, start] = useTransition();

  function act(
    work: () => Promise<{ ok: boolean; error?: { message: string } } | null>,
    done: string,
  ) {
    start(async () => {
      const res = await work().catch(() => null);
      if (!res?.ok) {
        notify.error(res?.error?.message ?? "That change wasn't saved. Try again.");
        return;
      }
      notify.success(done);
      router.refresh();
    });
  }

  const count = type.records === 1 ? "1 record" : `${type.records} records`;
  return (
    <li
      className="bg-soft flex flex-col gap-2 rounded-2xl p-3"
      data-record-type={type.key}
      data-archived={type.archived}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{type.nameMany}</span>
        {type.archived && <Pill>Archived</Pill>}
        <span className="text-mute text-xs">{count}</span>
        {!type.archived && (
          <span className="ml-auto flex gap-1">
            <button
              type="button"
              aria-label={`Move ${type.nameMany} up`}
              disabled={first || busy}
              onClick={() => act(() => moveRecordTypeAction(type.id, "up"), "Order saved")}
              className="hover:bg-line grid size-9 place-items-center rounded-full disabled:opacity-30"
            >
              <ArrowUp aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              aria-label={`Move ${type.nameMany} down`}
              disabled={last || busy}
              onClick={() => act(() => moveRecordTypeAction(type.id, "down"), "Order saved")}
              className="hover:bg-line grid size-9 place-items-center rounded-full disabled:opacity-30"
            >
              <ArrowDown aria-hidden className="size-4" />
            </button>
          </span>
        )}
      </div>
      {!editing && (
        <p className="text-mute text-xs">
          {type.fields.length === 0
            ? "A name only, no fields of its own yet."
            : `Fields: ${type.fields.map((f) => f.label).join(", ")}.`}
          {type.links.length > 0 &&
            ` Links to ${type.links.map((l) => w(LINK_NOUN[l], { plural: true, lower: true })).join(", ")}.`}
        </p>
      )}

      {editing ? (
        <TypeForm type={type} onDone={() => setEditing(false)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {!type.archived && (
            <Link
              href={typeHref(type.key)}
              className="border-ink hover:bg-soft inline-flex h-[34px] items-center rounded-full border-[1.5px] px-3.5 text-[13px] font-semibold"
            >
              Open
            </Link>
          )}
          <AppButton size="sm" variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </AppButton>
          <AppButton
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={() =>
              act(
                () => archiveRecordTypeAction(type.id, !type.archived),
                type.archived
                  ? `${type.nameMany} is back in the menu`
                  : `${type.nameMany} archived. Its records are kept.`,
              )
            }
          >
            {type.archived ? "Restore" : "Archive"}
          </AppButton>
          <AppButton size="sm" variant="secondary" onClick={() => setDeleting(true)}>
            Delete
          </AppButton>
        </div>
      )}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        destructive={type.records === 0}
        title={
          type.records === 0 ? `Delete ${type.nameMany}?` : `${type.nameMany} still holds records`
        }
        description={
          type.records === 0
            ? "It holds no records. The type and its page are removed."
            : `It holds ${count}, so it can't be deleted. Archive it to take it out of the menu and keep them, or delete the records first.`
        }
        actionLabel={type.records === 0 ? "Delete record type" : "Archive instead"}
        busyLabel={type.records === 0 ? "Deleting" : "Archiving"}
        busy={busy}
        onConfirm={() => {
          setDeleting(false);
          if (type.records === 0) {
            act(() => deleteRecordTypeAction(type.id), `${type.nameMany} deleted`);
          } else if (!type.archived) {
            act(
              () => archiveRecordTypeAction(type.id, true),
              `${type.nameMany} archived. Its records are kept.`,
            );
          }
        }}
      />
    </li>
  );
}

function TypeForm({ type, onDone }: { type?: TypeRow; onDone: () => void }) {
  const router = useRouter();
  const w = useWord();
  const [links, setLinks] = useState<LinkKey[]>(type?.links ?? ["account"]);
  const [fields, setFields] = useState<Draft[]>(
    () =>
      type?.fields.map((f) => ({
        id: nextDraftId++,
        key: f.key,
        label: f.label,
        type: f.type,
        options: f.options.join("\n"),
        required: f.required,
      })) ?? [],
  );
  const [errors, setErrors] = useState<Errors>({});
  const [confirmRemoved, setConfirmRemoved] = useState<FormData | null>(null);
  const [saving, start] = useTransition();

  const removed = (type?.fields ?? []).filter((f) => !fields.some((d) => d.key === f.key));
  const patch = (id: number, change: Partial<Draft>) =>
    setFields((all) => all.map((f) => (f.id === id ? { ...f, ...change } : f)));
  const move = (i: number, by: number) =>
    setFields((all) => {
      const next = [...all];
      const j = i + by;
      if (j < 0 || j >= next.length) return all;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  function save(form: FormData) {
    const input = {
      nameOne: String(form.get("nameOne") ?? ""),
      nameMany: String(form.get("nameMany") ?? ""),
      links,
      fields: fields.map(({ key, label, type: t, options, required }) => ({
        ...(key ? { key } : {}),
        label,
        type: t,
        options,
        required,
      })),
    };
    start(async () => {
      const res = await (
        type ? updateRecordTypeAction(type.id, input) : createRecordTypeAction(input)
      ).catch(() => null);
      if (!res?.ok) {
        setErrors(res?.error.fields ?? {});
        notify.error(
          res?.error.fields
            ? "Fix the highlighted fields"
            : (res?.error.message ?? "The record type wasn't saved. Try again."),
        );
        return;
      }
      notify.success(type ? "Record type saved" : `${input.nameMany} added to the menu`);
      onDone();
      router.refresh();
    });
  }

  return (
    <form
      aria-label={type ? `Edit ${type.nameMany}` : "New record type"}
      className={cn("flex flex-col", !type && "bg-soft/60 rounded-2xl p-3")}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        if (removed.length && type && type.records > 0) setConfirmRemoved(form);
        else save(form);
      }}
    >
      <div className="grid gap-x-3 sm:grid-cols-2">
        <PillField
          name="nameOne"
          label="Name for one, for example Policy"
          defaultValue={type?.nameOne}
          error={errors.nameOne}
          autoFocus
        />
        <PillField
          name="nameMany"
          label="Name for many, for example Policies"
          defaultValue={type?.nameMany}
          error={errors.nameMany}
        />
      </div>

      <fieldset className="pt-4">
        <legend className="text-[13px] font-semibold">Can be linked to</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2">
          {LINK_KEYS.map((l) => (
            <label key={l} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-ink size-4"
                checked={links.includes(l)}
                onChange={(e) =>
                  setLinks((all) => (e.target.checked ? [...all, l] : all.filter((x) => x !== l)))
                }
              />
              {w(LINK_NOUN[l], { plural: true })}
            </label>
          ))}
        </div>
        <p className="text-mute pt-1.5 text-xs">
          A linked record shows on that record&apos;s own page, and can be added from there.
        </p>
      </fieldset>

      <div className="flex flex-col gap-2 pt-4">
        <span className="text-[13px] font-semibold">Fields</span>
        <p className="text-mute text-xs">
          Every record has a name. Add what else you keep on each one. The first three show as
          columns in the list.
        </p>
        {fields.map((f, i) => {
          const at = `fields.${i}`;
          return (
            <div
              key={f.id}
              className="bg-line/50 flex flex-col rounded-2xl p-3"
              data-field-draft={f.key ?? "new"}
            >
              <div className="grid items-end gap-x-3 sm:grid-cols-[1fr_200px]">
                <PillField
                  label="Field name"
                  value={f.label}
                  onChange={(e) => patch(f.id, { label: e.target.value })}
                  error={errors[`${at}.label`]}
                  className="[&>div]:bg-card"
                />
                <label className="flex flex-col gap-1.5 pt-3">
                  <span className="text-[13px] font-semibold">Type</span>
                  <select
                    aria-label={`Type of ${f.label || "the field"}`}
                    value={f.type}
                    // A field's type is fixed once it exists: its values were checked against it.
                    disabled={!!f.key}
                    onChange={(e) => patch(f.id, { type: e.target.value as CustomFieldType })}
                    className={SELECT}
                  >
                    {CF_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {CF_TYPE_LABEL[t]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {errors[`${at}.type`] && (
                <span className="text-danger pt-1 pl-1 text-xs">{errors[`${at}.type`]}</span>
              )}
              {f.type === "SELECT" && (
                <label className="flex flex-col gap-1.5 pt-3">
                  <span
                    className={cn(
                      "text-[13px] font-semibold",
                      errors[`${at}.options`] && "text-danger",
                    )}
                  >
                    Choices, one per line
                  </span>
                  <textarea
                    rows={3}
                    value={f.options}
                    onChange={(e) => patch(f.id, { options: e.target.value })}
                    className={cn(TEXTAREA, errors[`${at}.options`] && "border-danger")}
                  />
                  {errors[`${at}.options`] && (
                    <span className="text-danger pl-1 text-xs">{errors[`${at}.options`]}</span>
                  )}
                </label>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-ink size-4"
                    checked={f.required}
                    onChange={(e) => patch(f.id, { required: e.target.checked })}
                  />
                  Required
                </label>
                <span className="ml-auto flex gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${f.label || "field"} up`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    className="hover:bg-line grid size-9 place-items-center rounded-full disabled:opacity-30"
                  >
                    <ArrowUp aria-hidden className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${f.label || "field"} down`}
                    disabled={i === fields.length - 1}
                    onClick={() => move(i, 1)}
                    className="hover:bg-line grid size-9 place-items-center rounded-full disabled:opacity-30"
                  >
                    <ArrowDown aria-hidden className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${f.label || "field"}`}
                    onClick={() => setFields((all) => all.filter((x) => x.id !== f.id))}
                    className="hover:bg-line grid size-9 place-items-center rounded-full"
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </button>
                </span>
              </div>
            </div>
          );
        })}
        {errors.fields && <span className="text-danger pl-1 text-xs">{errors.fields}</span>}
        <div>
          <AppButton
            type="button"
            size="sm"
            variant="secondary"
            icon={Plus}
            disabled={fields.length >= FIELDS_MAX}
            onClick={() => setFields((all) => [...all, blankDraft()])}
          >
            Add a field
          </AppButton>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 pt-4">
        <AppButton type="submit" size="sm" loading={saving}>
          {type ? "Save record type" : "Add record type"}
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
      </div>

      <ConfirmDialog
        open={confirmRemoved !== null}
        onOpenChange={(open) => !open && setConfirmRemoved(null)}
        destructive
        title={
          removed.length === 1 ? `Remove ${removed[0]?.label}?` : `Remove ${removed.length} fields?`
        }
        description={`${removed.map((f) => f.label).join(", ")}: what your ${type?.records === 1 ? "1 record holds" : `${type?.records ?? 0} records hold`} in ${removed.length === 1 ? "it" : "them"} is deleted and can't be brought back.`}
        actionLabel="Remove and save"
        busyLabel="Saving"
        busy={saving}
        onConfirm={() => {
          const form = confirmRemoved;
          setConfirmRemoved(null);
          if (form) save(form);
        }}
      />
    </form>
  );
}
