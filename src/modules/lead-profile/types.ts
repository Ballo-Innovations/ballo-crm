// lead-profile module - what an organisation sells, to whom and where (E13-45, lead engine spec).
//
// Types and zod schemas. One schema holds both a person's own entries and Brutus's draft
// (`acceptLeadProfile`), so a draft can never hold what a person could not type. Sectors are
// the organisation's own (E12-15): stored by key; onboarding may name one by its name before
// it has a key, and the save resolves names to keys (`resolveSectors`).

import { z } from "zod";

/** Company size bands, by staff count. The fit score matches a lead's size against these. */
export const SIZE_BANDS = ["1-49", "50-249", "250-999", "1000+"] as const;
export type SizeBand = (typeof SIZE_BANDS)[number];

/** Who wrote the current version: the template, Brutus's draft, or a person. */
export const LEAD_PROFILE_ORIGINS = ["TEMPLATE", "BRUTUS", "MANUAL"] as const;
export type LeadProfileOrigin = (typeof LEAD_PROFILE_ORIGINS)[number];

/** Most entries in one list; a profile is a focus, not a directory. */
export const MAX_ITEMS = 40;
/** Longest single entry (a town, a phrase, a company name). */
export const MAX_ITEM_CHARS = 80;

/** The free-text lists, in the order the editor shows them. */
export const TEXT_LISTS = [
  "buyerRoles",
  "countries",
  "regions",
  "towns",
  "signals",
  "searchPhrases",
  "keywords",
  "competitors",
  "partners",
  "exampleCustomers",
] as const;
export type TextList = (typeof TEXT_LISTS)[number];

/** How each list is named in messages ("Each town ..."). */
export const ITEM_NOUN: Record<TextList, string> = {
  buyerRoles: "buyer role",
  countries: "country",
  regions: "region",
  towns: "town",
  signals: "buying signal",
  searchPhrases: "search phrase",
  keywords: "keyword",
  competitors: "competitor",
  partners: "partner",
  exampleCustomers: "example customer",
};

/** Trimmed, spaces made single, blanks dropped, repeats (any case) dropped, order kept. */
export function tidyList(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.replace(/\s+/g, " ").trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function textList(noun: string) {
  return z
    .array(z.string({ error: `Each ${noun} must be text.` }), {
      error: `Give a list of ${noun}s.`,
    })
    .transform(tidyList)
    .pipe(
      z
        .array(
          z
            .string()
            .max(MAX_ITEM_CHARS, `Keep each ${noun} under ${MAX_ITEM_CHARS} characters.`)
            .regex(/^[^<>{}]*$/, `A ${noun} cannot contain < > { or }.`),
        )
        .max(MAX_ITEMS, `Add up to ${MAX_ITEMS} of these.`),
    );
}

const sectorList = z
  .array(z.string({ error: "Pick sectors from the list." }), {
    error: "Pick sectors from the list.",
  })
  .transform(tidyList)
  .pipe(
    z
      .array(z.string().max(40, "Pick sectors from the list."))
      .max(MAX_ITEMS, `Add up to ${MAX_ITEMS} of these.`),
  );

const textLists = Object.fromEntries(
  TEXT_LISTS.map((key) => [key, textList(ITEM_NOUN[key])]),
) as Record<TextList, ReturnType<typeof textList>>;

/**
 * A lead profile, as a person enters it and as a Brutus draft must be. Product codes are
 * upper-cased here; that they are in the organisation's catalogue is checked on save
 * (`unknownProducts`), since that needs the catalogue.
 */
export const leadProfileSchema = z
  .object({
    products: z
      .array(z.string({ error: "Pick products from your catalogue." }), {
        error: "Pick products from your catalogue.",
      })
      .transform((codes) => tidyList(codes.map((c) => c.toUpperCase())))
      .pipe(z.array(z.string().regex(/^[A-Z0-9]{1,12}$/, "Pick products from your catalogue."))),
    sectors: sectorList,
    sizeBands: z
      .array(z.enum(SIZE_BANDS, { error: "Pick company sizes from the list." }), {
        error: "Pick company sizes from the list.",
      })
      .transform((all) => SIZE_BANDS.filter((band) => all.includes(band))),
    excludedSectors: sectorList,
    ...textLists,
  })
  .superRefine((profile, ctx) => {
    const sold = new Set(profile.sectors.map((s) => s.toLowerCase()));
    const both = profile.excludedSectors.filter((s) => sold.has(s.toLowerCase()));
    if (both.length) {
      ctx.addIssue({
        code: "custom",
        path: ["excludedSectors"],
        message: "A sector cannot be both one you sell to and one you do not serve.",
      });
    }
  });

export type LeadProfileInput = z.input<typeof leadProfileSchema>;
export type LeadProfileData = z.output<typeof leadProfileSchema>;

/** The profile every source, enricher and the fit score read (`getLeadProfile`). */
export type LeadProfile = LeadProfileData & {
  origin: LeadProfileOrigin;
  /** False when nothing is saved yet: this is the organisation's template. */
  saved: boolean;
  updatedAt: Date | null;
};

/** What Settings, Lead profile shows. */
export type LeadProfileView = {
  profile: LeadProfile;
  /** The organisation's product catalogue, to pick from. */
  catalogue: { code: string; name: string }[];
  /** The organisation's sectors in use (and any archived one the profile still names). */
  sectorOptions: { key: string; name: string }[];
  ready: boolean;
};

/** A drafted profile and where it came from, for the onboarding step. */
export type LeadProfileDraft = { profile: LeadProfileData; source: "ai" | "template" };

/**
 * What Brutus is asked to read out of a business description (`extractStructured`), for one
 * organisation: sectors are labels from its own list (`sectorKeys`), every other value must be
 * in the description word for word, so the draft only repeats what the admin wrote.
 */
export function leadProfileExtractionSchema(sectorKeys: readonly string[]) {
  const text = (description: string) => z.array(z.string().min(1)).describe(description).optional();
  const sectors =
    sectorKeys.length > 0
      ? z
          .array(z.enum(sectorKeys as [string, ...string[]]))
          .describe("Sectors of the customers it sells to")
          .optional()
      : text("Sectors of the customers it sells to");
  return z.object({
    sectors,
    buyerRoles: text("Job titles of the people who buy from it"),
    countries: text("Countries it serves"),
    regions: text("Provinces or regions it serves"),
    towns: text("Towns or cities it serves"),
    searchPhrases: text("Short phrases naming what it sells, as a buyer would search for them"),
    keywords: text("Single words for what it sells"),
    exampleCustomers: text("Named companies that are its customers"),
  });
}
export type LeadProfileExtraction = {
  [
    K in
      | "sectors"
      | "buyerRoles"
      | "countries"
      | "regions"
      | "towns"
      | "searchPhrases"
      | "keywords"
      | "exampleCustomers"
  ]?: string[];
};
