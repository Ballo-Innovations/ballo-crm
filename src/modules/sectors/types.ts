// sectors module - each organisation's own list of sectors (E12-15).
//
// Types and zod schemas for this module. Sectors are data, not a Prisma enum: an account or
// lead names one by its `key` (BANKING, EDUCATION_HEALTH), which never changes. Code may name
// a default key (a recommender rule, a seed, a test), but the list shown to people always comes
// from the organisation's SectorOption rows.

import { z } from "zod";

/** A sector's stable key: upper-case letters, digits and underscores. */
export type SectorKey = string;

export const SECTOR_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,39}$/;

/** One of the organisation's sectors, as every screen reads it. */
export type SectorOption = {
  key: SectorKey;
  name: string;
  /** Not offered for new accounts and leads; the ones that have it keep it. */
  archived: boolean;
};

/**
 * The list every organisation starts with (the old fixed enum), in order. The migration
 * `20261203140000_sector_options` writes the same rows for each organisation; a unit test holds
 * the two together.
 */
export const DEFAULT_SECTORS: readonly SectorOption[] = [
  { key: "BANKING", name: "Banking", archived: false },
  { key: "MINING", name: "Mining", archived: false },
  { key: "TELECOMS", name: "Telecoms", archived: false },
  { key: "GOVERNMENT", name: "Government", archived: false },
  { key: "NGO", name: "NGO", archived: false },
  { key: "RETAIL", name: "Retail", archived: false },
  { key: "ENERGY", name: "Energy", archived: false },
  { key: "EDUCATION_HEALTH", name: "Education & health", archived: false },
];

/**
 * The standard keys. Pure functions take an organisation's own keys and fall back to these only
 * where no organisation is involved (unit tests, templates); every page and route passes its
 * organisation's list.
 */
export const DEFAULT_SECTOR_KEYS: readonly SectorKey[] = DEFAULT_SECTORS.map((s) => s.key);

/** Most sectors one organisation keeps (including archived ones). */
export const MAX_SECTORS = 30;
export const MAX_SECTOR_NAME = 40;

/** A sector key sent by a form or the API: shape only; whether the organisation has it is the
 * mutation's check. */
export const sectorKeySchema = z
  .string({ error: "Pick a sector from the list." })
  .trim()
  .regex(SECTOR_KEY_PATTERN, "Pick a sector from the list.");

const sectorNameSchema = z
  .string({ error: "Name the sector." })
  .trim()
  .min(1, "Name the sector.")
  .max(MAX_SECTOR_NAME, `Keep the name under ${MAX_SECTOR_NAME} characters.`);

/** One row of the Settings list: an existing sector (with its key) or a new one (key null). */
export const sectorRowSchema = z.object({
  key: sectorKeySchema.nullable(),
  name: sectorNameSchema,
  archived: z.boolean().default(false),
});

export type SectorRow = z.output<typeof sectorRowSchema>;

/**
 * The whole list, in the order it is shown. A sector left out is deleted, which the mutation
 * refuses for one still in use. Names are unique (ignoring case) and at least one sector stays
 * in use.
 */
export const sectorListSchema = z
  .array(sectorRowSchema)
  .max(MAX_SECTORS, `Keep at most ${MAX_SECTORS} sectors.`)
  .superRefine((rows, ctx) => {
    const issue = (message: string, path: (string | number)[] = []) =>
      ctx.addIssue({ code: "custom", message, path });
    if (!rows.some((r) => !r.archived)) issue("Keep at least one sector in use.");
    const names = rows.map((r) => r.name.toLowerCase());
    names.forEach((name, i) => {
      if (names.indexOf(name) !== i) issue("Give each sector a different name.", [i, "name"]);
    });
    const keys = rows.flatMap((r) => (r.key ? [r.key] : []));
    if (new Set(keys).size !== keys.length) issue("Send each sector once.");
  });

/**
 * A sector with how many records use it, for Settings. `rules` counts the recommendation rules
 * that name it (E12-20); left out, none do.
 */
export type SectorSetting = SectorOption & { accounts: number; leads: number; rules?: number };

/** The names onboarding proposes (Brutus or the template), in order. */
export const proposedSectorsSchema = z
  .array(sectorNameSchema)
  .min(1, "Keep at least one sector.")
  .max(MAX_SECTORS, `Keep at most ${MAX_SECTORS} sectors.`)
  .refine(
    (names) => new Set(names.map((n) => n.toLowerCase())).size === names.length,
    "Give each sector a different name.",
  );
