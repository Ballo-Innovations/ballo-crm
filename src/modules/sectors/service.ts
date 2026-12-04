// sectors module - each organisation's own list of sectors (E12-15).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import {
  MAX_SECTOR_NAME,
  SECTOR_KEY_PATTERN,
  type SectorKey,
  type SectorOption,
  type SectorRow,
  type SectorSetting,
} from "./types";

/** "EDUCATION_HEALTH" -> "education-health": a sector's address in links (/forecast/vsi/...). */
export function sectorSlug(key: SectorKey): string {
  return key.toLowerCase().replace(/_/g, "-");
}

/** The key a link names ("education-health" -> "EDUCATION_HEALTH"), or null if it cannot be one. */
export function sectorKeyFromSlug(slug: string): SectorKey | null {
  let text: string;
  try {
    text = decodeURIComponent(slug);
  } catch {
    return null;
  }
  const key = text.toUpperCase().replace(/-/g, "_");
  return SECTOR_KEY_PATTERN.test(key) ? key : null;
}

/**
 * A key for a new sector, from its name: "Agriculture & food" -> "AGRICULTURE_FOOD". Never one
 * already taken (by any sector of the organisation, archived ones included), so a key is never
 * reused for something else.
 */
export function keyFromName(name: string, taken: ReadonlySet<SectorKey>): SectorKey {
  let base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_SECTOR_NAME - 4)
    .replace(/_+$/, "");
  if (!base) base = "SECTOR";
  if (!/^[A-Z]/.test(base)) base = `S_${base}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const key = `${base}_${n}`;
    if (!taken.has(key)) return key;
  }
}

/** key -> name, for labelling records. */
export function sectorNames(options: readonly SectorOption[]): ReadonlyMap<SectorKey, string> {
  return new Map(options.map((o) => [o.key, o.name]));
}

/**
 * A sector's name for display. A key the list does not have (which the foreign keys prevent for
 * stored records) is shown in words rather than as a code.
 */
export function sectorName(
  names: ReadonlyMap<SectorKey, string>,
  key: SectorKey | null | undefined,
): string {
  if (!key) return "";
  const name = names.get(key);
  if (name) return name;
  const words = key.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a picker offers: the sectors in use, plus the record's own sector if it is archived. */
export function offeredSectors(
  options: readonly SectorOption[],
  current?: SectorKey | null,
): SectorOption[] {
  return options.filter((o) => !o.archived || o.key === current);
}

/**
 * A list filter's options: every sector, since records may still have an archived one; archived
 * sectors are marked so nobody mistakes them for ones to use.
 */
export function sectorFilterOptions(
  options: readonly SectorOption[],
): { value: SectorKey; label: string }[] {
  return options.map((o) => ({ value: o.key, label: sectorOptionLabel(o) }));
}

/** How a sector reads in a list to pick from: "Banking", or "Banking (archived)". */
export function sectorOptionLabel(o: SectorOption): string {
  return o.archived ? `${o.name} (archived)` : o.name;
}

export type SectorSavePlan = {
  /** Every sector to keep, in order (1-based), new ones with their new key. */
  keep: { key: SectorKey; name: string; order: number; archived: boolean; isNew: boolean }[];
  /** Keys of the sectors to delete. */
  remove: SectorKey[];
};

export type SectorSaveCheck =
  | { ok: true; plan: SectorSavePlan }
  | { ok: false; message: string; fields: Record<string, string> };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Anything still uses it: accounts, leads or recommendation rules (E12-20). */
export const inUse = (s: { accounts: number; leads: number; rules?: number }) =>
  s.accounts + s.leads + (s.rules ?? 0) > 0;

/** "3 accounts and 1 lead": what still uses a sector. */
export function usageText(s: { accounts: number; leads: number; rules?: number }): string {
  const parts = [
    ...(s.accounts ? [plural(s.accounts, "account")] : []),
    ...(s.leads ? [plural(s.leads, "lead")] : []),
    ...(s.rules ? [plural(s.rules, "recommendation rule")] : []),
  ];
  return parts.length > 2
    ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
    : parts.join(" and ");
}

/**
 * Turns the list an admin saved into what to write: the rows to keep in their new order and the
 * sectors to delete. A sector left out of the list is deleted, which is refused while any
 * account or lead uses it (rename or archive it instead); a row naming a key the organisation
 * does not have is refused too, so one organisation can never touch another's sectors.
 */
export function planSectorSave(
  current: readonly SectorSetting[],
  rows: readonly SectorRow[],
): SectorSaveCheck {
  const byKey = new Map(current.map((s) => [s.key, s]));
  const fields: Record<string, string> = {};
  rows.forEach((row, i) => {
    if (row.key && !byKey.has(row.key)) {
      fields[`${i}.name`] = "This sector no longer exists. Reload the page.";
    }
  });
  if (Object.keys(fields).length) {
    return { ok: false, message: "Reload the page: the list has changed.", fields };
  }

  const sent = new Set(rows.flatMap((r) => (r.key ? [r.key] : [])));
  const removed = current.filter((s) => !sent.has(s.key));
  const busy = removed.find((s) => inUse(s));
  if (busy) {
    const message = `${busy.name} is used by ${usageText(busy)}, so it cannot be deleted. Rename or archive it instead.`;
    return { ok: false, message, fields: { _form: message } };
  }

  // New keys never reuse one the organisation has, including those about to be deleted.
  const taken = new Set(current.map((s) => s.key));
  const keep = rows.map((row, i) => {
    const key = row.key ?? keyFromName(row.name, taken);
    taken.add(key);
    return { key, name: row.name, order: i + 1, archived: row.archived, isNew: !row.key };
  });
  return { ok: true, plan: { keep, remove: removed.map((s) => s.key) } };
}

/**
 * Onboarding: the list an organisation would have after taking a proposed list of names. A
 * proposed name that matches an existing sector (ignoring case) keeps that sector and its key;
 * the others are new. A current sector the proposal leaves out is deleted, or archived if
 * something already uses it, so taking a proposal never loses data.
 */
export function rowsFromProposal(
  current: readonly SectorSetting[],
  names: readonly string[],
): SectorRow[] {
  const byName = new Map(current.map((s) => [s.name.toLowerCase(), s]));
  const rows: SectorRow[] = names.map((name) => {
    const match = byName.get(name.trim().toLowerCase());
    return { key: match?.key ?? null, name: name.trim(), archived: false };
  });
  const kept = new Set(rows.flatMap((r) => (r.key ? [r.key] : [])));
  for (const s of current) {
    if (!kept.has(s.key) && inUse(s)) {
      rows.push({ key: s.key, name: s.name, archived: true });
    }
  }
  return rows;
}
