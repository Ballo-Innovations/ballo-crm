// lead-profile module - what an organisation sells, to whom and where (E13-45).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import {
  leadProfileSchema,
  TEXT_LISTS,
  type LeadProfileData,
  type LeadProfileExtraction,
  type TextList,
} from "./types";

/**
 * The profile an organisation starts from, and what is shown when Brutus cannot help or the
 * organisation skipped onboarding: everything it sells from its own catalogue, Zambia, and
 * nothing else. It has no sectors and no search phrases, so `profileReady` is false and the
 * profile-driven sources say "not set up" until a person fills it in.
 */
export function templateLeadProfile(catalogueCodes: readonly string[]): LeadProfileData {
  return {
    products: [...new Set(catalogueCodes.map((c) => c.toUpperCase()))],
    sectors: [],
    sizeBands: [],
    excludedSectors: [],
    buyerRoles: [],
    countries: ["Zambia"],
    regions: [],
    towns: [],
    signals: [],
    searchPhrases: [],
    keywords: [],
    competitors: [],
    partners: [],
    exampleCustomers: [],
  };
}

export type ProfileCheck =
  | { ok: true; profile: LeadProfileData }
  | { ok: false; reason: string; fields: Record<string, string> };

/**
 * Holds a profile, typed by a person or drafted by Brutus, to `leadProfileSchema`: the same
 * rules either way. Lists are tidied (trimmed, repeats dropped); anything that fails is refused
 * with a message per field.
 */
export function acceptLeadProfile(raw: unknown): ProfileCheck {
  const parsed = leadProfileSchema.safeParse(raw);
  if (parsed.success) return { ok: true, profile: parsed.data };
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.length ? String(issue.path[0]) : "_form";
    if (!(key in fields)) fields[key] = issue.message;
  }
  return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid profile", fields };
}

/**
 * Whether the profile-driven sources can search with it. With no sectors and no search phrases
 * there is nothing to search for, so those sources report "not set up" instead of running.
 */
export function profileReady(profile: Pick<LeadProfileData, "sectors" | "searchPhrases">): boolean {
  return profile.sectors.length > 0 || profile.searchPhrases.length > 0;
}

/**
 * Brutus's reading of the business description laid over the template: each list Brutus found
 * replaces the template's, the rest stay. Sectors are kept only where they match one of the
 * organisation's own (`sectorOptions`, by key or name). The result still has to pass
 * `acceptLeadProfile`.
 */
export function draftLeadProfile(
  template: LeadProfileData,
  found: LeadProfileExtraction,
  sectorOptions: readonly { key: string; name: string }[] = [],
): ProfileCheck {
  const draft: Record<string, unknown> = { ...template };
  const { sectors, ...rest } = found;
  if (sectors?.length) draft.sectors = resolveSectors(sectors, sectorOptions).keys;
  for (const [key, value] of Object.entries(rest)) {
    if (Array.isArray(value) && value.length > 0) draft[key] = value;
  }
  return acceptLeadProfile(draft);
}

/** Product codes in the profile that are not in the organisation's catalogue. */
export function unknownProducts(codes: readonly string[], catalogue: readonly string[]): string[] {
  const known = new Set(catalogue.map((c) => c.toUpperCase()));
  return codes.filter((code) => !known.has(code.toUpperCase()));
}

/** A list as typed in the editor, one entry per line. */
export function listFromText(text: string): string[] {
  return text.split(/\r?\n/);
}

/** A saved list back into editor text. */
export function listToText(items: readonly string[]): string {
  return items.join("\n");
}

/** Whether two profiles hold the same entries (to tell an edited draft from Brutus's own). */
export function sameProfile(a: LeadProfileData, b: LeadProfileData): boolean {
  const keys = ["products", "sectors", "sizeBands", "excludedSectors", ...TEXT_LISTS] as const;
  return keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

/** The profile as the editor holds it: picked values as lists, typed lists as text. */
export type LeadProfileForm = Pick<
  LeadProfileData,
  "products" | "sectors" | "sizeBands" | "excludedSectors"
> & { text: Record<TextList, string> };

export function profileToForm(profile: LeadProfileData): LeadProfileForm {
  return {
    products: [...profile.products],
    sectors: [...profile.sectors],
    sizeBands: [...profile.sizeBands],
    excludedSectors: [...profile.excludedSectors],
    text: Object.fromEntries(TEXT_LISTS.map((k) => [k, listToText(profile[k])])) as Record<
      TextList,
      string
    >,
  };
}

/** What the editor sends: every list as an array, for `leadProfileSchema` to hold. */
export function formToInput(form: LeadProfileForm): Record<string, string[]> {
  return {
    products: form.products,
    sectors: form.sectors,
    sizeBands: form.sizeBands,
    excludedSectors: form.excludedSectors,
    ...Object.fromEntries(TEXT_LISTS.map((k) => [k, listFromText(form.text[k])])),
  };
}

/**
 * A refusal's field messages by profile field: "towns.3" (or, from onboarding,
 * "leadProfile.profile.towns.3") becomes "towns". The first message per field wins.
 */
export function profileFieldErrors(
  fields: Record<string, string> | undefined,
  prefix = "",
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, message] of Object.entries(fields ?? {})) {
    if (!key.startsWith(prefix)) continue;
    const field = key.slice(prefix.length).split(".")[0];
    if (field && !(field in out)) out[field] = message;
  }
  return out;
}

export type SectorResolution = { keys: string[]; unknown: string[] };

/**
 * The organisation's sector keys for the values given, each matched by key or by name (any
 * case), in order and without repeats. Values that match neither are returned as `unknown`.
 */
export function resolveSectors(
  values: readonly string[],
  options: readonly { key: string; name: string }[],
): SectorResolution {
  const byKey = new Map(options.map((o) => [o.key, o.key]));
  const byName = new Map(options.map((o) => [o.name.trim().toLowerCase(), o.key]));
  const keys: string[] = [];
  const unknown: string[] = [];
  for (const value of values) {
    const key = byKey.get(value) ?? byName.get(value.trim().toLowerCase());
    if (!key) unknown.push(value);
    else if (!keys.includes(key)) keys.push(key);
  }
  return { keys, unknown };
}
