"use client";

import type { CustomFieldEntity } from "@prisma/client";

import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { asValues, filterParam, inputValue } from "@/modules/customfields/service";
import type { FieldDef } from "@/modules/customfields/types";

import { useCustomFields } from "./custom-fields-provider";

const SELECT_CLASS =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

/**
 * The organisation's custom fields in a record's form (E18-03). Each posts as `cf.<key>`, so
 * the server checks it against the field's definition; errors come back under the same name.
 */
export function CustomFieldInputs({
  entity,
  values,
  errors,
}: {
  entity: CustomFieldEntity;
  /** The record's stored values; none for a new record. */
  values?: unknown;
  errors: Record<string, string | undefined>;
}) {
  return <FieldInputs defs={useCustomFields(entity)} values={values} errors={errors} />;
}

/** Inputs for a set of fields, whoever defines them: custom fields, or a record type's own. */
export function FieldInputs({
  defs,
  values,
  errors,
}: {
  defs: readonly Pick<FieldDef, "key" | "label" | "type" | "options" | "required">[];
  values?: unknown;
  errors: Record<string, string | undefined>;
}) {
  if (!defs.length) return null;
  const current = asValues(values);
  return (
    <div className="flex flex-col" data-custom-fields>
      {defs.map((d) => {
        const name = filterParam(d.key);
        const label = d.required ? d.label : `${d.label} (optional)`;
        const error = errors[name];
        const value = inputValue(d, current[d.key]);
        if (d.type === "SELECT" || d.type === "BOOLEAN") {
          const choices =
            d.type === "SELECT"
              ? d.options.map((o) => ({ value: o, label: o }))
              : [
                  { value: "yes", label: "Yes" },
                  { value: "no", label: "No" },
                ];
          return (
            <label key={d.key} className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", error && "text-danger")}>
                {label}
              </span>
              <select
                name={name}
                defaultValue={value}
                aria-invalid={error ? true : undefined}
                className={cn(SELECT_CLASS, error && "border-danger")}
              >
                <option value="">Not set</option>
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              {error && <span className="text-danger pl-1 text-xs">{error}</span>}
            </label>
          );
        }
        return (
          <PillField
            key={d.key}
            name={name}
            label={label}
            type={d.type === "NUMBER" ? "text" : d.type === "DATE" ? "date" : "text"}
            inputMode={d.type === "NUMBER" ? "decimal" : undefined}
            defaultValue={value}
            error={error}
          />
        );
      })}
    </div>
  );
}
