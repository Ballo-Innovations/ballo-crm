"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";

import { useSettingsHref } from "@/components/settings/use-settings-href";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  createCustomFieldAction,
  deleteCustomFieldAction,
  moveCustomFieldAction,
  updateCustomFieldAction,
} from "@/modules/customfields/actions";
import {
  CF_ENTITIES,
  CF_ENTITY_LABEL,
  CF_ENTITY_PARAM,
  CF_TYPE_LABEL,
  CF_TYPES,
  type CustomFieldsView,
  type FieldRow,
} from "@/modules/customfields/types";

const SELECT =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";
const TEXTAREA =
  "bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none";

type Errors = Record<string, string>;

/**
 * Settings, Custom fields (E18-03): an admin adds fields to leads, accounts, contacts or deals,
 * renames them, makes them required, changes choices, orders them, switches them off (hidden,
 * values kept) or deletes them (after saying how many records have a value).
 */
export function CustomFieldsTab({ view }: { view: CustomFieldsView | "error" }) {
  const router = useRouter();
  const settingsHref = useSettingsHref();
  const [adding, setAdding] = useState(false);
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the custom fields" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const { entity, fields, total, limit } = view;
  const many = CF_ENTITY_LABEL[entity].many.toLowerCase();
  const full = limit !== null && total >= limit;
  return (
    <section className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute max-w-[560px] text-sm">
          Fields your team fills in on each record, beyond the built-in ones. They show in the
          record&apos;s form and drawer, as list columns and filters, in CSV files and the API.
        </p>
        <nav aria-label="Record type" className="flex flex-wrap gap-1.5">
          {CF_ENTITIES.map((e) => (
            <Link
              key={e}
              href={settingsHref("fields", { ft: CF_ENTITY_PARAM[e] })}
              aria-current={entity === e ? "page" : undefined}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-sm font-semibold",
                entity === e ? "bg-ink text-shell" : "bg-soft hover:bg-line",
              )}
            >
              {CF_ENTITY_LABEL[e].many}
            </Link>
          ))}
        </nav>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-mute text-[13px]" data-field-usage>
          {limit === null
            ? `${total} custom ${total === 1 ? "field" : "fields"} in all.`
            : `${total} of ${limit} custom fields on your plan, across all record types.`}
        </p>
        {!adding && (
          <AppButton
            size="sm"
            icon={Plus}
            className="ml-auto"
            onClick={() => setAdding(true)}
            disabled={full}
          >
            Add a field
          </AppButton>
        )}
      </div>
      {full && !adding && (
        <p className="text-sm">
          Your plan&apos;s limit is reached. Delete a field you no longer need, or move up a plan to
          add more.
        </p>
      )}
      {adding && <AddFieldForm entity={entity} onDone={() => setAdding(false)} />}

      {fields.length === 0 ? (
        <EmptyState
          title={`No custom fields on ${many} yet`}
          text={`Add one for anything your team tracks on ${many} that the form doesn't ask for.`}
          actions={null}
        />
      ) : (
        <ul aria-label={`Custom fields on ${many}`} className="flex flex-col gap-2">
          {fields.map((f, i) => (
            <FieldItem
              key={f.id}
              field={f}
              first={i === 0}
              last={i === fields.length - 1}
              many={many}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function AddFieldForm({ entity, onDone }: { entity: FieldRow["entity"]; onDone: () => void }) {
  const router = useRouter();
  const [type, setType] = useState<string>("TEXT");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, start] = useTransition();
  return (
    <form
      aria-label="New custom field"
      className="bg-soft/60 flex flex-col rounded-2xl p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const input = { ...Object.fromEntries(new FormData(e.currentTarget)), entity };
        start(async () => {
          const res = await createCustomFieldAction(input).catch(() => null);
          if (!res?.ok) {
            setErrors(res?.error.fields ?? {});
            notify.error(res?.error.message ?? "The field wasn't added. Try again.");
            return;
          }
          notify.success("Field added");
          onDone();
          router.refresh();
        });
      }}
    >
      <div className="grid gap-x-3 sm:grid-cols-2">
        <PillField name="label" label="Name" error={errors.label} autoFocus />
        <label className="flex flex-col gap-1.5 pt-3">
          <span className="text-[13px] font-semibold">Type</span>
          <select
            name="type"
            value={type}
            onChange={(e) => setType(e.target.value)}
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
      {type === "SELECT" && <ChoicesField errors={errors} />}
      <label className="flex items-center gap-2 pt-3 text-sm">
        <input type="checkbox" name="required" className="accent-ink size-4" />
        Required when the record is saved
      </label>
      <div className="flex flex-wrap gap-2 pt-3">
        <AppButton type="submit" size="sm" loading={saving}>
          Add field
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}

function ChoicesField({ errors, defaultValue }: { errors: Errors; defaultValue?: string }) {
  return (
    <label className="flex flex-col gap-1.5 pt-3">
      <span className={cn("text-[13px] font-semibold", errors.options && "text-danger")}>
        Choices, one per line
      </span>
      <textarea
        name="options"
        rows={4}
        defaultValue={defaultValue}
        className={cn(TEXTAREA, errors.options && "border-danger")}
      />
      {errors.options && <span className="text-danger pl-1 text-xs">{errors.options}</span>}
    </label>
  );
}

function FieldItem({
  field,
  first,
  last,
  many,
}: {
  field: FieldRow;
  first: boolean;
  last: boolean;
  many: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, start] = useTransition();

  function change(input: Record<string, unknown>, done: string) {
    start(async () => {
      const res = await updateCustomFieldAction(field.id, input).catch(() => null);
      if (!res?.ok) {
        setErrors(res?.error.fields ?? {});
        notify.error(res?.error.message ?? "That change wasn't saved. Try again.");
        return;
      }
      notify.success(done);
      setEditing(false);
      router.refresh();
    });
  }

  return (
    <li
      className="bg-soft flex flex-col gap-2 rounded-2xl p-3"
      data-field={field.key}
      data-field-active={field.active}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{field.label}</span>
        <Pill>{CF_TYPE_LABEL[field.type]}</Pill>
        {field.required && <Pill strong>Required</Pill>}
        {!field.active && <Pill>Off</Pill>}
        <span className="text-mute text-xs" data-field-used>
          {field.used === 1 ? "1 record has a value" : `${field.used} records have a value`}
        </span>
        <span className="ml-auto flex gap-1">
          <button
            type="button"
            aria-label={`Move ${field.label} up`}
            disabled={first || busy}
            onClick={() =>
              start(async () => {
                await moveCustomFieldAction(field.id, "up");
                router.refresh();
              })
            }
            className="hover:bg-line grid size-9 place-items-center rounded-full disabled:opacity-30"
          >
            <ArrowUp aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            aria-label={`Move ${field.label} down`}
            disabled={last || busy}
            onClick={() =>
              start(async () => {
                await moveCustomFieldAction(field.id, "down");
                router.refresh();
              })
            }
            className="hover:bg-line grid size-9 place-items-center rounded-full disabled:opacity-30"
          >
            <ArrowDown aria-hidden className="size-4" />
          </button>
        </span>
      </div>
      {field.type === "SELECT" && !editing && (
        <p className="text-mute text-xs">Choices: {field.options.join(", ")}</p>
      )}

      {editing ? (
        <form
          aria-label={`Edit ${field.label}`}
          className="flex flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            change(
              {
                label: fd.get("label"),
                required: fd.get("required") === "on",
                ...(field.type === "SELECT" ? { options: fd.get("options") } : {}),
              },
              "Field saved",
            );
          }}
        >
          <PillField name="label" label="Name" defaultValue={field.label} error={errors.label} />
          {field.type === "SELECT" && (
            <ChoicesField errors={errors} defaultValue={field.options.join("\n")} />
          )}
          <label className="flex items-center gap-2 pt-3 text-sm">
            <input
              type="checkbox"
              name="required"
              defaultChecked={field.required}
              className="accent-ink size-4"
            />
            Required when the record is saved
          </label>
          <div className="flex flex-wrap gap-2 pt-3">
            <AppButton type="submit" size="sm" loading={busy}>
              Save field
            </AppButton>
            <AppButton
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setEditing(false)}
              disabled={busy}
            >
              Cancel
            </AppButton>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <AppButton size="sm" variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </AppButton>
          <AppButton
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={() =>
              change(
                { active: !field.active },
                field.active ? "Field switched off. Its values are kept." : "Field switched on",
              )
            }
          >
            {field.active ? "Switch off" : "Switch on"}
          </AppButton>
          <AppButton size="sm" variant="secondary" onClick={() => setDeleting(true)}>
            Delete
          </AppButton>
        </div>
      )}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        destructive
        title={`Delete ${field.label}?`}
        description={
          field.used === 0
            ? `No ${many} have a value in it. The field is removed from every form and list.`
            : `${field.used} ${field.used === 1 ? CF_ENTITY_LABEL[field.entity].one + " has" : many + " have"} a value in it, and those values are deleted with it. To hide it and keep the values, switch it off instead.`
        }
        actionLabel="Delete field"
        busyLabel="Deleting"
        busy={busy}
        onConfirm={() =>
          start(async () => {
            const res = await deleteCustomFieldAction(field.id).catch(() => null);
            setDeleting(false);
            if (!res?.ok) {
              notify.error(res?.error.message ?? "The field wasn't deleted. Try again.");
              return;
            }
            notify.success("Field deleted");
            router.refresh();
          })
        }
      />
    </li>
  );
}
