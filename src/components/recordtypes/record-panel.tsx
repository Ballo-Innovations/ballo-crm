"use client";

// E22-03: one record of the organisation's own type, as its modal shows it: what it is linked
// to, its values, and Edit and Delete for those who may.

import { useState, useTransition } from "react";
import Link from "next/link";
import { Pencil, Trash2 } from "lucide-react";

import { FieldValues } from "@/components/customfields/custom-field-values";
import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { deleteRecordAction } from "@/modules/recordtypes/actions";
import { LINK_NOUN, type RecordRow } from "@/modules/recordtypes/types";

import { RecordForm, type FormType } from "./record-form";

export function RecordPanel({
  type,
  record,
  onChanged,
  onDeleted,
  inline = false,
}: {
  type: FormType;
  record: RecordRow;
  /** Shown inside another record's page: the edit form keeps its buttons in the flow. */
  inline?: boolean;
  /** The record was saved: reload what shows it. */
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, start] = useTransition();

  if (editing) {
    return (
      <RecordForm
        type={type}
        record={record}
        pinned={!inline}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          onChanged();
        }}
      />
    );
  }

  // A person is reached through their account's page; a person on their own is that account.
  const accountHref = record.account ? `/accounts?open=${record.account.id}` : null;
  const links = [
    record.account &&
      record.account.name !== record.contact?.name && {
        label: w(LINK_NOUN.account),
        name: record.account.name,
        href: accountHref,
      },
    record.contact && {
      label: w(LINK_NOUN.contact),
      name: record.contact.name,
      href: accountHref ? `${accountHref}&section=contacts` : null,
    },
    record.opportunity && {
      label: w(LINK_NOUN.deal),
      name: record.opportunity.name,
      href: `/pipeline?open=${record.opportunity.id}`,
    },
  ].filter((l): l is { label: string; name: string; href: string | null } => !!l);
  const hasValues = type.fields.some((f) => record.values[f.key] !== undefined);

  return (
    <div className="flex flex-col gap-5" data-record={record.id}>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {links.map((l) => (
          <div key={l.label}>
            <dt className="text-mute text-xs">{l.label}</dt>
            <dd>
              {l.href ? (
                <Link href={l.href} className="font-medium underline underline-offset-2">
                  {l.name}
                </Link>
              ) : (
                l.name
              )}
            </dd>
          </div>
        ))}
        <FieldValues defs={type.fields} values={record.values} bare />
        <div>
          <dt className="text-mute text-xs">Last changed</dt>
          <dd>{fmt.date(record.updatedAt)}</dd>
        </div>
      </dl>
      {!hasValues && type.fields.length > 0 && (
        <p className="text-mute text-sm">
          {record.canEdit
            ? `Nothing filled in yet. Edit this ${type.nameOne.toLowerCase()} to add its details.`
            : "Nothing filled in yet."}
        </p>
      )}

      {record.canEdit && (
        <div className="flex flex-wrap gap-2">
          <AppButton variant="tertiary" size="sm" icon={Pencil} onClick={() => setEditing(true)}>
            {`Edit ${type.nameOne.toLowerCase()}`}
          </AppButton>
          <AppButton
            variant="destructive"
            size="sm"
            icon={Trash2}
            disabled={busy}
            onClick={() => setDeleting(true)}
          >
            Delete
          </AppButton>
        </div>
      )}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        destructive
        title={`Delete ${record.name}?`}
        description={`This ${type.nameOne.toLowerCase()} and what it holds are deleted and can't be brought back.`}
        actionLabel="Delete"
        busyLabel="Deleting"
        busy={busy}
        onConfirm={() =>
          start(async () => {
            const res = await deleteRecordAction(record.id).catch(() => null);
            setDeleting(false);
            if (!res?.ok) {
              notify.error(res?.error.message ?? "It wasn't deleted. Try again.");
              return;
            }
            notify.success(`${record.name} deleted`);
            onDeleted();
          })
        }
      />
    </div>
  );
}
