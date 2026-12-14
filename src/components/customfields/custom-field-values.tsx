"use client";

import type { CustomFieldEntity } from "@prisma/client";

import { asValues, formatValue } from "@/modules/customfields/service";
import type { FieldDef } from "@/modules/customfields/types";

import { useCustomFields } from "./custom-fields-provider";

/** A record's custom field values in its drawer (E18-03); blank fields are left out. */
export function CustomFieldValues({
  entity,
  ...rest
}: {
  entity: CustomFieldEntity;
  values: unknown;
  className?: string;
  /** Rows only, for a details list that already has its own <dl>. */
  bare?: boolean;
}) {
  return <FieldValues defs={useCustomFields(entity)} {...rest} />;
}

/** The values of a set of fields, whoever defines them; blank ones are left out. */
export function FieldValues({
  defs,
  values,
  className,
  bare = false,
}: {
  defs: readonly Pick<FieldDef, "key" | "label" | "type">[];
  values: unknown;
  className?: string;
  bare?: boolean;
}) {
  const current = asValues(values);
  const rows = defs
    .map((d) => ({ d, text: formatValue(d, current[d.key]) }))
    .filter((r): r is { d: (typeof defs)[number]; text: string } => r.text !== null);
  if (!rows.length) return null;
  const items = rows.map(({ d, text }) => (
    <div key={d.key} data-custom-value={d.key}>
      <dt className="text-mute text-xs">{d.label}</dt>
      <dd className="whitespace-pre-line">{text}</dd>
    </div>
  ));
  if (bare) return <>{items}</>;
  return (
    <dl className={className ?? "grid gap-3 text-sm"} data-custom-values>
      {items}
    </dl>
  );
}
