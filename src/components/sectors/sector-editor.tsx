"use client";

import { ArrowDown, ArrowUp, Info, Plus, Trash2 } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { usageText } from "@/modules/sectors/service";
import { MAX_SECTOR_NAME, MAX_SECTORS, type SectorKey } from "@/modules/sectors/types";

const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors aria-invalid:border-danger";

const iconButton =
  "text-mute hover:bg-soft hover:text-ink grid size-11 shrink-0 place-items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent";

/** One row being edited. `id` is local, so React keeps focus while rows move. */
export type SectorDraft = {
  id: string;
  /** Null for a sector added here and not saved yet. */
  key: SectorKey | null;
  name: string;
  archived: boolean;
  /** Records using it; a sector in use cannot be deleted. */
  accounts: number;
  leads: number;
  /** Recommendation rules naming it (E12-20). */
  rules?: number;
};

/** Messages by row id and field, e.g. `"r3.name"`. */
export type SectorErrors = Record<string, string>;

/**
 * An organisation's sectors as a list to edit (E12-15): rename, reorder, add, archive and
 * delete. Settings and onboarding both use it. A sector used by accounts or leads cannot be
 * deleted: its delete button is locked and the row says what uses it, and archiving it instead
 * keeps every record as it is while taking it out of the pickers.
 */
export function SectorEditor({
  rows,
  onChange,
  errors = {},
  disabled,
  archivable = true,
}: {
  rows: SectorDraft[];
  onChange: (rows: SectorDraft[]) => void;
  errors?: SectorErrors;
  disabled?: boolean;
  /** Onboarding has nothing to archive yet: rows are only kept or removed. */
  archivable?: boolean;
}) {
  const move = (i: number, by: -1 | 1) => {
    const next = [...rows];
    const [row] = next.splice(i, 1);
    next.splice(i + by, 0, row!);
    onChange(next);
  };
  const patch = (id: string, change: Partial<SectorDraft>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const add = () =>
    onChange([
      ...rows,
      { id: newRowId(), key: null, name: "", archived: false, accounts: 0, leads: 0 },
    ]);
  const full = rows.length >= MAX_SECTORS;

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2.5" aria-label="Sectors">
        {rows.map((r, i) => {
          const used = r.accounts + r.leads + (r.rules ?? 0);
          const label = r.name.trim() || "the new sector";
          const nameError = errors[`${r.id}.name`];
          const id = (part: string) => `sector-${r.id}-${part}`;
          return (
            <li
              key={r.id}
              data-testid="sector-row"
              data-key={r.key ?? ""}
              className="bg-main grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-2 rounded-[22px] p-3 md:grid-cols-[1fr_auto_auto]"
            >
              <input
                aria-label={`Name of sector ${i + 1}`}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={
                  [nameError && id("error"), used > 0 && id("used")].filter(Boolean).join(" ") ||
                  undefined
                }
                value={r.name}
                maxLength={MAX_SECTOR_NAME}
                placeholder="Sector name"
                disabled={disabled}
                autoFocus={r.key === null && r.name === "" && i === rows.length - 1}
                onChange={(e) => patch(r.id, { name: e.target.value })}
                className={cn(fieldClass, "col-span-2 md:col-span-1", r.archived && "opacity-55")}
              />
              {archivable ? (
                <label className="text-mute flex items-center gap-2 text-sm">
                  <Switch
                    aria-label={`Use ${label}`}
                    checked={!r.archived}
                    disabled={disabled}
                    onCheckedChange={(on) => patch(r.id, { archived: !on })}
                  />
                  <span aria-hidden>{r.archived ? "Archived" : "In use"}</span>
                </label>
              ) : (
                <span className="hidden md:block" />
              )}
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  className={iconButton}
                  aria-label={`Move ${label} up`}
                  disabled={disabled || i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp aria-hidden className="size-4" />
                </button>
                <button
                  type="button"
                  className={iconButton}
                  aria-label={`Move ${label} down`}
                  disabled={disabled || i === rows.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown aria-hidden className="size-4" />
                </button>
                <button
                  type="button"
                  className={cn(iconButton, "hover:text-danger")}
                  aria-label={`Delete ${label}`}
                  disabled={disabled || used > 0}
                  onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              </div>
              {nameError && (
                <p
                  id={id("error")}
                  data-testid="sector-name-error"
                  className="text-danger col-span-full flex items-start gap-1.5 px-2 text-[13px] font-medium"
                >
                  <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  {nameError}
                </p>
              )}
              {used > 0 && (
                <p
                  id={id("used")}
                  data-testid="sector-used"
                  className="text-mute col-span-full flex items-start gap-1.5 px-2 text-[13px]"
                >
                  <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  Used by {usageText(r)}, so it cannot be deleted.
                  {archivable && !r.archived && " Archive it to stop offering it."}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <div>
        <AppButton variant="tertiary" icon={Plus} onClick={add} disabled={disabled || full}>
          Add a sector
        </AppButton>
        {full && (
          <p className="text-mute mt-2 text-[13px]">
            You have the most sectors one organisation can keep ({MAX_SECTORS}).
          </p>
        )}
      </div>
    </div>
  );
}

let counter = 0;
/** A local id for a row (not saved anywhere). */
export function newRowId(): string {
  counter += 1;
  return `r${counter}`;
}

/**
 * Field errors from the server ("3.name") mapped onto the rows that were sent, by position;
 * anything else is a message for the whole form.
 */
export function sectorFieldErrors(
  fields: Record<string, string> | undefined,
  sent: readonly SectorDraft[],
): { fields: SectorErrors; form: string | null } {
  const out: SectorErrors = {};
  let form: string | null = null;
  for (const [key, message] of Object.entries(fields ?? {})) {
    const match = /^(\d+)\.name$/.exec(key);
    const row = match ? sent[Number(match[1])] : undefined;
    if (row) out[`${row.id}.name`] ??= message;
    else form ??= message;
  }
  return { fields: out, form };
}
