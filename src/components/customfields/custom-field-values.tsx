"use client";

import type { CustomFieldEntity } from "@prisma/client";

import { asValues, formatValue } from "@/modules/customfields/service";

import { useCustomFields } from "./custom-fields-provider";

/** A record's custom field values in its drawer (E18-03); blank fields are left out. */
export function CustomFieldValues({
  entity,
  values,
  className,
  bare = false,
}: {
  entity: CustomFieldEntity;
  values: unknown;
  className?: string;
  /** Rows only, for a details list that already has its own <dl>. */
  bare?: boolean;
}) {
  const defs = useCustomFields(entity);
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
