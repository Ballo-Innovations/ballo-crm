"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown, MoreHorizontal } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import type { TermKey } from "@/modules/glossary/terms";

import { KitCheckbox as Box } from "./kit-checkbox";
import { Term } from "./term";

export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Money and counts: right-aligned, tabular figures. */
  numeric?: boolean;
  /** Dropped first when the drawer is docked (`compact`). */
  lowPriority?: boolean;
  /** Left off the stacked phone card, to keep it short. */
  hideOnPhone?: boolean;
  /** Makes the header a sort button (with `sort` and `onSortChange` on the table). */
  sortKey?: string;
  /** A jargon header (ARR, Tier...): shown with its plain meaning on hover, focus or tap. */
  term?: TermKey;
  className?: string;
};

export type TableSort = { key: string; dir: "asc" | "desc" };

export type RowAction<T> = {
  label: string;
  onSelect: (row: T) => void;
  danger?: boolean;
};

/**
 * DataTable per the design system: separated rounded `--soft` rows, checkbox column,
 * ⋯ row menu. On phones rows become stacked cards. Selection and the open row are
 * controlled by the page. `variant="lines"` (accounts, R5 design) drops the grey row blocks
 * for flat rows split by hairlines, a square hover band and a lime tint on selected rows.
 */
export function DataTable<T>({
  label,
  rows,
  columns,
  getRowId,
  primary,
  selected,
  onSelectedChange,
  openId,
  onRowClick,
  rowActions,
  compact,
  sort,
  onSortChange,
  variant = "rows",
}: {
  /** Accessible name, e.g. "Leads". */
  label: string;
  rows: T[];
  columns: Column<T>[];
  getRowId: (row: T) => string;
  /** The column shown as the card title on phones (defaults to the first). */
  primary?: string;
  selected?: Set<string>;
  onSelectedChange?: (next: Set<string>) => void;
  openId?: string | null;
  onRowClick?: (row: T) => void;
  rowActions?: RowAction<T>[];
  compact?: boolean;
  /** The current sort; the page sorts the rows (usually on the server). */
  sort?: TableSort;
  onSortChange?: (key: string) => void;
  /** "rows": separated rounded grey rows (default). "lines": flat rows with dividers. */
  variant?: "rows" | "lines";
}) {
  const lines = variant === "lines";
  const cols = columns.filter((c) => !(compact && c.lowPriority));
  const selectable = !!selected && !!onSelectedChange;
  const all = rows.length > 0 && rows.every((r) => selected?.has(getRowId(r)));
  const some = !all && rows.some((r) => selected?.has(getRowId(r)));
  const first = columns.find((c) => c.key === primary) ?? columns[0]!;
  const phoneCols = columns.filter((c) => c.key !== first.key && !c.hideOnPhone);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectedChange?.(next);
  }

  return (
    <>
      <table
        aria-label={label}
        className={cn(
          "hidden w-full md:table",
          lines ? "border-collapse" : "border-separate border-spacing-y-2",
        )}
      >
        <thead>
          <tr
            className={cn(
              "text-mute text-left text-xs",
              lines
                ? "border-line border-b [&>th]:pb-2.5 [&>th:first-child]:pl-3 [&>th:last-child]:pr-3"
                : "[&>th:first-child]:pl-6 [&>th:last-child]:pr-6",
            )}
          >
            {selectable && (
              <th className="w-10 px-3.5 font-medium">
                <Box
                  checked={all ? true : some ? "indeterminate" : false}
                  onChange={() => onSelectedChange!(all ? new Set() : new Set(rows.map(getRowId)))}
                  label="Select all rows"
                />
              </th>
            )}
            {cols.map((c) => {
              const sortable = !!c.sortKey && !!onSortChange;
              const active = sortable && sort?.key === c.sortKey;
              const Arrow = !active ? ChevronsUpDown : sort!.dir === "asc" ? ArrowUp : ArrowDown;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={
                    active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined
                  }
                  className={cn("px-3.5 py-1 font-medium", c.numeric && "text-right", c.className)}
                >
                  {sortable && c.term ? (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1",
                        c.numeric && "flex-row-reverse",
                        active && "text-ink font-semibold",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSortChange!(c.sortKey!)}
                        aria-label={`Sort by ${c.header}`}
                        className="hover:text-ink rounded-full p-0.5 transition-colors"
                      >
                        <Arrow aria-hidden className={cn("size-3.5", !active && "opacity-50")} />
                      </button>
                      <Term k={c.term}>{c.header}</Term>
                    </span>
                  ) : c.term ? (
                    <Term k={c.term}>{c.header}</Term>
                  ) : sortable ? (
                    <button
                      type="button"
                      onClick={() => onSortChange!(c.sortKey!)}
                      className={cn(
                        "hover:text-ink -mx-1.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 transition-colors",
                        c.numeric && "flex-row-reverse",
                        active && "text-ink font-semibold",
                      )}
                    >
                      {c.header}
                      <Arrow aria-hidden className={cn("size-3.5", !active && "opacity-50")} />
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
            {rowActions && (
              <th className="w-12">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const id = getRowId(row);
            const open = openId === id;
            const isSel = selectable && selected!.has(id);
            return (
              <tr
                key={id}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                aria-selected={selectable ? selected!.has(id) : undefined}
                className={cn(
                  lines
                    ? cn(
                        "border-line text-sm transition-colors duration-150 not-last:border-b [&>td]:py-3 [&>td:first-child]:pl-3 [&>td:last-child]:pr-3",
                        isSel ? "bg-signal/25 hover:bg-signal/35" : "hover:bg-main",
                        open && "[&>td]:shadow-[inset_0_2px_0_var(--ink),inset_0_-2px_0_var(--ink)]",
                      )
                    : cn(
                        "text-sm transition-colors duration-150 [&>td]:py-4 [&>td:first-child]:rounded-l-2xl [&>td:first-child]:pl-6 [&>td:last-child]:rounded-r-2xl [&>td:last-child]:pr-6",
                        isSel ? "bg-signal/35 hover:bg-signal/45" : "bg-soft hover:bg-line",
                        // rounded 2px ring: inset shadows on the cells follow their radii
                        open &&
                          "[&>td]:shadow-[inset_0_2px_0_var(--ink),inset_0_-2px_0_var(--ink)] [&>td:first-child]:shadow-[inset_2px_2px_0_var(--ink),inset_0_-2px_0_var(--ink)] [&>td:last-child]:shadow-[inset_-2px_2px_0_var(--ink),inset_0_-2px_0_var(--ink)]",
                      ),
                  onRowClick && "cursor-pointer",
                )}
              >
                {selectable && (
                  <td className="px-3.5 py-3" onClick={(e) => e.stopPropagation()}>
                    <Box
                      checked={selected!.has(id)}
                      onChange={() => toggle(id)}
                      label="Select row"
                    />
                  </td>
                )}
                {cols.map((c, i) => (
                  <td
                    key={c.key}
                    className={cn(
                      "px-3.5 py-3",
                      c.numeric && "text-right tabular-nums",
                      i === 0 && "font-semibold",
                      c.className,
                    )}
                  >
                    {i === 0 && onRowClick ? (
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRowClick(row);
                        }}
                        className="text-left"
                      >
                        {c.cell(row)}
                      </button>
                    ) : (
                      c.cell(row)
                    )}
                  </td>
                ))}
                {rowActions && (
                  <td className="px-2 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                    <RowMenu row={row} actions={rowActions} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* phone: stacked cards */}
      <ul aria-label={label} className={cn("flex flex-col md:hidden", !lines && "gap-2")}>
        {rows.map((row) => {
          const id = getRowId(row);
          return (
            <li
              key={id}
              className={cn(
                // The title button stretches over the whole card (its ::after), so a tap anywhere
                // opens the row; the checkbox, menu and any link in a cell sit above it.
                lines
                  ? cn(
                      "border-line relative px-2 py-3.5 not-last:border-b",
                      selectable && selected!.has(id) && "bg-signal/25",
                    )
                  : cn(
                      "relative rounded-2xl px-6 py-4",
                      selectable && selected!.has(id) ? "bg-signal/35" : "bg-soft",
                    ),
                onRowClick && (lines ? "active:bg-main transition-colors" : "active:bg-line transition-colors"),
                openId === id && "outline-ink outline-2 -outline-offset-2",
              )}
            >
              <div className="flex items-start gap-3">
                {selectable && (
                  <span className="relative z-10 flex">
                    <Box
                      checked={selected!.has(id)}
                      onChange={() => toggle(id)}
                      label="Select row"
                    />
                  </span>
                )}
                <button
                  type="button"
                  disabled={!onRowClick}
                  aria-expanded={onRowClick ? openId === id : undefined}
                  onClick={() => onRowClick?.(row)}
                  className={cn(
                    "min-w-0 flex-1 text-left text-sm font-semibold focus-visible:outline-none",
                    onRowClick &&
                      "focus-visible:after:outline-ink after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2",
                  )}
                >
                  {first.cell(row)}
                </button>
                {rowActions && (
                  <span className="relative z-10 flex">
                    <RowMenu row={row} actions={rowActions} />
                  </span>
                )}
              </div>
              <dl
                className={cn(
                  "mt-2 grid gap-x-3 gap-y-1.5 text-[13px] [&_a]:relative [&_a]:z-10 [&_button]:relative [&_button]:z-10",
                  phoneCols.length === 3 ? "grid-cols-3" : "grid-cols-2",
                )}
              >
                {phoneCols.map((c) => (
                    <div key={c.key} className="min-w-0">
                      <dt className="text-mute text-xs">
                        {c.term ? <Term k={c.term}>{c.header}</Term> : c.header}
                      </dt>
                      <dd className={cn("truncate", c.numeric && "tabular-nums")}>{c.cell(row)}</dd>
                    </div>
                  ))}
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function RowMenu<T>({ row, actions }: { row: T; actions: RowAction<T>[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Row actions"
        className="hover:bg-card grid size-8 place-items-center rounded-full transition-colors"
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="bg-card text-ink w-56 rounded-[18px] border-0 p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)]"
      >
        {actions.map((a) => (
          <DropdownMenuItem
            key={a.label}
            onSelect={() => a.onSelect(row)}
            className={cn(
              "focus:bg-soft rounded-2xl px-3 py-2.5 text-sm font-medium",
              a.danger && "text-danger focus:text-danger",
            )}
          >
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
