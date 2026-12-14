"use client";

// E22-03: add or change a record of one of the organisation's own types: its name, what it is
// linked to, and the type's fields.

import { useRef, useState, useTransition } from "react";

import { FieldInputs } from "@/components/customfields/custom-field-inputs";
import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { PillField } from "@/components/shared/pill-field";
import { createRecordAction, updateRecordAction } from "@/modules/recordtypes/actions";
import {
  LINK_NOUN,
  type LinkKey,
  type LinkRef,
  type RecordField,
  type RecordRow,
  type RecordTypeNav,
} from "@/modules/recordtypes/types";

import { LinkPicker } from "./link-picker";

const FIX_TOAST = "record-form-errors";

const LINK_FIELD: Record<LinkKey, "accountId" | "contactId" | "opportunityId"> = {
  account: "accountId",
  contact: "contactId",
  deal: "opportunityId",
};

const linkOf = (record: RecordRow | undefined, link: LinkKey): LinkRef | null =>
  (link === "account"
    ? record?.account
    : link === "contact"
      ? record?.contact
      : record?.opportunity) ?? null;

export type FormType = RecordTypeNav & { links: readonly LinkKey[]; fields: RecordField[] };

export function RecordForm({
  type,
  record,
  preset,
  onSaved,
  onCancel,
  pinned = true,
}: {
  type: FormType;
  /** The record being changed; absent for a new one. */
  record?: RecordRow;
  /** Opened from an account, person or deal: the new record is linked to it. */
  preset?: { link: LinkKey; ref: LinkRef };
  onSaved: (id: string) => void;
  onCancel: () => void;
  /** Pin Save to the bottom of the modal (the record's own form); off inside another record's page. */
  pinned?: boolean;
}) {
  const w = useWord();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const one = type.nameOne.toLowerCase();
  // A link the record already has is shown even if the type stopped offering it.
  const links = (["account", "contact", "deal"] as const).filter(
    (l) => type.links.includes(l) || linkOf(record, l) || preset?.link === l,
  );

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]),
    );
    start(async () => {
      const res = await (
        record ? updateRecordAction(record.id, input) : createRecordAction(type.key, input)
      ).catch(() => null);
      if (res?.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(record ? `${input.name} saved` : `${input.name} added`);
        onSaved(res.data.id);
        return;
      }
      const fields = res?.error.fields;
      setErrors(fields ?? {});
      if (fields) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res?.error.message ?? `The ${one} wasn't saved. Try again.`);
      }
    });
  }

  const actions = (
    <>
      <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
        Cancel
      </AppButton>
      <AppButton type="submit" loading={saving}>
        {`Save ${one}`}
      </AppButton>
    </>
  );

  return (
    <form
      ref={form}
      aria-label={record ? `Edit ${record.name}` : `New ${one}`}
      onSubmit={submit}
      onChange={(e) => {
        const name = e.target instanceof HTMLElement ? e.target.getAttribute("name") : null;
        if (name && errors[name]) {
          setErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== name)));
        }
      }}
      noValidate
      className="flex flex-col gap-1"
    >
      <PillField
        name="name"
        label={`${type.nameOne} name or number`}
        defaultValue={record?.name}
        error={errors.name}
        autoFocus
      />
      {links.map((l) => {
        const fixed = preset?.link === l && !record;
        return (
          <LinkPicker
            key={l}
            link={l}
            name={LINK_FIELD[l]}
            label={w(LINK_NOUN[l])}
            initial={fixed ? preset.ref : linkOf(record, l)}
            error={errors[LINK_FIELD[l]]}
            locked={fixed}
          />
        );
      })}
      <FieldInputs defs={type.fields} values={record?.values} errors={errors} />
      {pinned ? (
        <DrawerActions>{actions}</DrawerActions>
      ) : (
        <div className="flex justify-end gap-2.5 pt-4">{actions}</div>
      )}
    </form>
  );
}
