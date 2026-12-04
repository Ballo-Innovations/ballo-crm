"use client";

import { Columns3 } from "lucide-react";

import type { Column } from "@/components/shared/data-table";
import type { FilterGroup } from "@/components/shared/filter-bar";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { asValues, filterOptions, filterParam, formatValue } from "@/modules/customfields/service";
import type { FieldDef } from "@/modules/customfields/types";

/**
 * Custom fields in a record list (E18-03): a filter group per field for the FilterBar (keyed
 * `cf.<key>`), the columns a person picked, and the picker itself.
 */
export function customFilterGroups(defs: readonly FieldDef[]): FilterGroup[] {
  return defs.map((d) => ({ key: filterParam(d.key), label: d.label, options: filterOptions(d) }));
}

/** The FilterBar's selection for the custom groups, from the list's `cf` params. */
export function customSelected(cf: Record<string, string[]> | undefined): Record<string, string[]> {
  return Object.fromEntries(Object.entries(cf ?? {}).map(([k, v]) => [filterParam(k), v]));
}

/** The list's next `cf` after a FilterBar change to a custom group; null when it is not one. */
export function nextCustomFilter(
  cf: Record<string, string[]> | undefined,
  groupKey: string,
  values: string[],
): Record<string, string[]> | null {
  if (!groupKey.startsWith("cf.")) return null;
  const next = { ...(cf ?? {}) };
  const key = groupKey.slice(3);
  if (values.length) next[key] = values;
  else delete next[key];
  return next;
}

export function customColumns<T extends { customFields?: unknown }>(
  defs: readonly FieldDef[],
  cols: readonly string[] | undefined,
): Column<T>[] {
  const picked = new Set(cols ?? []);
  return defs
    .filter((d) => picked.has(d.key))
    .map((d) => ({
      key: `cf-${d.key}`,
      header: d.label,
      numeric: d.type === "NUMBER",
      cell: (r: T) => (
        <span data-custom-cell={d.key}>
          {formatValue(d, asValues(r.customFields)[d.key]) ?? "-"}
        </span>
      ),
    }));
}

/** Pick which custom fields show as columns. */
export function CustomColumnsPicker({
  defs,
  selected,
  onChange,
}: {
  defs: readonly FieldDef[];
  selected: readonly string[];
  onChange: (cols: string[]) => void;
}) {
  if (!defs.length) return null;
  const set = new Set(selected);
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "inline-flex h-10 items-center gap-2 rounded-full px-3.5 text-sm font-semibold transition-colors",
          set.size ? "bg-ink text-shell" : "bg-soft hover:bg-line",
        )}
      >
        <Columns3 aria-hidden className="size-4" />
        Columns
        {set.size > 0 && (
          <span className="bg-shell text-ink rounded-full px-[7px] py-px text-[11px] tabular-nums">
            {set.size}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        className="bg-card text-ink border-line w-[min(92vw,320px)] rounded-3xl border p-2.5 shadow-[0_24px_60px_rgb(0_0_0/0.16)]"
      >
        <fieldset>
          <legend className="text-mute px-2 py-1.5 text-xs font-semibold tracking-[0.06em] uppercase">
            Custom fields
          </legend>
          {defs.map((d) => {
            const id = `col-${d.key}`;
            return (
              <div
                key={d.key}
                className="hover:bg-soft flex items-center gap-2.5 rounded-xl p-2 text-sm"
              >
                <KitCheckbox
                  id={id}
                  checked={set.has(d.key)}
                  onChange={() =>
                    onChange(
                      defs
                        .map((x) => x.key)
                        .filter((k) => (k === d.key ? !set.has(k) : set.has(k))),
                    )
                  }
                />
                <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer truncate">
                  {d.label}
                </label>
              </div>
            );
          })}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
